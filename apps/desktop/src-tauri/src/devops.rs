//! Docker, Kubernetes and CI/CD commands for the DevOps views.
//!
//! The heavy lifting (argument building, validation, parsing) lives in
//! `qubit_runtime::devops`; this module adds Tauri plumbing, kubectl
//! port-forward lifetimes, pod shells under the PTY and GitHub Actions.

use crate::error::{ApiError, ApiResult};
use crate::state::AppState;
use qubit_runtime::devops as rt;
use qubit_runtime::Engine;
use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;
use std::process::Stdio;
use std::sync::{Mutex, OnceLock};
use tauri::ipc::Channel;
use tauri::{AppHandle, State};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

fn parse_engine(e: &str) -> ApiResult<Engine> {
    Engine::parse(e).ok_or_else(|| ApiError::invalid("engine must be docker or podman"))
}
fn err(e: String) -> ApiError {
    ApiError::new("devops", e)
}
fn ns(n: &Option<String>) -> Option<&str> {
    n.as_deref().filter(|x| !x.is_empty())
}

// ---------------------------------------------------------------- docker --

#[tauri::command]
pub async fn docker_images(engine: String) -> ApiResult<Vec<rt::ImageInfo>> {
    rt::images(parse_engine(&engine)?).await.map_err(err)
}
#[tauri::command]
pub async fn docker_image_pull(engine: String, reference: String) -> ApiResult<String> {
    rt::image_pull(parse_engine(&engine)?, &reference)
        .await
        .map_err(err)
}
#[tauri::command]
pub async fn docker_image_remove(engine: String, id: String) -> ApiResult<()> {
    rt::image_remove(parse_engine(&engine)?, &id)
        .await
        .map_err(err)
}
#[tauri::command]
pub async fn docker_stats(engine: String) -> ApiResult<Vec<rt::ContainerStats>> {
    rt::stats(parse_engine(&engine)?).await.map_err(err)
}
#[tauri::command]
pub async fn docker_logs(engine: String, container: String, tail: u32) -> ApiResult<String> {
    rt::container_logs(parse_engine(&engine)?, &container, tail)
        .await
        .map_err(err)
}
#[tauri::command]
pub async fn docker_inspect(engine: String, target: String) -> ApiResult<String> {
    rt::inspect(parse_engine(&engine)?, &target)
        .await
        .map_err(err)
}
#[tauri::command]
pub async fn docker_container_remove(engine: String, container: String) -> ApiResult<()> {
    rt::container_remove(parse_engine(&engine)?, &container)
        .await
        .map_err(err)
}
#[tauri::command]
pub async fn docker_volumes(engine: String) -> ApiResult<Vec<rt::VolumeInfo>> {
    rt::volumes(parse_engine(&engine)?).await.map_err(err)
}
#[tauri::command]
pub async fn docker_compose_ls(engine: String) -> ApiResult<Vec<rt::ComposeProject>> {
    rt::compose_ls(parse_engine(&engine)?).await.map_err(err)
}
#[tauri::command]
pub async fn docker_compose_action(
    engine: String,
    project: String,
    action: String,
) -> ApiResult<String> {
    rt::compose_action(parse_engine(&engine)?, &project, &action)
        .await
        .map_err(err)
}

// ------------------------------------------------------------ kubernetes --

