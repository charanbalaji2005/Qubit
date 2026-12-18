//! Terminal session commands: local shells, Linux environments, containers
//! and SSH shells all stream through the same `Channel<TermMsg>`.

use crate::error::{ApiError, ApiResult};
use crate::state::{lock, AppState, Session};
use base64::Engine as _;
use qubit_core::{ConnectionProfile, TermEvent, TermSize};
use qubit_pty::{PtySession, SpawnSpec};
use qubit_runtime::linux_env::{self, LaunchOptions, LaunchPlan};
use qubit_runtime::Engine;
use qubit_ssh::{AuthSecret, ConnectOptions, PromptRequest, Prompter, SshClient};
use qubit_store::SecretKind;
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use std::time::Duration;
use tauri::ipc::Channel;
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::sync::mpsc;

#[derive(Clone, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum TermMsg {
    /// Base64-encoded raw bytes (terminal output is not guaranteed UTF-8).
    Data {
        data: String,
    },
    Exit {
        code: Option<i32>,
    },
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenedSession {
    pub session_id: String,
    pub title: String,
    pub kind: String,
}

const MAX_BATCH: usize = 64 * 1024;

/// Forward backend events to the UI, coalescing bursts into ≤64 KiB frames so
/// heavy output (e.g. `cat` of a big file) doesn't flood the IPC bridge.
fn pump(
    app: AppHandle,
    session_id: String,
    mut rx: mpsc::Receiver<TermEvent>,
    channel: Channel<TermMsg>,
) {
    tauri::async_runtime::spawn(async move {
        let b64 = base64::engine::general_purpose::STANDARD;
        while let Some(ev) = rx.recv().await {
            match ev {
                TermEvent::Data(mut buf) => {
                    let mut exit = None;
                    while buf.len() < MAX_BATCH {
                        match rx.try_recv() {
                            Ok(TermEvent::Data(more)) => buf.extend(more),
                            Ok(TermEvent::Exit(c)) => {
                                exit = Some(c);
                                break;
                            }
                            Err(_) => break,
                        }
                    }
                    if channel
                        .send(TermMsg::Data {
                            data: b64.encode(&buf),
                        })
                        .is_err()
                    {
                        break;
                    }
                    if let Some(code) = exit {
                        let _ = channel.send(TermMsg::Exit { code });
                        break;
                    }
                }
                TermEvent::Exit(code) => {
                    let _ = channel.send(TermMsg::Exit { code });
                    break;
                }
            }
        }
        let state = app.state::<AppState>();
        lock(&state.sessions).remove(&session_id);
        state.sftp.lock().await.remove(&session_id);
        lock(&state.metrics_prev).remove(&session_id);
    });
}

pub(crate) fn spawn_local(
    app: &AppHandle,
    state: &AppState,
    spec: SpawnSpec,
    size: TermSize,
    channel: Channel<TermMsg>,
    title: String,
    kind: &str,
) -> ApiResult<OpenedSession> {
    let (pty, rx) = PtySession::spawn(&spec, size)?;
    let id = uuid::Uuid::new_v4().to_string();
    lock(&state.sessions).insert(id.clone(), Session::Local(pty));
    pump(app.clone(), id.clone(), rx, channel);
    Ok(OpenedSession {
        session_id: id,
        title,
        kind: kind.into(),
    })
}

#[tauri::command]
pub fn shells_list() -> Vec<qubit_pty::ShellInfo> {
    qubit_pty::discover_shells()
}

#[tauri::command]
pub fn term_open_local(
    app: AppHandle,
    state: State<'_, AppState>,
    shell_id: Option<String>,
    cols: u16,
    rows: u16,
    channel: Channel<TermMsg>,
) -> ApiResult<OpenedSession> {
    let shells = qubit_pty::discover_shells();
    let shell = match shell_id {
        Some(id) => shells
            .into_iter()
            .find(|s| s.id == id)
            .ok_or_else(|| ApiError::not_found("shell"))?,
        None => shells
            .iter()
            .find(|s| s.is_default)
            .or(shells.first())
            .cloned()
            .ok_or_else(|| ApiError::not_found("shell"))?,
    };
    let spec = SpawnSpec {
        program: shell.program.clone(),
        args: shell.args.clone(),
        ..Default::default()
    };
    spawn_local(
        &app,
        &state,
        spec,
        TermSize { cols, rows },
        channel,
        shell.name.clone(),
        "local",
    )
}

