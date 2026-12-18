use crate::error::SshError;
use crate::hostkeys::{describe, KnownHosts};
use crate::sftp::SftpClient;
use crate::shell::{self, ShellHandle};
use futures::future::BoxFuture;
use qubit_core::{TermEvent, TermSize};
use russh::client::{self, KeyboardInteractiveAuthResponse};
use russh::keys::{PrivateKeyWithHashAlg, PublicKey, PublicKeyOrCertificate};
use russh::{ChannelMsg, Disconnect, MethodKind};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::sync::mpsc;

/// Secret material for one connection attempt. Never persisted by this crate.
#[derive(Clone)]
pub enum AuthSecret {
    Password(String),
    PrivateKey {
        path: PathBuf,
        passphrase: Option<String>,
    },
    Agent,
    /// Answer prompts through the [`Prompter`]; `password` (if any) is used for
    /// the first non-echo prompt so a simple password-over-kbd-int login works.
    KeyboardInteractive {
        password: Option<String>,
    },
}

impl std::fmt::Debug for AuthSecret {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        // Never print secrets.
        match self {
            AuthSecret::Password(_) => f.write_str("Password(***)"),
            AuthSecret::PrivateKey { path, .. } => write!(f, "PrivateKey({})", path.display()),
            AuthSecret::Agent => f.write_str("Agent"),
            AuthSecret::KeyboardInteractive { .. } => f.write_str("KeyboardInteractive"),
        }
    }
}

#[derive(Debug, Clone)]
pub struct ConnectOptions {
    pub host: String,
    pub port: u16,
    pub username: String,
    pub auth: AuthSecret,
    /// 0 disables keepalives.
    pub keepalive_secs: u32,
    pub timeout_secs: u32,
    pub jump: Option<Box<ConnectOptions>>,
}

/// A keyboard-interactive request forwarded to the UI (e.g. an OTP prompt).
#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PromptRequest {
    pub host: String,
    pub name: String,
    pub instructions: String,
    pub prompts: Vec<(String, bool)>,
}

/// Asks the user to answer prompts. `None` means the user cancelled.
pub type Prompter =
    Arc<dyn Fn(PromptRequest) -> BoxFuture<'static, Option<Vec<String>>> + Send + Sync>;

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExecOutput {
    pub stdout: String,
    pub stderr: String,
    pub exit_code: Option<u32>,
    pub truncated: bool,
}

pub(crate) struct Handler {
    host: String,
    port: u16,
    known: Arc<KnownHosts>,
    verdict: Arc<Mutex<Option<SshError>>>,
}

impl client::Handler for Handler {
    type Error = russh::Error;

    async fn check_server_key(
        &mut self,
        key: &PublicKeyOrCertificate,
    ) -> Result<bool, Self::Error> {
        let key: PublicKey = match key {
            PublicKeyOrCertificate::PublicKey { key, .. } => key.clone(),
            PublicKeyOrCertificate::Certificate(c) => PublicKey::new(c.public_key().clone(), ""),
        };
        let verdict = match self.known.check(&self.host, self.port, &key) {
            Ok(true) => return Ok(true),
            Ok(false) => SshError::HostKeyUnknown(Box::new(describe(&self.host, self.port, &key))),
            Err(e) => e,
        };
        if let Ok(mut v) = self.verdict.lock() {
            *v = Some(verdict);
        }
        Ok(false)
    }
}

pub struct SshClient {
    handle: client::Handle<Handler>,
    // Keeps the bastion connection alive for as long as this one lives.
    _jump: Option<Arc<SshClient>>,
    pub host: String,
    pub port: u16,
    pub username: String,
}

fn config(keepalive_secs: u32) -> Arc<client::Config> {
    let keepalive = keepalive_secs > 0;
    Arc::new(client::Config {
        nodelay: true,
        keepalive_interval: keepalive.then(|| Duration::from_secs(keepalive_secs as u64)),
        keepalive_max: 3,
        ..Default::default()
    })
}

fn bare_host(h: &str) -> &str {
    h.trim().trim_start_matches('[').trim_end_matches(']')
}

