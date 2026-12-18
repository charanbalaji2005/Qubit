//! Detects what can run Linux locally and describes how to launch it.
//!
//! Qubit never pretends a container is a VM: environments are labelled with
//! the backend that actually runs them (WSL distribution, Docker or Podman
//! container sharing the host kernel).

pub mod catalog;
pub mod clients;
mod detect;
pub mod devops;
pub mod linux_env;
mod monitor;
pub mod remote_desktop;

pub use catalog::{Distro, CATALOG};
pub use detect::{
    container_action, detect, list_containers, parse_wsl_list, parse_wsl_online, ContainerInfo,
    Engine, EngineStatus, RuntimeReport, WslDistro, WslStatus,
};
pub use monitor::{system_summary, InterfaceInfo, LocalMetrics, LocalMonitor, SystemSummary};

/// Build a command that does not flash a console window on Windows.
pub(crate) fn command(program: &str) -> tokio::process::Command {
    #[allow(unused_mut)]
    let mut c = tokio::process::Command::new(program);
    #[cfg(windows)]
    {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        c.creation_flags(CREATE_NO_WINDOW);
    }
    c.kill_on_drop(true);
    c
}

/// Run a command with a timeout and return (success, stdout bytes, stderr).
pub(crate) async fn run(
    program: &str,
    args: &[&str],
    secs: u64,
) -> Option<(bool, Vec<u8>, String)> {
    let fut = command(program).args(args).output();
    match tokio::time::timeout(std::time::Duration::from_secs(secs), fut).await {
        Ok(Ok(o)) => Some((
            o.status.success(),
            o.stdout,
            String::from_utf8_lossy(&o.stderr).into_owned(),
        )),
        _ => None,
    }
}