#[tauri::command]
pub async fn kube_config() -> ApiResult<rt::KubeConfig> {
    rt::kube_config().await.map_err(err)
}
#[tauri::command]
pub async fn kube_list(
    context: String,
    namespace: Option<String>,
    kind: String,
) -> ApiResult<Vec<rt::KubeRow>> {
    rt::kube_list(&context, ns(&namespace), &kind)
        .await
        .map_err(err)
}
#[tauri::command]
pub async fn kube_describe(
    context: String,
    namespace: Option<String>,
    kind: String,
    name: String,
) -> ApiResult<String> {
    rt::kube_describe(&context, ns(&namespace), &kind, &name)
        .await
        .map_err(err)
}
#[tauri::command]
pub async fn kube_yaml(
    context: String,
    namespace: Option<String>,
    kind: String,
    name: String,
) -> ApiResult<String> {
    rt::kube_yaml(&context, ns(&namespace), &kind, &name)
        .await
        .map_err(err)
}
#[tauri::command]
pub async fn kube_logs(
    context: String,
    namespace: String,
    pod: String,
    container: Option<String>,
    tail: u32,
    previous: bool,
) -> ApiResult<String> {
    rt::kube_logs(
        &context,
        &namespace,
        &pod,
        container.as_deref(),
        tail,
        previous,
    )
    .await
    .map_err(err)
}
#[tauri::command]
pub async fn kube_scale(
    context: String,
    namespace: String,
    kind: String,
    name: String,
    replicas: u32,
) -> ApiResult<String> {
    rt::kube_scale(&context, &namespace, &kind, &name, replicas)
        .await
        .map_err(err)
}
#[tauri::command]
pub async fn kube_restart(
    context: String,
    namespace: String,
    kind: String,
    name: String,
) -> ApiResult<String> {
    rt::kube_restart(&context, &namespace, &kind, &name)
        .await
        .map_err(err)
}
#[tauri::command]
pub async fn kube_delete(
    context: String,
    namespace: Option<String>,
    kind: String,
    name: String,
) -> ApiResult<String> {
    rt::kube_delete(&context, ns(&namespace), &kind, &name)
        .await
        .map_err(err)
}
#[tauri::command]
pub async fn kube_apply(
    context: String,
    namespace: Option<String>,
    manifest: String,
    dry_run: bool,
) -> ApiResult<String> {
    rt::kube_apply(&context, ns(&namespace), &manifest, dry_run)
        .await
        .map_err(err)
}

/// Interactive shell in a pod, streamed like any local terminal.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub fn term_open_kube(
    app: AppHandle,
    state: State<'_, AppState>,
    context: String,
    namespace: String,
    pod: String,
    container: Option<String>,
    cols: u16,
    rows: u16,
    channel: Channel<crate::term::TermMsg>,
) -> ApiResult<crate::term::OpenedSession> {
    let args = rt::kube_exec_args(&context, &namespace, &pod, container.as_deref())
        .map_err(ApiError::invalid)?;
    let spec = qubit_pty::SpawnSpec {
        program: "kubectl".into(),
        args,
        ..Default::default()
    };
    crate::term::spawn_local(
        &app,
        &state,
        spec,
        qubit_core::TermSize { cols, rows },
        channel,
        format!("{pod} · {namespace}"),
        "local",
    )
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PortForwardView {
    pub id: String,
    pub context: String,
    pub namespace: String,
    pub target: String,
    pub local: u16,
    pub remote: u16,
    pub running: bool,
    pub message: String,
}

struct PortForward {
    view: PortForwardView,
    child: tokio::process::Child,
    last: std::sync::Arc<Mutex<String>>,
}

fn forwards() -> &'static Mutex<HashMap<String, PortForward>> {
    static F: OnceLock<Mutex<HashMap<String, PortForward>>> = OnceLock::new();
    F.get_or_init(Default::default)
}

/// Start `kubectl port-forward` on 127.0.0.1 and wait until it listens.
#[tauri::command]
pub async fn kube_port_forward_start(
    context: String,
    namespace: String,
    kind: String,
    name: String,
    local: u16,
    remote: u16,
) -> ApiResult<PortForwardView> {
    let args = rt::kube_port_forward_args(&context, &namespace, &kind, &name, local, remote)
        .map_err(ApiError::invalid)?;
    let mut child = rt::spawn_background("kubectl", &args).map_err(err)?;
    let stdout = child.stdout.take().ok_or_else(|| err("no stdout".into()))?;
    let stderr = child.stderr.take().ok_or_else(|| err("no stderr".into()))?;
    let last = std::sync::Arc::new(Mutex::new(String::new()));
    let (tx, rx) = tokio::sync::oneshot::channel::<Result<u16, String>>();
    let tx = std::sync::Arc::new(Mutex::new(Some(tx)));
    {
        let tx = tx.clone();
        let last = last.clone();
        tokio::spawn(async move {
            let mut lines = BufReader::new(stdout).lines();
            while let Ok(Some(l)) = lines.next_line().await {
                // "Forwarding from 127.0.0.1:8080 -> 80"
                if let Some(port) = l
                    .strip_prefix("Forwarding from 127.0.0.1:")
                    .and_then(|r| r.split_whitespace().next())
                    .and_then(|p| p.parse::<u16>().ok())
                {
                    if let Some(t) = tx.lock().unwrap().take() {
                        let _ = t.send(Ok(port));
                    }
                }
                *last.lock().unwrap() = l;
            }
        });
    }
    {
        let tx = tx.clone();
        let last = last.clone();
        tokio::spawn(async move {
            let mut lines = BufReader::new(stderr).lines();
            let mut all = String::new();
            while let Ok(Some(l)) = lines.next_line().await {
                all.push_str(&l);
                all.push('\n');
                *last.lock().unwrap() = l;
            }
            if let Some(t) = tx.lock().unwrap().take() {
                let _ = t.send(Err(all.trim().to_string()));
            }
        });
    }
    let bound = match tokio::time::timeout(std::time::Duration::from_secs(20), rx).await {
        Ok(Ok(Ok(p))) => p,
        Ok(Ok(Err(e))) => {
            let _ = child.kill().await;
            return Err(err(if e.is_empty() {
                "kubectl port-forward exited".into()
            } else {
                e
            }));
        }
        _ => {
            let _ = child.kill().await;
            return Err(err("kubectl port-forward did not start within 20 s".into()));
        }
    };
    let view = PortForwardView {
        id: uuid::Uuid::new_v4().to_string(),
        context,
        namespace,
        target: format!("{kind}/{name}"),
        local: bound,
        remote,
        running: true,
        message: format!("127.0.0.1:{bound} → {remote}"),
    };
    forwards().lock().unwrap().insert(
        view.id.clone(),
        PortForward {
            view: view.clone(),
            child,
            last,
        },
    );
    Ok(view)
}