impl SshClient {
    /// Connect and authenticate. With `opts.jump`, the bastion is connected first
    /// (with its own host-key check) and the target is reached through a
    /// `direct-tcpip` channel, exactly like OpenSSH `ProxyJump`.
    pub fn connect(
        opts: ConnectOptions,
        known: Arc<KnownHosts>,
        prompter: Option<Prompter>,
    ) -> BoxFuture<'static, Result<Arc<SshClient>, SshError>> {
        Box::pin(async move {
            let timeout = Duration::from_secs(opts.timeout_secs.max(1) as u64);
            let host = bare_host(&opts.host).to_string();
            let verdict = Arc::new(Mutex::new(None));
            let handler = Handler {
                host: host.clone(),
                port: opts.port,
                known: known.clone(),
                verdict: verdict.clone(),
            };
            let cfg = config(opts.keepalive_secs);

            let jump = match opts.jump.clone() {
                Some(j) => Some(SshClient::connect(*j, known.clone(), prompter.clone()).await?),
                None => None,
            };

            let connect_fut = async {
                if let Some(j) = &jump {
                    let ch = j
                        .handle
                        .channel_open_direct_tcpip(host.clone(), opts.port as u32, "127.0.0.1", 0)
                        .await
                        .map_err(|e| SshError::Connect {
                            host: host.clone(),
                            port: opts.port,
                            reason: format!("jump host could not open a tunnel: {e}"),
                        })?;
                    client::connect_stream(cfg, ch.into_stream(), handler)
                        .await
                        .map_err(SshError::from)
                } else {
                    let tcp = tokio::net::TcpStream::connect((host.as_str(), opts.port))
                        .await
                        .map_err(|e| SshError::Connect {
                            host: host.clone(),
                            port: opts.port,
                            reason: e.to_string(),
                        })?;
                    let _ = tcp.set_nodelay(true);
                    client::connect_stream(cfg, tcp, handler)
                        .await
                        .map_err(SshError::from)
                }
            };

            let result = tokio::time::timeout(timeout, connect_fut).await;
            let mut handle = match result {
                Err(_) => return Err(SshError::Timeout(timeout.as_secs())),
                Ok(Ok(h)) => h,
                Ok(Err(e)) => {
                    if let Some(v) = verdict.lock().ok().and_then(|mut v| v.take()) {
                        return Err(v);
                    }
                    return Err(e);
                }
            };

            tokio::time::timeout(
                timeout * 4,
                authenticate(&mut handle, &opts, prompter.as_ref()),
            )
            .await
            .map_err(|_| SshError::Timeout(timeout.as_secs() * 4))??;

            Ok(Arc::new(SshClient {
                handle,
                _jump: jump,
                host,
                port: opts.port,
                username: opts.username.clone(),
            }))
        })
    }

    pub fn is_closed(&self) -> bool {
        self.handle.is_closed()
    }

    /// Round-trip time of an SSH keepalive request.
    pub async fn ping(&self) -> Result<Duration, SshError> {
        let start = Instant::now();
        tokio::time::timeout(Duration::from_secs(10), self.handle.send_ping())
            .await
            .map_err(|_| SshError::Timeout(10))??;
        Ok(start.elapsed())
    }

    /// Open an interactive login shell with a PTY.
    pub async fn open_shell(
        &self,
        size: TermSize,
        env: &[(String, String)],
    ) -> Result<(ShellHandle, mpsc::Receiver<TermEvent>), SshError> {
        let ch = self.handle.channel_open_session().await?;
        for (k, v) in env {
            // Servers commonly refuse env vars (AcceptEnv); that's not fatal.
            let _ = ch.set_env(false, k.clone(), v.clone()).await;
        }
        ch.request_pty(
            true,
            "xterm-256color",
            size.cols as u32,
            size.rows as u32,
            0,
            0,
            &[],
        )
        .await?;
        ch.request_shell(true).await?;
        Ok(shell::spawn(ch))
    }

    /// Run a non-interactive command and collect its output (capped).
    pub async fn exec(
        &self,
        command: &str,
        timeout: Duration,
        max_bytes: usize,
    ) -> Result<ExecOutput, SshError> {
        let fut = async {
            let mut ch = self.handle.channel_open_session().await?;
            ch.exec(true, command).await?;
            let (mut out, mut err) = (Vec::new(), Vec::new());
            let mut code = None;
            let mut truncated = false;
            while let Some(msg) = ch.wait().await {
                match msg {
                    ChannelMsg::Data { data } => {
                        if out.len() + data.len() > max_bytes {
                            truncated = true;
                        } else {
                            out.extend_from_slice(&data)
                        }
                    }
                    ChannelMsg::ExtendedData { data, .. } => {
                        if err.len() + data.len() <= max_bytes {
                            err.extend_from_slice(&data)
                        }
                    }
                    ChannelMsg::ExitStatus { exit_status } => code = Some(exit_status),
                    ChannelMsg::Close => break,
                    _ => {}
                }
            }
            Ok::<_, SshError>(ExecOutput {
                stdout: String::from_utf8_lossy(&out).into_owned(),
                stderr: String::from_utf8_lossy(&err).into_owned(),
                exit_code: code,
                truncated,
            })
        };
        tokio::time::timeout(timeout, fut)
            .await
            .map_err(|_| SshError::Timeout(timeout.as_secs()))?
    }

    pub async fn sftp(&self) -> Result<SftpClient, SshError> {
        let ch = self.handle.channel_open_session().await?;
        ch.request_subsystem(true, "sftp").await?;
        SftpClient::new(ch.into_stream()).await
    }

    pub(crate) async fn direct_tcpip(
        &self,
        host: &str,
        port: u16,
        orig_host: &str,
        orig_port: u16,
    ) -> Result<russh::Channel<client::Msg>, SshError> {
        Ok(self
            .handle
            .channel_open_direct_tcpip(
                host.to_string(),
                port as u32,
                orig_host.to_string(),
                orig_port as u32,
            )
            .await?)
    }

    pub async fn disconnect(&self) {
        let _ = self
            .handle
            .disconnect(Disconnect::ByApplication, "bye", "en")
            .await;
    }
}