#[tauri::command]
pub async fn term_open_client(
    app: AppHandle,
    state: State<'_, AppState>,
    client: qubit_runtime::clients::Client,
    cols: u16,
    rows: u16,
    channel: Channel<TermMsg>,
) -> ApiResult<OpenedSession> {
    if matches!(
        client.protocol.as_str(),
        "serial" | "telnet" | "rlogin" | "raw"
    ) {
        let (input, rx) = crate::stream::open(&client)
            .await
            .map_err(ApiError::invalid)?;
        let id = uuid::Uuid::new_v4().to_string();
        lock(&state.sessions).insert(id.clone(), Session::Stream(input));
        pump(app, id.clone(), rx, channel);
        return Ok(OpenedSession {
            session_id: id,
            title: format!("{} · {}", client.protocol.to_uppercase(), client.host),
            kind: "stream".into(),
        });
    }
    let (program, args) = client.resolve().map_err(ApiError::invalid)?;
    // As the first process of a ConPTY, Windows OpenSSH holds back output
    // until the next keystroke; started from cmd it streams normally.
    // `resolve` only allows [A-Za-z0-9._-], IPv6 and numbers, so cmd sees no
    // metacharacters.
    let (program, args) = if cfg!(windows) {
        let mut wrapped = vec!["/d".to_string(), "/c".to_string(), program];
        wrapped.extend(args);
        ("cmd.exe".to_string(), wrapped)
    } else {
        (program, args)
    };
    let mut spec = SpawnSpec {
        program,
        args,
        ..Default::default()
    };
    if cfg!(windows) && client.protocol == "x11" && std::env::var_os("DISPLAY").is_none() {
        spec.env.push(("DISPLAY".into(), "localhost:0.0".into()));
    }
    spawn_local(
        &app,
        &state,
        spec,
        TermSize { cols, rows },
        channel,
        format!("{} · {}", client.protocol.to_uppercase(), client.host),
        "local",
    )
}

fn plan_to_spec(p: &LaunchPlan) -> SpawnSpec {
    SpawnSpec {
        program: p.program.clone(),
        args: p.args.clone(),
        ..Default::default()
    }
}

#[tauri::command]
pub async fn term_open_linux(
    app: AppHandle,
    state: State<'_, AppState>,
    engine: String,
    distro_id: String,
    options: Option<LaunchOptions>,
    cols: u16,
    rows: u16,
    channel: Channel<TermMsg>,
) -> ApiResult<OpenedSession> {
    let engine = Engine::parse(&engine)
        .ok_or_else(|| ApiError::invalid("engine must be docker or podman"))?;
    let plan = linux_env::plan_launch(engine, &distro_id, &options.unwrap_or_default()).await?;
    state.store.audit(
        "linux.launch",
        &distro_id,
        &format!("{} {}", plan.program, plan.mode),
    );
    spawn_local(
        &app,
        &state,
        plan_to_spec(&plan),
        TermSize { cols, rows },
        channel,
        plan.title,
        "linux",
    )
}

fn valid_container_ref(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 128
        && s.chars()
            .all(|c| c.is_ascii_alphanumeric() || "_.-".contains(c))
}

#[tauri::command]
pub fn term_open_container(
    app: AppHandle,
    state: State<'_, AppState>,
    engine: String,
    container: String,
    cols: u16,
    rows: u16,
    channel: Channel<TermMsg>,
) -> ApiResult<OpenedSession> {
    let engine = Engine::parse(&engine)
        .ok_or_else(|| ApiError::invalid("engine must be docker or podman"))?;
    if !valid_container_ref(&container) {
        return Err(ApiError::invalid("invalid container name"));
    }
    let spec = SpawnSpec {
        program: engine.executable().into(),
        args: vec![
            "exec".into(),
            "-it".into(),
            container.clone(),
            "/bin/sh".into(),
            "-c".into(),
            linux_env::LOGIN_SHELL.into(),
        ],
        ..Default::default()
    };
    spawn_local(
        &app,
        &state,
        spec,
        TermSize { cols, rows },
        channel,
        container,
        "container",
    )
}