#[tauri::command]
pub fn kube_port_forwards() -> Vec<PortForwardView> {
    let mut map = forwards().lock().unwrap();
    map.values_mut()
        .map(|f| {
            if f.view.running {
                if let Ok(Some(_)) = f.child.try_wait() {
                    f.view.running = false;
                    f.view.message = f.last.lock().unwrap().clone();
                }
            }
            f.view.clone()
        })
        .collect()
}

#[tauri::command]
pub async fn kube_port_forward_stop(id: String) -> ApiResult<()> {
    let f = forwards().lock().unwrap().remove(&id);
    if let Some(mut f) = f {
        let _ = f.child.kill().await;
    }
    Ok(())
}

/// Kill every running port-forward (called when the app exits).
pub fn stop_all_port_forwards() {
    let mut map = match forwards().lock() {
        Ok(m) => m,
        Err(poisoned) => poisoned.into_inner(),
    };
    for (_, mut f) in map.drain() {
        let _ = f.child.start_kill();
    }
}

// ------------------------------------------------------------- toolchain --

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolStatus {
    pub id: &'static str,
    pub name: &'static str,
    pub installed: bool,
    pub version: Option<String>,
}

/// Which DevOps command-line tools are on PATH, with their versions.
#[tauri::command]
pub async fn devops_tools() -> Vec<ToolStatus> {
    const TOOLS: &[(&str, &str, &[&str])] = &[
        ("git", "Git", &["--version"]),
        ("docker", "Docker", &["--version"]),
        ("podman", "Podman", &["--version"]),
        ("kubectl", "kubectl", &["version", "--client"]),
        ("helm", "Helm", &["version", "--short"]),
        ("terraform", "Terraform", &["version"]),
        ("tofu", "OpenTofu", &["version"]),
        ("ansible", "Ansible", &["--version"]),
        ("gh", "GitHub CLI", &["--version"]),
        ("aws", "AWS CLI", &["--version"]),
        ("az", "Azure CLI", &["version", "--output", "tsv"]),
        ("gcloud", "Google Cloud CLI", &["--version"]),
    ];
    let jobs = TOOLS.iter().map(|(id, name, args)| async move {
        // Resolve through PATH(EXT) so Windows `.cmd` shims (az, gcloud)
        // are found; a tool that is not on PATH is simply not installed.
        let Some(program) = rt::resolve_program(id) else {
            return ToolStatus {
                id,
                name,
                installed: false,
                version: None,
            };
        };
        let mut c = tokio::process::Command::new(&program);
        c.args(*args).stdin(Stdio::null()).kill_on_drop(true);
        #[cfg(windows)]
        c.creation_flags(0x0800_0000);
        // The Python-based CLIs (gcloud, az, ansible) start slowly.
        let secs = if matches!(*id, "gcloud" | "az" | "ansible") {
            25
        } else {
            8
        };
        let out = tokio::time::timeout(std::time::Duration::from_secs(secs), c.output()).await;
        let version = match out {
            Ok(Ok(o)) if o.status.success() || !o.stdout.is_empty() => {
                let text = String::from_utf8_lossy(&o.stdout);
                text.lines()
                    .find(|l| !l.trim().is_empty())
                    .map(|l| l.trim().chars().take(120).collect())
            }
            _ => None,
        };
        ToolStatus {
            id,
            name,
            installed: version.is_some(),
            version,
        }
    });
    futures::future::join_all(jobs).await
}

