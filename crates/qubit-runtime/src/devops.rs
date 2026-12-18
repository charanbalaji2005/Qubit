//! Docker/Podman and Kubernetes management through their own CLIs.
//!
//! Everything runs the user's `docker`, `podman` or `kubectl` with an
//! argument list (never a shell), so no input is interpreted by a shell.
//! Kubernetes calls always pass `--context`, so the user's kubeconfig
//! `current-context` is never changed by Qubit.

use crate::{command, run, Engine};
use serde::Serialize;
use serde_json::Value;
use std::process::Stdio;
use tokio::io::AsyncWriteExt;

// ---------------------------------------------------------------- checks --

fn ok_name(s: &str, max: usize, extra: &str) -> bool {
    !s.is_empty()
        && s.len() <= max
        && !s.starts_with('-')
        && s.chars()
            .all(|c| c.is_ascii_alphanumeric() || extra.contains(c))
}

/// Container, volume or network name/ID.
pub fn valid_object(s: &str) -> bool {
    ok_name(s, 128, "_.-")
}

/// Image reference such as `nginx:1.27`, `ghcr.io/org/app@sha256:…`.
pub fn valid_image(s: &str) -> bool {
    ok_name(s, 256, "_.-/:@")
}

/// Kubernetes object or namespace name (DNS-1123, plus `:` for node names).
pub fn valid_kube_name(s: &str) -> bool {
    ok_name(s, 253, ".-") && s.chars().all(|c| !c.is_ascii_uppercase())
}

/// kubeconfig context names are free text; only refuse what could be read
/// as a flag or break an argument.
pub fn valid_context(s: &str) -> bool {
    !s.is_empty() && s.len() <= 256 && !s.starts_with('-') && !s.chars().any(|c| c.is_control())
}

pub const KINDS: &[&str] = &[
    "pods",
    "deployments",
    "statefulsets",
    "daemonsets",
    "replicasets",
    "jobs",
    "cronjobs",
    "services",
    "ingresses",
    "configmaps",
    "secrets",
    "persistentvolumeclaims",
    "nodes",
    "namespaces",
    "events",
];
const CLUSTER_SCOPED: &[&str] = &["nodes", "namespaces"];

fn check_kind(kind: &str) -> Result<(), String> {
    if KINDS.contains(&kind) {
        Ok(())
    } else {
        Err(format!("unsupported kind '{kind}'"))
    }
}

async fn exec(program: &str, args: &[&str], secs: u64) -> Result<String, String> {
    match run(program, args, secs).await {
        Some((true, out, _)) => Ok(String::from_utf8_lossy(&out).into_owned()),
        Some((false, out, err)) => {
            let e = err.trim();
            Err(if e.is_empty() {
                String::from_utf8_lossy(&out).trim().to_string()
            } else {
                e.to_string()
            })
        }
        None if resolve_program(program).is_none() => {
            Err(format!("{program} is not installed or not on PATH"))
        }
        None => Err(format!(
            "{program} did not respond in {secs} s (is it installed and running?)"
        )),
    }
}

/// Full path of a program on PATH. On Windows this also finds `.cmd`/`.bat`
/// shims (Azure CLI, Google Cloud CLI) through PATHEXT, which
/// `Command::new("az")` alone does not run.
pub fn resolve_program(name: &str) -> Option<std::path::PathBuf> {
    which::which(name).ok()
}

/// Parse `--format '{{json .}}'` output: one JSON object per line.
fn json_lines(text: &str) -> Vec<Value> {
    text.lines()
        .filter_map(|l| serde_json::from_str::<Value>(l.trim()).ok())
        .collect()
}

fn s(v: &Value, k: &str) -> String {
    match v.get(k) {
        Some(Value::String(x)) => x.clone(),
        Some(Value::Null) | None => String::new(),
        Some(other) => other.to_string(),
    }
}

// ---------------------------------------------------------------- docker --

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageInfo {
    pub id: String,
    pub repository: String,
    pub tag: String,
    pub size: String,
    pub created: String,
}

pub fn parse_images(text: &str) -> Vec<ImageInfo> {
    json_lines(text)
        .iter()
        .map(|v| ImageInfo {
            id: s(v, "ID"),
            repository: s(v, "Repository"),
            tag: s(v, "Tag"),
            size: s(v, "Size"),
            created: s(v, "CreatedSince"),
        })
        .collect()
}