#[tauri::command]
pub fn term_open_wsl(
    app: AppHandle,
    state: State<'_, AppState>,
    name: String,
    install: bool,
    cols: u16,
    rows: u16,
    channel: Channel<TermMsg>,
) -> ApiResult<OpenedSession> {
    if !cfg!(windows) {
        return Err(ApiError::new(
            "unsupported",
            "WSL is only available on Windows",
        ));
    }
    if !name
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || "_.-".contains(c))
    {
        return Err(ApiError::invalid("invalid distribution name"));
    }
    let plan = if install {
        linux_env::wsl_install(&name)
    } else {
        linux_env::wsl_open(&name)
    };
    if install {
        state.store.audit("wsl.install", &name, "");
    }
    spawn_local(
        &app,
        &state,
        plan_to_spec(&plan),
        TermSize { cols, rows },
        channel,
        plan.title,
        "wsl",
    )
}

// ---------------------------------------------------------------------------
// SSH
// ---------------------------------------------------------------------------

#[derive(Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Credentials {
    pub password: Option<String>,
    pub passphrase: Option<String>,
    /// Store the provided secret in the OS keyring after a successful login.
    #[serde(default)]
    pub remember: bool,
}

fn make_prompter(app: AppHandle) -> Prompter {
    Arc::new(move |req: PromptRequest| {
        let app = app.clone();
        Box::pin(async move {
            let id = uuid::Uuid::new_v4().to_string();
            let (tx, rx) = tokio::sync::oneshot::channel();
            lock(&app.state::<AppState>().prompts).insert(id.clone(), tx);
            let _ = app.emit(
                "auth://prompt",
                serde_json::json!({ "id": id, "request": req }),
            );
            let answer = tokio::time::timeout(Duration::from_secs(300), rx)
                .await
                .ok()
                .and_then(|r| r.ok())
                .flatten();
            lock(&app.state::<AppState>().prompts).remove(&id);
            answer
        })
    })
}

#[tauri::command]
pub fn prompt_answer(state: State<'_, AppState>, id: String, answers: Option<Vec<String>>) {
    if let Some(tx) = lock(&state.prompts).remove(&id) {
        let _ = tx.send(answers);
    }
}

/// Resolve a saved (or ad-hoc) profile into connect options, pulling secrets
/// from the keyring. `creds` override stored secrets for the *target* only.
pub(crate) fn build_options(
    state: &AppState,
    profile: &ConnectionProfile,
    creds: &Credentials,
    depth: u8,
) -> ApiResult<ConnectOptions> {
    if depth > 4 {
        return Err(ApiError::invalid("jump host chain is too long"));
    }
    let stored = |kind| -> ApiResult<Option<String>> {
        if profile.id.is_empty() || !profile.has_secret {
            return Ok(None);
        }
        Ok(state.secrets.get(&profile.id, kind)?)
    };
    let auth = match profile.auth {
        qubit_core::AuthMethod::Password => {
            let pw = match creds.password.clone() {
                Some(p) => p,
                None => stored(SecretKind::Password)?.ok_or_else(|| {
                    ApiError::new(
                        "needsPassword",
                        format!(
                            "Enter the password for {}@{}",
                            profile.username, profile.host
                        ),
                    )
                })?,
            };
            AuthSecret::Password(pw)
        }
        qubit_core::AuthMethod::PrivateKey => AuthSecret::PrivateKey {
            path: profile.key_path.clone().unwrap_or_default().into(),
            passphrase: match creds.passphrase.clone() {
                Some(p) => Some(p),
                None => stored(SecretKind::Passphrase)?,
            },
        },
        qubit_core::AuthMethod::Agent => AuthSecret::Agent,
        qubit_core::AuthMethod::KeyboardInteractive => AuthSecret::KeyboardInteractive {
            password: match creds.password.clone() {
                Some(p) => Some(p),
                None => stored(SecretKind::Password)?,
            },
        },
    };
    let jump = match &profile.jump_id {
        Some(jid) => {
            let jp = state
                .store
                .get_connection(jid)
                .map_err(|_| ApiError::not_found("jump host"))?;
            Some(Box::new(
                build_options(state, &jp, &Credentials::default(), depth + 1).map_err(
                    |mut e| {
                        e.message = format!("Jump host '{}': {}", jp.name, e.message);
                        e
                    },
                )?,
            ))
        }
        None => None,
    };
    let timeout = state
        .store
        .get_setting("ssh.connectTimeout")
        .ok()
        .flatten()
        .and_then(|v| v.as_u64())
        .unwrap_or(15) as u32;
    Ok(ConnectOptions {
        host: profile.host.clone(),
        port: profile.port,
        username: profile.username.clone(),
        auth,
        keepalive_secs: profile.keepalive_secs,
        timeout_secs: timeout,
        jump,
    })
}

