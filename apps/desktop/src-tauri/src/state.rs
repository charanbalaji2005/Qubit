use qubit_core::metrics::Sample;
use qubit_pty::PtySession;
use qubit_runtime::LocalMonitor;
use qubit_ssh::tunnel::TunnelHandle;
use qubit_ssh::{KnownHosts, SftpClient, ShellHandle, SshClient};
use qubit_store::{Secrets, Store};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Instant;
use tokio::sync::oneshot;
use tokio_util::sync::CancellationToken;

pub enum Session {
    Stream(crate::stream::Input),
    Local(Arc<PtySession>),
    Ssh {
        shell: ShellHandle,
        client: Arc<SshClient>,
    },
}

pub struct RunningTunnel {
    pub handle: TunnelHandle,
    pub client: Arc<SshClient>,
    pub started_at: i64,
}

pub struct AppState {
    pub data_dir: PathBuf,
    pub store: Store,
    pub secrets: Secrets,
    pub known: Arc<KnownHosts>,
    pub sessions: Mutex<HashMap<String, Session>>,
    pub sftp: tokio::sync::Mutex<HashMap<String, Arc<SftpClient>>>,
    pub metrics_prev: Mutex<HashMap<String, (Sample, Instant)>>,
    pub tunnels: Mutex<HashMap<String, RunningTunnel>>,
    pub transfers: Mutex<HashMap<String, CancellationToken>>,
    pub prompts: Mutex<HashMap<String, oneshot::Sender<Option<Vec<String>>>>>,
    pub local_monitor: Mutex<LocalMonitor>,
    pub telemetry: crate::telemetry::Telemetry,
    pub servers: Mutex<HashMap<&'static str, crate::servers::RunningServer>>,
}

/// Lock a std mutex, recovering from poisoning (a panicked holder must not
/// take the whole app down).
pub fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|p| p.into_inner())
}

impl AppState {
    pub fn new(data_dir: PathBuf) -> Result<Self, String> {
        std::fs::create_dir_all(&data_dir)
            .map_err(|e| format!("cannot create {}: {e}", data_dir.display()))?;
        let store = Store::open(&data_dir.join("qubit.db")).map_err(|e| e.to_string())?;
        Ok(Self {
            known: Arc::new(KnownHosts::new(
                data_dir.join("known_hosts"),
                KnownHosts::default_user_file(),
            )),
            data_dir,
            store,
            secrets: Secrets::new("dev.qubit.desktop"),
            sessions: Mutex::new(HashMap::new()),
            sftp: tokio::sync::Mutex::new(HashMap::new()),
            metrics_prev: Mutex::new(HashMap::new()),
            tunnels: Mutex::new(HashMap::new()),
            transfers: Mutex::new(HashMap::new()),
            prompts: Mutex::new(HashMap::new()),
            local_monitor: Mutex::new(LocalMonitor::new()),
            telemetry: Default::default(),
            servers: Mutex::new(HashMap::new()),
        })
    }

    pub fn ssh_client(&self, session_id: &str) -> Option<Arc<SshClient>> {
        match lock(&self.sessions).get(session_id) {
            Some(Session::Ssh { client, .. }) => Some(client.clone()),
            _ => None,
        }
    }
}
