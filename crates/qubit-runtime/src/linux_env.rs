//! Local Linux environments backed by Docker/Podman containers or WSL.
//!
//! Containers are created unprivileged (`no-new-privileges`, no host mounts
//! unless requested, ports published on 127.0.0.1 only) with a named volume
//! for `/root` so the home directory survives resets of the container.

use crate::catalog::{self, Distro};
use crate::detect::Engine;
use crate::run;
use serde::{Deserialize, Serialize};

pub const LOGIN_SHELL: &str =
    "if command -v bash >/dev/null 2>&1; then exec bash -l; else exec sh -l; fi";

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LaunchOptions {
    pub memory_mb: Option<u32>,
    pub cpus: Option<f32>,
    /// (host_port, container_port); host side bound to 127.0.0.1.
    #[serde(default)]
    pub ports: Vec<(u16, u16)>,
    /// Optional host directory mounted at /workspace (explicit opt-in).
    pub host_dir: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LaunchPlan {
    pub program: String,
    pub args: Vec<String>,
    pub title: String,
    /// "run" (first start, pulls the image), "start" or "exec".
    pub mode: String,
}

pub fn container_name(distro_id: &str) -> String {
    format!("qubit-{distro_id}")
}

pub fn volume_name(distro_id: &str) -> String {
    format!("qubit-{distro_id}-home")
}

/// Arguments for the very first `run`. Pure, so it is unit-tested.
pub fn run_args(d: &Distro, o: &LaunchOptions) -> Vec<String> {
    let mut a: Vec<String> = vec![
        "run".into(),
        "-it".into(),
        "--name".into(),
        container_name(d.id),
        "--hostname".into(),
        d.id.into(),
        "--label".into(),
        "qubit.managed=true".into(),
        "--label".into(),
        format!("qubit.distro={}", d.id),
        "--security-opt".into(),
        "no-new-privileges".into(),
        "-e".into(),
        "TERM=xterm-256color".into(),
        "-v".into(),
        format!("{}:/root", volume_name(d.id)),
        "-w".into(),
        "/root".into(),
    ];
    if let Some(m) = o.memory_mb.filter(|m| *m >= 64) {
        a.push("--memory".into());
        a.push(format!("{m}m"));
    }
    if let Some(c) = o.cpus.filter(|c| *c > 0.0) {
        a.push("--cpus".into());
        a.push(format!("{c}"));
    }
    for (h, c) in &o.ports {
        a.push("-p".into());
        a.push(format!("127.0.0.1:{h}:{c}"));
    }
    if let Some(dir) = o.host_dir.as_deref().filter(|d| !d.trim().is_empty()) {
        a.push("-v".into());
        a.push(format!("{dir}:/workspace"));
    }
    a.push(d.image.into());
    a.push("/bin/sh".into());
    a.push("-c".into());
    a.push(LOGIN_SHELL.into());
    a
}

pub fn exec_args(distro_id: &str) -> Vec<String> {
    vec![
        "exec".into(),
        "-it".into(),
        "-w".into(),
        "/root".into(),
        container_name(distro_id),
        "/bin/sh".into(),
        "-c".into(),
        LOGIN_SHELL.into(),
    ]
}

/// Container state: "running", "exited", "created", ... or None if absent.
pub async fn state(engine: Engine, distro_id: &str) -> Option<String> {
    let name = container_name(distro_id);
    match run(
        engine.executable(),
        &["inspect", "-f", "{{.State.Status}}", &name],
        8,
    )
    .await
    {
        Some((true, out, _)) => Some(String::from_utf8_lossy(&out).trim().to_string()),
        _ => None,
    }
}

pub async fn plan_launch(
    engine: Engine,
    distro_id: &str,
    opts: &LaunchOptions,
) -> Result<LaunchPlan, String> {
    let d =
        catalog::find(distro_id).ok_or_else(|| format!("unknown distribution '{distro_id}'"))?;
    let program = engine.executable().to_string();
    let title = format!("{} ({})", d.name, engine.program());
    Ok(match state(engine, distro_id).await.as_deref() {
        Some("running") => LaunchPlan {
            program,
            args: exec_args(distro_id),
            title,
            mode: "exec".into(),
        },
        Some(_) => LaunchPlan {
            program,
            args: vec!["start".into(), "-ai".into(), container_name(distro_id)],
            title,
            mode: "start".into(),
        },
        None => LaunchPlan {
            program,
            args: run_args(d, opts),
            title,
            mode: "run".into(),
        },
    })
}

pub async fn stop(engine: Engine, distro_id: &str) -> Result<(), String> {
    match run(
        engine.executable(),
        &["stop", "-t", "5", &container_name(distro_id)],
        30,
    )
    .await
    {
        Some((true, _, _)) => Ok(()),
        Some((false, _, e)) => Err(e.trim().to_string()),
        None => Err("timed out".into()),
    }
}

/// Remove the container; with `delete_home` also its persistent home volume.
pub async fn remove(engine: Engine, distro_id: &str, delete_home: bool) -> Result<(), String> {
    match run(
        engine.executable(),
        &["rm", "-f", &container_name(distro_id)],
        30,
    )
    .await
    {
        Some((true, _, _)) => {}
        Some((false, _, e))
            if !e.contains("No such container") && !e.contains("no such container") =>
        {
            return Err(e.trim().to_string())
        }
        _ => {}
    }
    if delete_home {
        let _ = run(
            engine.executable(),
            &["volume", "rm", &volume_name(distro_id)],
            30,
        )
        .await;
    }
    Ok(())
}

pub fn wsl_open(name: &str) -> LaunchPlan {
    LaunchPlan {
        program: "wsl.exe".into(),
        args: vec!["-d".into(), name.into(), "--cd".into(), "~".into()],
        title: format!("{name} (WSL)"),
        mode: "wsl".into(),
    }
}

pub fn wsl_install(name: &str) -> LaunchPlan {
    LaunchPlan {
        program: "wsl.exe".into(),
        args: vec!["--install".into(), "-d".into(), name.into()],
        title: format!("Installing {name}"),
        mode: "wsl-install".into(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn run_args_are_unprivileged_and_loopback_only() {
        let d = catalog::find("ubuntu").unwrap();
        let a = run_args(
            d,
            &LaunchOptions {
                memory_mb: Some(512),
                cpus: Some(1.5),
                ports: vec![(8080, 80)],
                host_dir: None,
            },
        );
        let joined = a.join(" ");
        assert!(!joined.contains("--privileged"));
        assert!(joined.contains("no-new-privileges"));
        assert!(joined.contains("-p 127.0.0.1:8080:80"));
        assert!(joined.contains("--memory 512m"));
        assert!(joined.contains("--cpus 1.5"));
        assert!(joined.contains("qubit-ubuntu-home:/root"));
        assert!(!joined.contains("/workspace"));
        // image comes right before the command
        let img = a.iter().position(|x| x == d.image).unwrap();
        assert_eq!(a[img + 1], "/bin/sh");
        assert_eq!(a.last().unwrap(), LOGIN_SHELL);
    }

    #[test]
    fn tiny_memory_limit_is_ignored() {
        let d = catalog::find("alpine").unwrap();
        let a = run_args(
            d,
            &LaunchOptions {
                memory_mb: Some(8),
                ..Default::default()
            },
        );
        assert!(!a.contains(&"--memory".to_string()));
    }
}