// --------------------------------------------------------- GitHub Actions --

const GITHUB_SECRET_ID: &str = "qubit.github";

fn valid_repo(r: &str) -> bool {
    let mut parts = r.split('/');
    let ok = |p: Option<&str>| {
        p.is_some_and(|p| {
            !p.is_empty()
                && p.len() <= 100
                && !p.starts_with('.')
                && p.chars()
                    .all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c))
        })
    };
    ok(parts.next()) && ok(parts.next()) && parts.next().is_none()
}

/// Call the GitHub REST API with curl. The token (if any) goes through
/// curl's config on stdin, so it never appears in the process list.
async fn github(state: &AppState, method: &str, path: &str) -> ApiResult<Value> {
    let token = state
        .secrets
        .get(GITHUB_SECRET_ID, qubit_store::SecretKind::Password)
        .ok()
        .flatten();
    let mut cfg = format!(
        "url = \"https://api.github.com{path}\"\nheader = \"Accept: application/vnd.github+json\"\nheader = \"X-GitHub-Api-Version: 2022-11-28\"\nheader = \"User-Agent: Qubit-Desktop\"\nrequest = \"{method}\"\nwrite-out = \"\\n%{{http_code}}\"\n"
    );
    if let Some(t) = token.filter(|t| !t.trim().is_empty()) {
        if t.chars().any(|c| c == '"' || c == '\\' || c.is_control()) {
            return Err(ApiError::invalid("stored GitHub token is malformed"));
        }
        cfg.push_str(&format!(
            "header = \"Authorization: Bearer {}\"\n",
            t.trim()
        ));
    }
    let program = if cfg!(windows) { "curl.exe" } else { "curl" };
    let mut c = tokio::process::Command::new(program);
    c.args(["-sS", "-L", "--max-time", "25", "-K", "-"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    #[cfg(windows)]
    c.creation_flags(0x0800_0000);
    let mut child = c.spawn().map_err(|e| {
        ApiError::new(
            "devops",
            format!("curl is required for GitHub Actions: {e}"),
        )
    })?;
    if let Some(mut stdin) = child.stdin.take() {
        stdin
            .write_all(cfg.as_bytes())
            .await
            .map_err(|e| err(e.to_string()))?;
    }
    let out = child
        .wait_with_output()
        .await
        .map_err(|e| err(e.to_string()))?;
    if !out.status.success() {
        return Err(err(format!(
            "GitHub request failed: {}",
            String::from_utf8_lossy(&out.stderr).trim()
        )));
    }
    let text = String::from_utf8_lossy(&out.stdout);
    let (body, code) = text.rsplit_once('\n').unwrap_or((&text, "0"));
    let code: u16 = code.trim().parse().unwrap_or(0);
    let json: Value = serde_json::from_str(body).unwrap_or(Value::Null);
    if !(200..300).contains(&code) {
        let msg = json["message"].as_str().unwrap_or("request failed");
        return Err(ApiError::new(
            if code == 401 || code == 403 {
                "auth"
            } else {
                "devops"
            },
            format!("GitHub {code}: {msg}"),
        ));
    }
    Ok(json)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowRun {
    pub id: u64,
    pub name: String,
    pub title: String,
    pub branch: String,
    pub sha: String,
    pub event: String,
    pub status: String,
    pub conclusion: Option<String>,
    pub run_number: u64,
    pub actor: String,
    pub created_at: String,
    pub updated_at: String,
    pub url: String,
}

fn st(v: &Value, k: &str) -> String {
    v[k].as_str().unwrap_or_default().to_string()
}

#[tauri::command]
pub async fn github_runs(state: State<'_, AppState>, repo: String) -> ApiResult<Vec<WorkflowRun>> {
    if !valid_repo(&repo) {
        return Err(ApiError::invalid("use owner/repository"));
    }
    let v = github(
        &state,
        "GET",
        &format!("/repos/{repo}/actions/runs?per_page=25"),
    )
    .await?;
    Ok(v["workflow_runs"]
        .as_array()
        .map(|a| {
            a.iter()
                .map(|r| WorkflowRun {
                    id: r["id"].as_u64().unwrap_or(0),
                    name: st(r, "name"),
                    title: st(r, "display_title"),
                    branch: st(r, "head_branch"),
                    sha: st(r, "head_sha").chars().take(7).collect(),
                    event: st(r, "event"),
                    status: st(r, "status"),
                    conclusion: r["conclusion"].as_str().map(String::from),
                    run_number: r["run_number"].as_u64().unwrap_or(0),
                    actor: st(&r["actor"], "login"),
                    created_at: st(r, "created_at"),
                    updated_at: st(r, "updated_at"),
                    url: st(r, "html_url"),
                })
                .collect()
        })
        .unwrap_or_default())
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowJob {
    pub name: String,
    pub status: String,
    pub conclusion: Option<String>,
    pub started_at: String,
    pub completed_at: String,
    pub steps: Vec<(String, String)>,
}

#[tauri::command]
pub async fn github_jobs(
    state: State<'_, AppState>,
    repo: String,
    run_id: u64,
) -> ApiResult<Vec<WorkflowJob>> {
    if !valid_repo(&repo) {
        return Err(ApiError::invalid("use owner/repository"));
    }
    let v = github(
        &state,
        "GET",
        &format!("/repos/{repo}/actions/runs/{run_id}/jobs"),
    )
    .await?;
    Ok(v["jobs"]
        .as_array()
        .map(|a| {
            a.iter()
                .map(|j| WorkflowJob {
                    name: st(j, "name"),
                    status: st(j, "status"),
                    conclusion: j["conclusion"].as_str().map(String::from),
                    started_at: st(j, "started_at"),
                    completed_at: st(j, "completed_at"),
                    steps: j["steps"]
                        .as_array()
                        .map(|s| {
                            s.iter()
                                .map(|x| {
                                    (
                                        st(x, "name"),
                                        x["conclusion"]
                                            .as_str()
                                            .unwrap_or(x["status"].as_str().unwrap_or(""))
                                            .to_string(),
                                    )
                                })
                                .collect()
                        })
                        .unwrap_or_default(),
                })
                .collect()
        })
        .unwrap_or_default())
}

/// Re-run a workflow run (needs a token with `actions: write`).
#[tauri::command]
pub async fn github_rerun(
    state: State<'_, AppState>,
    repo: String,
    run_id: u64,
    failed_only: bool,
) -> ApiResult<()> {
    if !valid_repo(&repo) {
        return Err(ApiError::invalid("use owner/repository"));
    }
    let path = if failed_only {
        format!("/repos/{repo}/actions/runs/{run_id}/rerun-failed-jobs")
    } else {
        format!("/repos/{repo}/actions/runs/{run_id}/rerun")
    };
    github(&state, "POST", &path).await.map(|_| ())
}

/// Save (or with `None`, remove) the GitHub token in the OS keychain.
#[tauri::command]
pub fn github_token_set(state: State<'_, AppState>, token: Option<String>) -> ApiResult<()> {
    match token
        .map(|t| t.trim().to_string())
        .filter(|t| !t.is_empty())
    {
        Some(t) => {
            if t.len() > 512
                || t.chars()
                    .any(|c| c.is_whitespace() || c == '"' || c == '\\' || c.is_control())
            {
                return Err(ApiError::invalid("that does not look like a GitHub token"));
            }
            state
                .secrets
                .set(GITHUB_SECRET_ID, qubit_store::SecretKind::Password, &t)?;
        }
        None => state
            .secrets
            .delete(GITHUB_SECRET_ID, qubit_store::SecretKind::Password)?,
    }
    Ok(())
}

#[tauri::command]
pub fn github_token_status(state: State<'_, AppState>) -> bool {
    state
        .secrets
        .get(GITHUB_SECRET_ID, qubit_store::SecretKind::Password)
        .ok()
        .flatten()
        .is_some()
}

#[cfg(test)]
mod tests {
    use super::valid_repo;
    #[test]
    fn repos() {
        assert!(valid_repo("tauri-apps/tauri"));
        assert!(valid_repo("a_b/c.d-e"));
        assert!(!valid_repo("a/b/c"));
        assert!(!valid_repo("a"));
        assert!(!valid_repo("../x"));
        assert!(!valid_repo("a/b?x=1"));
        assert!(!valid_repo("a/b\"x"));
    }
}