pub async fn images(engine: Engine) -> Result<Vec<ImageInfo>, String> {
    let out = exec(
        engine.executable(),
        &["images", "--format", "{{json .}}"],
        30,
    )
    .await?;
    Ok(parse_images(&out))
}

pub async fn image_pull(engine: Engine, reference: &str) -> Result<String, String> {
    if !valid_image(reference) {
        return Err("invalid image reference".into());
    }
    exec(engine.executable(), &["pull", reference], 900).await
}

pub async fn image_remove(engine: Engine, id: &str) -> Result<(), String> {
    if !valid_image(id) {
        return Err("invalid image".into());
    }
    exec(engine.executable(), &["rmi", id], 120)
        .await
        .map(|_| ())
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ContainerStats {
    pub name: String,
    pub cpu: String,
    pub mem_usage: String,
    pub mem_percent: String,
    pub net_io: String,
    pub block_io: String,
    pub pids: String,
}

pub fn parse_stats(text: &str) -> Vec<ContainerStats> {
    json_lines(text)
        .iter()
        .map(|v| ContainerStats {
            name: s(v, "Name"),
            cpu: s(v, "CPUPerc"),
            mem_usage: s(v, "MemUsage"),
            mem_percent: s(v, "MemPerc"),
            net_io: s(v, "NetIO"),
            block_io: s(v, "BlockIO"),
            pids: s(v, "PIDs"),
        })
        .collect()
}

pub async fn stats(engine: Engine) -> Result<Vec<ContainerStats>, String> {
    let out = exec(
        engine.executable(),
        &["stats", "--no-stream", "--format", "{{json .}}"],
        45,
    )
    .await?;
    Ok(parse_stats(&out))
}

/// Last `tail` lines of a container's output (stdout and stderr together).
pub async fn container_logs(engine: Engine, container: &str, tail: u32) -> Result<String, String> {
    if !valid_object(container) {
        return Err("invalid container name".into());
    }
    let tail = tail.clamp(1, 10_000).to_string();
    match run(
        engine.executable(),
        &["logs", "--timestamps", "--tail", &tail, container],
        30,
    )
    .await
    {
        Some((true, out, err)) => Ok(format!("{}{}", String::from_utf8_lossy(&out), err)),
        Some((false, _, err)) => Err(err.trim().to_string()),
        None => Err("logs timed out".into()),
    }
}

pub async fn inspect(engine: Engine, target: &str) -> Result<String, String> {
    if !valid_image(target) {
        return Err("invalid name".into());
    }
    let out = exec(engine.executable(), &["inspect", target], 30).await?;
    Ok(match serde_json::from_str::<Value>(&out) {
        Ok(v) => serde_json::to_string_pretty(&v).unwrap_or(out),
        Err(_) => out,
    })
}

pub async fn container_remove(engine: Engine, container: &str) -> Result<(), String> {
    if !valid_object(container) {
        return Err("invalid container name".into());
    }
    exec(engine.executable(), &["rm", "-f", container], 60)
        .await
        .map(|_| ())
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VolumeInfo {
    pub name: String,
    pub driver: String,
}

pub async fn volumes(engine: Engine) -> Result<Vec<VolumeInfo>, String> {
    let out = exec(
        engine.executable(),
        &["volume", "ls", "--format", "{{json .}}"],
        30,
    )
    .await?;
    Ok(json_lines(&out)
        .iter()
        .map(|v| VolumeInfo {
            name: s(v, "Name"),
            driver: s(v, "Driver"),
        })
        .collect())
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ComposeProject {
    pub name: String,
    pub status: String,
    pub config_files: String,
}

pub fn parse_compose_ls(text: &str) -> Vec<ComposeProject> {
    let v: Value = serde_json::from_str(text.trim()).unwrap_or(Value::Array(vec![]));
    v.as_array()
        .map(|a| {
            a.iter()
                .map(|p| ComposeProject {
                    name: s(p, "Name"),
                    status: s(p, "Status"),
                    config_files: s(p, "ConfigFiles"),
                })
                .collect()
        })
        .unwrap_or_default()
}

pub async fn compose_ls(engine: Engine) -> Result<Vec<ComposeProject>, String> {
    let out = exec(
        engine.executable(),
        &["compose", "ls", "--all", "--format", "json"],
        30,
    )
    .await?;
    Ok(parse_compose_ls(&out))
}

/// `up -d`, `down`, `restart` or `pull` for a Compose project by name.
pub async fn compose_action(engine: Engine, project: &str, action: &str) -> Result<String, String> {
    if !valid_object(project) {
        return Err("invalid project name".into());
    }
    // `up` needs the project's compose file(s): `-p` alone only works for
    // commands that act on containers that already exist. `compose ls`
    // reports them as a comma-separated list of absolute paths.
    let files: Vec<String> = if action == "up" {
        let projects = compose_ls(engine).await?;
        let p = projects
            .iter()
            .find(|p| p.name == project)
            .ok_or_else(|| format!("compose project '{project}' not found"))?;
        let files: Vec<String> = p
            .config_files
            .split(',')
            .map(|f| f.trim().to_string())
            .filter(|f| !f.is_empty())
            .collect();
        if files.is_empty() {
            return Err(format!(
                "compose project '{project}' has no known config file"
            ));
        }
        files
    } else {
        Vec::new()
    };
    let up_args: Vec<&str> = {
        let mut a = vec!["compose", "-p", project];
        for f in &files {
            a.push("-f");
            a.push(f);
        }
        a.extend(["up", "-d"]);
        a
    };
    let args: Vec<&str> = match action {
        "up" => up_args,
        "down" => vec!["compose", "-p", project, "down"],
        "restart" => vec!["compose", "-p", project, "restart"],
        "stop" => vec!["compose", "-p", project, "stop"],
        _ => return Err(format!("unsupported action '{action}'")),
    };
    exec(engine.executable(), &args, 600).await
}

// ------------------------------------------------------------ kubernetes --

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KubeContext {
    pub name: String,
    pub cluster: String,
    pub namespace: Option<String>,
    pub server: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KubeConfig {
    pub current: Option<String>,
    pub contexts: Vec<KubeContext>,
}

pub fn parse_kubeconfig(text: &str) -> KubeConfig {
    let v: Value = serde_json::from_str(text).unwrap_or(Value::Null);
    let servers: Vec<(String, String)> = v["clusters"]
        .as_array()
        .map(|a| {
            a.iter()
                .map(|c| (s(c, "name"), s(&c["cluster"], "server")))
                .collect()
        })
        .unwrap_or_default();
    let contexts = v["contexts"]
        .as_array()
        .map(|a| {
            a.iter()
                .map(|c| {
                    let cluster = s(&c["context"], "cluster");
                    let ns = s(&c["context"], "namespace");
                    KubeContext {
                        name: s(c, "name"),
                        server: servers
                            .iter()
                            .find(|(n, _)| *n == cluster)
                            .map(|(_, s)| s.clone()),
                        cluster,
                        namespace: (!ns.is_empty()).then_some(ns),
                    }
                })
                .collect()
        })
        .unwrap_or_default();
    let current = s(&v, "current-context");
    KubeConfig {
        current: (!current.is_empty()).then_some(current),
        contexts,
    }
}

pub async fn kube_config() -> Result<KubeConfig, String> {
    let out = exec("kubectl", &["config", "view", "-o", "json"], 20).await?;
    Ok(parse_kubeconfig(&out))
}

async fn kubectl(context: &str, rest: &[&str], secs: u64) -> Result<String, String> {
    if !valid_context(context) {
        return Err("invalid context".into());
    }
    let mut args = vec!["--context", context, "--request-timeout", "20s"];
    args.extend_from_slice(rest);
    exec("kubectl", &args, secs).await
}

/// One row of a resource table: the columns depend on the kind.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KubeRow {
    pub name: String,
    pub namespace: Option<String>,
    pub status: String,
    /// "ok", "warn", "bad" or "idle", for the status dot.
    pub tone: &'static str,
    pub cells: Vec<(String, String)>,
    pub containers: Vec<String>,
    pub created: Option<String>,
}

fn age(created: &str, now: i64) -> String {
    // RFC 3339 "2026-12-18T19:42:51Z" → seconds since epoch without a date crate.
    let p: Vec<i64> = created
        .split(|c: char| !c.is_ascii_digit())
        .filter(|x| !x.is_empty())
        .take(6)
        .filter_map(|x| x.parse().ok())
        .collect();
    if p.len() < 6 {
        return String::new();
    }
    let (y, m, d) = (p[0], p[1], p[2]);
    let (y2, m2) = if m <= 2 { (y - 1, m + 9) } else { (y, m - 3) };
    let era = y2.div_euclid(400);
    let yoe = y2 - era * 400;
    let doy = (153 * m2 + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + doe - 719_468;
    let t = days * 86_400 + p[3] * 3600 + p[4] * 60 + p[5];
    let secs = (now - t).max(0);
    match secs {
        s if s < 120 => format!("{s}s"),
        s if s < 7200 => format!("{}m", s / 60),
        s if s < 172_800 => format!("{}h", s / 3600),
        s => format!("{}d", s / 86_400),
    }
}

fn now_secs() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

pub fn rows_from_json(kind: &str, text: &str, now: i64) -> Vec<KubeRow> {
    let v: Value = serde_json::from_str(text).unwrap_or(Value::Null);
    let items = v["items"].as_array().cloned().unwrap_or_default();
    items
        .iter()
        .map(|it| {
            let md = &it["metadata"];
            let name = s(md, "name");
            let namespace = Some(s(md, "namespace")).filter(|x| !x.is_empty());
            let created = s(md, "creationTimestamp");
            let mut cells: Vec<(String, String)> = Vec::new();
            let mut status = String::new();
            let mut tone = "idle";
            let mut containers = Vec::new();
            let spec = &it["spec"];
            let st = &it["status"];
            match kind {
                "pods" => {
                    let cs = st["containerStatuses"]
                        .as_array()
                        .cloned()
                        .unwrap_or_default();
                    let ready = cs.iter().filter(|c| c["ready"] == true).count();
                    let restarts: i64 = cs.iter().filter_map(|c| c["restartCount"].as_i64()).sum();
                    status = s(st, "phase");
                    if let Some(w) = cs
                        .iter()
                        .find_map(|c| c["state"]["waiting"]["reason"].as_str())
                    {
                        status = w.to_string();
                    }
                    if md.get("deletionTimestamp").is_some() {
                        status = "Terminating".into();
                    }
                    tone = match status.as_str() {
                        "Running" if ready == cs.len() => "ok",
                        "Succeeded" | "Completed" => "idle",
                        "Pending" | "ContainerCreating" | "Terminating" | "Running" => "warn",
                        _ => "bad",
                    };
                    containers = spec["containers"]
                        .as_array()
                        .map(|a| a.iter().map(|c| s(c, "name")).collect())
                        .unwrap_or_default();
                    cells.push((
                        "Ready".into(),
                        format!("{ready}/{}", cs.len().max(containers.len())),
                    ));
                    cells.push(("Restarts".into(), restarts.to_string()));
                    cells.push(("Node".into(), s(spec, "nodeName")));
                    cells.push(("IP".into(), s(st, "podIP")));
                }
                "deployments" | "statefulsets" | "replicasets" => {
                    let want = spec["replicas"].as_i64().unwrap_or(0);
                    let ready = st["readyReplicas"].as_i64().unwrap_or(0);
                    tone = if want == 0 {
                        "idle"
                    } else if ready == want {
                        "ok"
                    } else {
                        "warn"
                    };
                    status = format!("{ready}/{want} ready");
                    cells.push(("Ready".into(), format!("{ready}/{want}")));
                    cells.push((
                        "Up to date".into(),
                        st["updatedReplicas"].as_i64().unwrap_or(0).to_string(),
                    ));
                    let images: Vec<String> = spec["template"]["spec"]["containers"]
                        .as_array()
                        .map(|a| a.iter().map(|c| s(c, "image")).collect())
                        .unwrap_or_default();
                    cells.push(("Images".into(), images.join(", ")));
                }
                "daemonsets" => {
                    let want = st["desiredNumberScheduled"].as_i64().unwrap_or(0);
                    let ready = st["numberReady"].as_i64().unwrap_or(0);
                    tone = if ready == want { "ok" } else { "warn" };
                    status = format!("{ready}/{want} ready");
                    cells.push(("Ready".into(), format!("{ready}/{want}")));
                }
                "jobs" => {
                    let ok = st["succeeded"].as_i64().unwrap_or(0);
                    let fail = st["failed"].as_i64().unwrap_or(0);
                    tone = if fail > 0 {
                        "bad"
                    } else if ok > 0 {
                        "ok"
                    } else {
                        "warn"
                    };
                    status = if ok > 0 {
                        "Complete".into()
                    } else if fail > 0 {
                        "Failed".into()
                    } else {
                        "Running".into()
                    };
                    cells.push(("Succeeded".into(), ok.to_string()));
                    cells.push(("Failed".into(), fail.to_string()));
                }
                "cronjobs" => {
                    status = if spec["suspend"] == true {
                        "Suspended".into()
                    } else {
                        "Active".into()
                    };
                    tone = if spec["suspend"] == true {
                        "idle"
                    } else {
                        "ok"
                    };
                    cells.push(("Schedule".into(), s(spec, "schedule")));
                    cells.push(("Last run".into(), s(st, "lastScheduleTime")));
                }
                "services" => {
                    status = s(spec, "type");
                    tone = "ok";
                    let ports: Vec<String> = spec["ports"]
                        .as_array()
                        .map(|a| {
                            a.iter()
                                .map(|p| {
                                    let np = p["nodePort"]
                                        .as_i64()
                                        .map(|n| format!(":{n}"))
                                        .unwrap_or_default();
                                    format!("{}{}/{}", p["port"], np, s(p, "protocol"))
                                })
                                .collect()
                        })
                        .unwrap_or_default();
                    cells.push(("Cluster IP".into(), s(spec, "clusterIP")));
                    cells.push(("Ports".into(), ports.join(", ")));
                }
                "ingresses" => {
                    status = "Ingress".into();
                    tone = "ok";
                    let hosts: Vec<String> = spec["rules"]
                        .as_array()
                        .map(|a| a.iter().map(|r| s(r, "host")).collect())
                        .unwrap_or_default();
                    cells.push(("Hosts".into(), hosts.join(", ")));
                }
                "configmaps" | "secrets" => {
                    let n = it["data"].as_object().map(|o| o.len()).unwrap_or(0);
                    status = if kind == "secrets" {
                        s(it, "type")
                    } else {
                        "ConfigMap".into()
                    };
                    cells.push(("Keys".into(), n.to_string()));
                }
                "persistentvolumeclaims" => {
                    status = s(st, "phase");
                    tone = if status == "Bound" { "ok" } else { "warn" };
                    cells.push(("Capacity".into(), s(&st["capacity"], "storage")));
                    cells.push(("Storage class".into(), s(spec, "storageClassName")));
                }
                "nodes" => {
                    let ready = st["conditions"]
                        .as_array()
                        .and_then(|a| a.iter().find(|c| c["type"] == "Ready"))
                        .map(|c| c["status"] == "True")
                        .unwrap_or(false);
                    status = if ready {
                        "Ready".into()
                    } else {
                        "NotReady".into()
                    };
                    tone = if ready { "ok" } else { "bad" };
                    let ni = &st["nodeInfo"];
                    cells.push(("Version".into(), s(ni, "kubeletVersion")));
                    cells.push(("OS".into(), s(ni, "osImage")));
                    cells.push(("CPU".into(), s(&st["capacity"], "cpu")));
                    cells.push(("Memory".into(), s(&st["capacity"], "memory")));
                }
                "namespaces" => {
                    status = s(st, "phase");
                    tone = if status == "Active" { "ok" } else { "warn" };
                }
                "events" => {
                    status = s(it, "type");
                    tone = if status == "Warning" { "warn" } else { "idle" };
                    let obj = &it["involvedObject"];
                    cells.push(("Reason".into(), s(it, "reason")));
                    cells.push((
                        "Object".into(),
                        format!("{}/{}", s(obj, "kind").to_lowercase(), s(obj, "name")),
                    ));
                    cells.push(("Message".into(), s(it, "message")));
                }
                _ => {}
            }
            if !created.is_empty() {
                cells.push(("Age".into(), age(&created, now)));
            }
            KubeRow {
                name,
                namespace,
                status,
                tone,
                cells,
                containers,
                created: (!created.is_empty()).then_some(created),
            }
        })
        .collect()
}

pub async fn kube_list(
    context: &str,
    namespace: Option<&str>,
    kind: &str,
) -> Result<Vec<KubeRow>, String> {
    check_kind(kind)?;
    let mut args = vec!["get", kind, "-o", "json"];
    if !CLUSTER_SCOPED.contains(&kind) {
        match namespace {
            Some(ns) if !ns.is_empty() => {
                if !valid_kube_name(ns) {
                    return Err("invalid namespace".into());
                }
                args.extend_from_slice(&["-n", ns]);
            }
            _ => args.push("--all-namespaces"),
        }
    }
    let out = kubectl(context, &args, 40).await?;
    let mut rows = rows_from_json(kind, &out, now_secs());
    if kind == "events" {
        rows.reverse();
    }
    Ok(rows)
}

fn target_args<'a>(
    kind: &'a str,
    name: &'a str,
    namespace: Option<&'a str>,
) -> Result<Vec<&'a str>, String> {
    check_kind(kind)?;
    if !valid_kube_name(name) {
        return Err("invalid name".into());
    }
    let mut v = vec![kind, name];
    if !CLUSTER_SCOPED.contains(&kind) {
        let ns = namespace
            .filter(|n| !n.is_empty())
            .ok_or("namespace required")?;
        if !valid_kube_name(ns) {
            return Err("invalid namespace".into());
        }
        v.extend_from_slice(&["-n", ns]);
    }
    Ok(v)
}

pub async fn kube_describe(
    context: &str,
    namespace: Option<&str>,
    kind: &str,
    name: &str,
) -> Result<String, String> {
    let mut args = vec!["describe"];
    args.extend(target_args(kind, name, namespace)?);
    kubectl(context, &args, 40).await
}

pub async fn kube_yaml(
    context: &str,
    namespace: Option<&str>,
    kind: &str,
    name: &str,
) -> Result<String, String> {
    let mut args = vec!["get"];
    args.extend(target_args(kind, name, namespace)?);
    args.extend_from_slice(&["-o", "yaml"]);
    kubectl(context, &args, 40).await
}

pub async fn kube_logs(
    context: &str,
    namespace: &str,
    pod: &str,
    container: Option<&str>,
    tail: u32,
    previous: bool,
) -> Result<String, String> {
    if !valid_kube_name(namespace) || !valid_kube_name(pod) {
        return Err("invalid pod".into());
    }
    let tail = tail.clamp(1, 20_000).to_string();
    let mut args = vec![
        "logs",
        pod,
        "-n",
        namespace,
        "--timestamps",
        "--tail",
        &tail,
    ];
    if let Some(c) = container.filter(|c| !c.is_empty()) {
        if !valid_kube_name(c) {
            return Err("invalid container".into());
        }
        args.extend_from_slice(&["-c", c]);
    }
    if previous {
        args.push("--previous");
    }
    kubectl(context, &args, 60).await
}

pub async fn kube_scale(
    context: &str,
    namespace: &str,
    kind: &str,
    name: &str,
    replicas: u32,
) -> Result<String, String> {
    if !matches!(kind, "deployments" | "statefulsets" | "replicasets") {
        return Err("only deployments, statefulsets and replicasets can be scaled".into());
    }
    if replicas > 1000 {
        return Err("too many replicas".into());
    }
    let r = format!("--replicas={replicas}");
    let mut args = vec!["scale"];
    args.extend(target_args(kind, name, Some(namespace))?);
    args.push(&r);
    kubectl(context, &args, 40).await
}

pub async fn kube_restart(
    context: &str,
    namespace: &str,
    kind: &str,
    name: &str,
) -> Result<String, String> {
    if !matches!(kind, "deployments" | "statefulsets" | "daemonsets") {
        return Err("only deployments, statefulsets and daemonsets can be restarted".into());
    }
    let mut args = vec!["rollout", "restart"];
    args.extend(target_args(kind, name, Some(namespace))?);
    kubectl(context, &args, 40).await
}

pub async fn kube_delete(
    context: &str,
    namespace: Option<&str>,
    kind: &str,
    name: &str,
) -> Result<String, String> {
    if matches!(kind, "nodes" | "namespaces" | "events") {
        return Err(format!(
            "deleting {kind} from Qubit is not allowed; use kubectl"
        ));
    }
    let mut args = vec!["delete"];
    args.extend(target_args(kind, name, namespace)?);
    args.push("--wait=false");
    kubectl(context, &args, 60).await
}

/// `kubectl apply -f -` with the manifest on stdin. `dry_run` uses
/// server-side dry run so nothing changes.
pub async fn kube_apply(
    context: &str,
    namespace: Option<&str>,
    manifest: &str,
    dry_run: bool,
) -> Result<String, String> {
    if !valid_context(context) {
        return Err("invalid context".into());
    }
    if manifest.trim().is_empty() || manifest.len() > 1_000_000 {
        return Err("manifest is empty or too large".into());
    }
    let mut args = vec!["--context", context, "apply", "-f", "-"];
    if let Some(ns) = namespace.filter(|n| !n.is_empty()) {
        if !valid_kube_name(ns) {
            return Err("invalid namespace".into());
        }
        args.extend_from_slice(&["-n", ns]);
    }
    if dry_run {
        args.push("--dry-run=server");
    }
    let mut child = command("kubectl")
        .args(&args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("cannot start kubectl: {e}"))?;
    if let Some(mut stdin) = child.stdin.take() {
        stdin
            .write_all(manifest.as_bytes())
            .await
            .map_err(|e| e.to_string())?;
    }
    let out = tokio::time::timeout(std::time::Duration::from_secs(90), child.wait_with_output())
        .await
        .map_err(|_| "kubectl apply timed out".to_string())?
        .map_err(|e| e.to_string())?;
    let text = format!(
        "{}{}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    );
    if out.status.success() {
        Ok(text)
    } else {
        Err(text.trim().to_string())
    }
}

/// Arguments for an interactive shell in a pod (run under the PTY).
pub fn kube_exec_args(
    context: &str,
    namespace: &str,
    pod: &str,
    container: Option<&str>,
) -> Result<Vec<String>, String> {
    if !valid_context(context) || !valid_kube_name(namespace) || !valid_kube_name(pod) {
        return Err("invalid pod".into());
    }
    let mut v: Vec<String> = ["--context", context, "exec", "-it", "-n", namespace, pod]
        .iter()
        .map(|x| x.to_string())
        .collect();
    if let Some(c) = container.filter(|c| !c.is_empty()) {
        if !valid_kube_name(c) {
            return Err("invalid container".into());
        }
        v.extend(["-c".to_string(), c.to_string()]);
    }
    v.extend(
        [
            "--",
            "sh",
            "-c",
            "command -v bash >/dev/null && exec bash || exec sh",
        ]
        .iter()
        .map(|x| x.to_string()),
    );
    Ok(v)
}

/// Arguments for `kubectl port-forward` bound to 127.0.0.1 only.
pub fn kube_port_forward_args(
    context: &str,
    namespace: &str,
    kind: &str,
    name: &str,
    local: u16,
    remote: u16,
) -> Result<Vec<String>, String> {
    let k = match kind {
        "pods" => "pod",
        "services" => "service",
        "deployments" => "deployment",
        _ => return Err("port-forward works with pods, services and deployments".into()),
    };
    if !valid_context(context)
        || !valid_kube_name(namespace)
        || !valid_kube_name(name)
        || remote == 0
    {
        return Err("invalid target".into());
    }
    Ok(vec![
        "--context".into(),
        context.into(),
        "port-forward".into(),
        "-n".into(),
        namespace.into(),
        "--address".into(),
        "127.0.0.1".into(),
        format!("{k}/{name}"),
        if local == 0 {
            format!(":{remote}")
        } else {
            format!("{local}:{remote}")
        },
    ])
}

/// Start a long-running child (used for port-forwards); the caller owns it.
pub fn spawn_background(program: &str, args: &[String]) -> Result<tokio::process::Child, String> {
    command(program)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("cannot start {program}: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_are_validated() {
        assert!(valid_object("web_1.app-2"));
        assert!(!valid_object("-rf"));
        assert!(!valid_object("a b"));
        assert!(!valid_object("a;rm"));
        assert!(valid_image("ghcr.io/org/app:1.2@sha256:abc"));
        assert!(!valid_image("nginx latest"));
        assert!(valid_kube_name("my-app-7d9c.abc"));
        assert!(!valid_kube_name("MyApp"));
        assert!(!valid_kube_name("--all"));
        assert!(valid_context("arn:aws:eks:eu-west-1:123:cluster/prod"));
        assert!(!valid_context("-n"));
    }

    #[test]
    fn docker_json_lines() {
        let imgs = parse_images("{\"ID\":\"abc\",\"Repository\":\"nginx\",\"Tag\":\"1.27\",\"Size\":\"187MB\",\"CreatedSince\":\"2 weeks ago\"}\nnot json\n");
        assert_eq!(imgs.len(), 1);
        assert_eq!(imgs[0].repository, "nginx");
        let st = parse_stats("{\"Name\":\"web\",\"CPUPerc\":\"0.5%\",\"MemUsage\":\"10MiB / 1GiB\",\"MemPerc\":\"1%\",\"NetIO\":\"1kB / 2kB\",\"BlockIO\":\"0B / 0B\",\"PIDs\":\"3\"}");
        assert_eq!(st[0].cpu, "0.5%");
        let c = parse_compose_ls("[{\"Name\":\"shop\",\"Status\":\"running(2)\",\"ConfigFiles\":\"C:/shop/compose.yaml\"}]");
        assert_eq!(c[0].name, "shop");
    }

    #[test]
    fn kubeconfig_contexts() {
        let cfg = parse_kubeconfig(
            r#"{"current-context":"dev","clusters":[{"name":"c1","cluster":{"server":"https://1.2.3.4:6443"}}],"contexts":[{"name":"dev","context":{"cluster":"c1","namespace":"apps"}}]}"#,
        );
        assert_eq!(cfg.current.as_deref(), Some("dev"));
        assert_eq!(
            cfg.contexts[0].server.as_deref(),
            Some("https://1.2.3.4:6443")
        );
        assert_eq!(cfg.contexts[0].namespace.as_deref(), Some("apps"));
    }

    #[test]
    fn pod_rows() {
        let json = r#"{"items":[{"metadata":{"name":"web-1","namespace":"default","creationTimestamp":"2026-12-18T00:00:00Z"},
          "spec":{"nodeName":"n1","containers":[{"name":"web"},{"name":"sidecar"}]},
          "status":{"phase":"Running","podIP":"10.0.0.5","containerStatuses":[{"ready":true,"restartCount":1,"state":{"running":{}}},{"ready":false,"restartCount":2,"state":{"waiting":{"reason":"CrashLoopBackOff"}}}]}}]}"#;
        let now = 1_797_552_000 + 3 * 3600; // 2026-12-18T03:00:00Z
        let rows = rows_from_json("pods", json, now);
        assert_eq!(rows[0].status, "CrashLoopBackOff");
        assert_eq!(rows[0].tone, "bad");
        assert_eq!(rows[0].containers, vec!["web", "sidecar"]);
        assert!(rows[0].cells.contains(&("Ready".into(), "1/2".into())));
        assert!(rows[0].cells.contains(&("Restarts".into(), "3".into())));
        assert!(rows[0].cells.contains(&("Age".into(), "3h".into())));
    }

    #[test]
    fn deployment_rows() {
        let json = r#"{"items":[{"metadata":{"name":"api","namespace":"prod"},"spec":{"replicas":3,"template":{"spec":{"containers":[{"image":"api:2"}]}}},"status":{"readyReplicas":2,"updatedReplicas":3}}]}"#;
        let rows = rows_from_json("deployments", json, 0);
        assert_eq!(rows[0].status, "2/3 ready");
        assert_eq!(rows[0].tone, "warn");
    }

    #[test]
    fn exec_and_forward_args() {
        let a = kube_exec_args("dev", "default", "web-1", Some("web")).unwrap();
        assert_eq!(
            &a[..7],
            &["--context", "dev", "exec", "-it", "-n", "default", "web-1"]
        );
        assert!(kube_exec_args("dev", "default", "web;rm", None).is_err());
        let f = kube_port_forward_args("dev", "default", "services", "web", 8080, 80).unwrap();
        assert!(f.contains(&"127.0.0.1".to_string()));
        assert!(f.contains(&"service/web".to_string()));
        assert!(kube_port_forward_args("dev", "default", "secrets", "x", 1, 2).is_err());
    }
}