async fn authenticate(
    handle: &mut client::Handle<Handler>,
    opts: &ConnectOptions,
    prompter: Option<&Prompter>,
) -> Result<(), SshError> {
    let user = opts.username.clone();
    let (mut ok, mut remaining, mut partial) = match &opts.auth {
        AuthSecret::Password(pw) => {
            let r = handle
                .authenticate_password(user.clone(), pw.clone())
                .await?;
            split(r)
        }
        AuthSecret::PrivateKey { path, passphrase } => {
            let path = expand_tilde(path);
            let key =
                russh::keys::load_secret_key(&path, passphrase.as_deref()).map_err(
                    |e| match e {
                        russh::keys::Error::KeyIsEncrypted => SshError::KeyNeedsPassphrase,
                        other => SshError::Key(format!("{}: {other}", path.display())),
                    },
                )?;
            let hash = handle.best_supported_rsa_hash().await?.flatten();
            let r = handle
                .authenticate_publickey(
                    user.clone(),
                    PrivateKeyWithHashAlg::new(Arc::new(key), hash),
                )
                .await?;
            split(r)
        }
        AuthSecret::Agent => agent_auth(handle, &user).await?,
        AuthSecret::KeyboardInteractive { .. } => {
            (false, vec![MethodKind::KeyboardInteractive], false)
        }
    };

    // Fall through to keyboard-interactive when the server asks for it: either
    // as the chosen method, as "password via PAM", or as a second factor.
    if !ok && remaining.contains(&MethodKind::KeyboardInteractive) {
        let password = match &opts.auth {
            AuthSecret::Password(p) if !partial => Some(p.clone()),
            AuthSecret::KeyboardInteractive { password } => password.clone(),
            _ => None,
        };
        let r = keyboard_interactive(handle, &user, &opts.host, password, prompter).await?;
        ok = r.0;
        remaining = r.1;
        partial = r.2;
    }

    if ok {
        Ok(())
    } else if partial {
        Err(SshError::Auth(format!(
            "the server requires an additional factor ({}), which this login did not complete",
            names(&remaining)
        )))
    } else {
        Err(SshError::Auth(format!(
            "the server rejected these credentials (it accepts: {})",
            names(&remaining)
        )))
    }
}