pub(crate) fn resolve_profile(
    state: &AppState,
    profile: ConnectionProfile,
) -> ApiResult<ConnectionProfile> {
    if profile.id.is_empty() {
        profile.validate().map_err(ApiError::invalid)?;
        Ok(profile)
    } else {
        // Never trust client-side copies of saved profiles.
        Ok(state.store.get_connection(&profile.id)?)
    }
}

pub(crate) async fn connect_profile(
    app: &AppHandle,
    state: &AppState,
    profile: &ConnectionProfile,
    creds: &Credentials,
) -> ApiResult<Arc<SshClient>> {
    let opts = build_options(state, profile, creds, 0)?;
    let client =
        SshClient::connect(opts, state.known.clone(), Some(make_prompter(app.clone()))).await?;
    if !profile.id.is_empty() {
        let _ = state.store.touch_connection(&profile.id);
        if creds.remember {
            let saved = match profile.auth {
                qubit_core::AuthMethod::Password | qubit_core::AuthMethod::KeyboardInteractive => {
                    creds
                        .password
                        .as_deref()
                        .map(|p| state.secrets.set(&profile.id, SecretKind::Password, p))
                }
                qubit_core::AuthMethod::PrivateKey => creds
                    .passphrase
                    .as_deref()
                    .map(|p| state.secrets.set(&profile.id, SecretKind::Passphrase, p)),
                qubit_core::AuthMethod::Agent => None,
            };
            match saved {
                Some(Ok(())) => {
                    let _ = state.store.set_has_secret(&profile.id, true);
                }
                Some(Err(e)) => tracing::warn!("could not save secret: {e}"),
                None => {}
            }
        }
    }
    Ok(client)
}

#[tauri::command]
pub async fn term_open_ssh(
    app: AppHandle,
    state: State<'_, AppState>,
    profile: ConnectionProfile,
    credentials: Option<Credentials>,
    cols: u16,
    rows: u16,
    channel: Channel<TermMsg>,
) -> ApiResult<OpenedSession> {
    let profile = resolve_profile(&state, profile)?;
    let creds = credentials.unwrap_or_default();
    let target = format!("{}@{}:{}", profile.username, profile.host, profile.port);
    let client = match connect_profile(&app, &state, &profile, &creds).await {
        Ok(c) => c,
        Err(e) => {
            state.store.audit("ssh.connect.failed", &target, &e.code);
            return Err(e);
        }
    };
    let env = vec![
        ("LANG".to_string(), "en_US.UTF-8".to_string()),
        ("TERM_PROGRAM".into(), "Qubit".into()),
    ];
    let (shell, rx) = client.open_shell(TermSize { cols, rows }, &env).await?;
    state.store.audit("ssh.connect", &target, &profile.name);
    let id = uuid::Uuid::new_v4().to_string();
    lock(&state.sessions).insert(id.clone(), Session::Ssh { shell, client });
    pump(app.clone(), id.clone(), rx, channel);
    Ok(OpenedSession {
        session_id: id,
        title: profile.name.clone(),
        kind: "ssh".into(),
    })
}

/// Open another shell on an already-authenticated SSH connection (used when
/// splitting an SSH pane), so no second login or MFA prompt is needed.
#[tauri::command]
pub async fn term_open_ssh_shared(
    app: AppHandle,
    state: State<'_, AppState>,
    source_session_id: String,
    title: String,
    cols: u16,
    rows: u16,
    channel: Channel<TermMsg>,
) -> ApiResult<OpenedSession> {
    let client = state
        .ssh_client(&source_session_id)
        .ok_or_else(|| ApiError::new("closed", "the original SSH session is closed"))?;
    if client.is_closed() {
        return Err(ApiError::new(
            "closed",
            "the original SSH connection is closed",
        ));
    }
    let env = vec![
        ("LANG".to_string(), "en_US.UTF-8".to_string()),
        ("TERM_PROGRAM".into(), "Qubit".into()),
    ];
    let (shell, rx) = client.open_shell(TermSize { cols, rows }, &env).await?;
    let id = uuid::Uuid::new_v4().to_string();
    lock(&state.sessions).insert(id.clone(), Session::Ssh { shell, client });
    pump(app.clone(), id.clone(), rx, channel);
    Ok(OpenedSession {
        session_id: id,
        title,
        kind: "ssh".into(),
    })
}

#[tauri::command]
pub async fn stream_write(
    state: State<'_, AppState>,
    session_id: String,
    bytes: Vec<u8>,
) -> ApiResult<()> {
    let tx = match lock(&state.sessions).get(&session_id) {
        Some(Session::Stream(input)) => input.clone(),
        _ => return Err(ApiError::invalid("No active stream")),
    };
    tx.send(bytes)
        .await
        .map_err(|_| ApiError::invalid("Connection closed"))
}