fn names(m: &[MethodKind]) -> String {
    if m.is_empty() {
        return "nothing further".into();
    }
    m.iter()
        .map(<&'static str>::from)
        .collect::<Vec<_>>()
        .join(", ")
}

fn split(r: russh::client::AuthResult) -> (bool, Vec<MethodKind>, bool) {
    match r {
        russh::client::AuthResult::Success => (true, vec![], false),
        russh::client::AuthResult::Failure {
            remaining_methods,
            partial_success,
        } => (false, remaining_methods.to_vec(), partial_success),
    }
}

async fn keyboard_interactive(
    handle: &mut client::Handle<Handler>,
    user: &str,
    host: &str,
    password: Option<String>,
    prompter: Option<&Prompter>,
) -> Result<(bool, Vec<MethodKind>, bool), SshError> {
    let mut password = password;
    let mut resp = handle
        .authenticate_keyboard_interactive_start(user.to_string(), None)
        .await?;
    for _round in 0..8 {
        match resp {
            KeyboardInteractiveAuthResponse::Success => return Ok((true, vec![], false)),
            KeyboardInteractiveAuthResponse::Failure {
                remaining_methods,
                partial_success,
            } => return Ok((false, remaining_methods.to_vec(), partial_success)),
            KeyboardInteractiveAuthResponse::InfoRequest {
                name,
                instructions,
                prompts,
            } => {
                let answers = if prompts.is_empty() {
                    vec![]
                } else if prompts.len() == 1
                    && !prompts[0].echo
                    && prompts[0].prompt.to_ascii_lowercase().contains("password")
                    && password.is_some()
                {
                    vec![password.take().unwrap_or_default()]
                } else if let Some(p) = prompter {
                    let req = PromptRequest {
                        host: host.to_string(),
                        name,
                        instructions,
                        prompts: prompts.iter().map(|p| (p.prompt.clone(), p.echo)).collect(),
                    };
                    match p(req).await {
                        Some(a) if a.len() == prompts.len() => a,
                        Some(_) => return Err(SshError::Auth("wrong number of answers".into())),
                        None => return Err(SshError::Cancelled),
                    }
                } else {
                    return Err(SshError::Auth(
                        "the server asked an interactive question".into(),
                    ));
                };
                resp = handle
                    .authenticate_keyboard_interactive_respond(answers)
                    .await?;
            }
        }
    }
    Err(SshError::Auth(
        "too many keyboard-interactive rounds".into(),
    ))
}

async fn agent_auth(
    handle: &mut client::Handle<Handler>,
    user: &str,
) -> Result<(bool, Vec<MethodKind>, bool), SshError> {
    #[cfg(unix)]
    let mut agent = russh::keys::agent::client::AgentClient::connect_env()
        .await
        .map_err(|e| SshError::Agent(format!("no agent available (SSH_AUTH_SOCK): {e}")))?;
    #[cfg(windows)]
    let mut agent =
        russh::keys::agent::client::AgentClient::connect_named_pipe(r"\\.\pipe\openssh-ssh-agent")
            .await
            .map_err(|e| {
                SshError::Agent(format!("the Windows OpenSSH agent is not running: {e}"))
            })?;

    let ids = agent
        .request_identities()
        .await
        .map_err(|e| SshError::Agent(e.to_string()))?;
    if ids.is_empty() {
        return Err(SshError::Agent(
            "the agent has no keys loaded (ssh-add)".into(),
        ));
    }
    let mut last = (false, vec![], false);
    for id in ids {
        let key = match id {
            russh::keys::agent::AgentIdentity::PublicKey { key, .. } => key,
            _ => continue,
        };
        let hash = handle.best_supported_rsa_hash().await?.flatten();
        match handle
            .authenticate_publickey_with(user.to_string(), key, hash, &mut agent)
            .await
        {
            Ok(r) => {
                last = split(r);
                if last.0 || last.2 {
                    return Ok(last);
                }
            }
            Err(e) => tracing::debug!("agent key rejected: {e}"),
        }
    }
    Ok(last)
}

pub(crate) fn expand_tilde(p: &std::path::Path) -> PathBuf {
    let s = p.to_string_lossy();
    if let Some(rest) = s.strip_prefix("~/").or_else(|| s.strip_prefix("~\\")) {
        if let Some(home) = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")) {
            return PathBuf::from(home).join(rest);
        }
    }
    p.to_path_buf()
}