#[tauri::command]
pub async fn term_write(
    state: State<'_, AppState>,
    session_id: String,
    data: String,
) -> ApiResult<()> {
    let target = {
        let s = lock(&state.sessions);
        match s.get(&session_id) {
            Some(Session::Local(p)) => Err(p.clone()),
            Some(Session::Stream(input)) => {
                return input
                    .try_send(data.into_bytes())
                    .map_err(|e| ApiError::new("stream", e.to_string()))
            }
            Some(Session::Ssh { shell, .. }) => Ok(shell.clone()),
            None => return Err(ApiError::new("closed", "session is closed")),
        }
    };
    match target {
        Err(pty) => tauri::async_runtime::spawn_blocking(move || pty.write(data.as_bytes()))
            .await
            .map_err(|e| ApiError::new("pty", e.to_string()))??,
        Ok(shell) => {
            if !shell.write(data.into_bytes()).await {
                return Err(ApiError::new("closed", "session is closed"));
            }
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn term_resize(
    state: State<'_, AppState>,
    session_id: String,
    cols: u16,
    rows: u16,
) -> ApiResult<()> {
    let size = TermSize {
        cols: cols.max(2),
        rows: rows.max(1),
    };
    let shell = {
        let s = lock(&state.sessions);
        match s.get(&session_id) {
            Some(Session::Local(p)) => {
                p.resize(size)?;
                None
            }
            Some(Session::Ssh { shell, .. }) => Some(shell.clone()),
            Some(Session::Stream(_)) => None,
            None => None,
        }
    };
    if let Some(sh) = shell {
        sh.resize(size).await;
    }
    Ok(())
}

#[tauri::command]
pub async fn term_close(state: State<'_, AppState>, session_id: String) -> ApiResult<()> {
    let s = lock(&state.sessions).remove(&session_id);
    match s {
        Some(Session::Local(p)) => p.kill(),
        Some(Session::Stream(input)) => drop(input),
        Some(Session::Ssh { shell, client }) => {
            shell.close().await;
            // Other tabs may share nothing with this client; disconnect it.
            if Arc::strong_count(&client) <= 1 {
                client.disconnect().await;
            }
        }
        None => {}
    }
    state.sftp.lock().await.remove(&session_id);
    Ok(())
}

#[tauri::command]
pub async fn ssh_ping(state: State<'_, AppState>, session_id: String) -> ApiResult<f64> {
    let c = state
        .ssh_client(&session_id)
        .ok_or_else(|| ApiError::not_found("ssh session"))?;
    Ok(c.ping().await?.as_secs_f64() * 1000.0)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteMetrics {
    #[serde(flatten)]
    pub metrics: qubit_core::metrics::HostMetrics,
    pub rtt_ms: Option<f64>,
}

#[tauri::command]
pub async fn ssh_metrics(
    state: State<'_, AppState>,
    session_id: String,
) -> ApiResult<RemoteMetrics> {
    use qubit_core::metrics;
    let c = state
        .ssh_client(&session_id)
        .ok_or_else(|| ApiError::not_found("ssh session"))?;
    let rtt = c.ping().await.ok().map(|d| d.as_secs_f64() * 1000.0);
    let out = c
        .exec(
            &metrics::collect_command(),
            Duration::from_secs(10),
            256 * 1024,
        )
        .await?;
    let sample = metrics::parse_sample(&out.stdout);
    let now = std::time::Instant::now();
    let prev = lock(&state.metrics_prev).insert(session_id, (sample.clone(), now));
    let m = match &prev {
        Some((p, t)) => metrics::derive(Some(p), &sample, now.duration_since(*t).as_secs_f64()),
        None => metrics::derive(None, &sample, 0.0),
    };
    Ok(RemoteMetrics {
        metrics: m,
        rtt_ms: rtt,
    })
}

#[tauri::command]
pub async fn ssh_exec(
    state: State<'_, AppState>,
    session_id: String,
    command: String,
) -> ApiResult<qubit_ssh::ExecOutput> {
    let c = state
        .ssh_client(&session_id)
        .ok_or_else(|| ApiError::not_found("ssh session"))?;
    state
        .store
        .audit("ssh.exec", &format!("{}@{}", c.username, c.host), &command);
    Ok(c.exec(&command, Duration::from_secs(60), 1 << 20).await?)
}

#[tauri::command]
pub async fn local_metrics(state: State<'_, AppState>) -> ApiResult<qubit_runtime::LocalMetrics> {
    Ok(lock(&state.local_monitor).sample())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn native_engine_names_preserve_api_ids() {
        for id in ["docker", "podman"] {
            let engine = Engine::parse(id).unwrap();
            assert_eq!(engine.program(), id);
            assert_eq!(
                engine.executable(),
                format!("{id}{}", std::env::consts::EXE_SUFFIX)
            );
        }
    }

    #[tokio::test]
    #[ignore = "requires running Docker with CentOS Stream 9 and Fedora images"]
    async fn docker_distro_pty() {
        for id in ["centos", "fedora"] {
            let plan = linux_env::plan_launch(Engine::Docker, id, &LaunchOptions::default())
                .await
                .unwrap();
            assert_eq!(plan.mode, "run", "requires an unused qubit-{id} name");
            let mut spec = plan_to_spec(&plan);
            // Use a disposable container without touching the user's home volume.
            let volume = spec.args.iter().position(|s| s == "-v").unwrap();
            spec.args.drain(volume..volume + 2);
            spec.args[3] = format!("qubit-test-{id}-{}", std::process::id());
            spec.args.insert(1, "--rm".into());
            let (pty, mut rx) = PtySession::spawn(&spec, TermSize::default()).unwrap();
            let mut out = Vec::new();
            tokio::time::timeout(Duration::from_secs(60), async {
                let mut sent = false;
                while let Some(event) = rx.recv().await {
                    match event {
                        TermEvent::Data(data) => {
                            // ConPTY requests the cursor position on startup.
                            // In the desktop app xterm.js answers this query.
                            if data.windows(4).any(|w| w == b"\x1b[6n") {
                                pty.write(b"\x1b[1;1R").unwrap();
                            }
                            out.extend(data);
                            if !sent && out.contains(&b'#') {
                                pty.write(b". /etc/os-release; echo qubit-check-$ID; exit\r")
                                    .unwrap();
                                sent = true;
                            }
                        }
                        TermEvent::Exit(_) => break,
                    }
                }
            })
            .await
            .ok();
            let output = String::from_utf8_lossy(&out);
            assert!(
                output.contains(&format!("qubit-check-{id}")),
                "{id}: {output:?}"
            );
        }
    }

    #[test]
    fn container_refs() {
        assert!(valid_container_ref("qubit-ubuntu"));
        assert!(valid_container_ref("0123abcd"));
        assert!(!valid_container_ref("a;rm -rf /"));
        assert!(!valid_container_ref(""));
    }
}
