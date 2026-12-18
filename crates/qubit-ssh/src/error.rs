use serde::Serialize;

/// Details of a server host key, shown to the user before trusting it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HostKeyInfo {
    pub host: String,
    pub port: u16,
    pub algorithm: String,
    /// `SHA256:...` fingerprint, as printed by OpenSSH.
    pub fingerprint: String,
    /// The full public key in OpenSSH format (`ssh-ed25519 AAAA...`).
    pub public_key: String,
}

#[derive(Debug, Clone, thiserror::Error)]
pub enum SshError {
    #[error("Could not reach {host}:{port}: {reason}")]
    Connect {
        host: String,
        port: u16,
        reason: String,
    },
    #[error("Timed out after {0} s")]
    Timeout(u64),
    #[error("The host key for {} is not trusted yet ({})", .0.host, .0.fingerprint)]
    HostKeyUnknown(Box<HostKeyInfo>),
    #[error(
        "Host key for {} has CHANGED (now {}). This can mean someone is intercepting the connection. Recorded in {} line {}.",
        .info.host, .info.fingerprint, .file, .line
    )]
    HostKeyChanged {
        info: Box<HostKeyInfo>,
        file: String,
        line: usize,
    },
    #[error("Authentication failed: {0}")]
    Auth(String),
    #[error("The private key is encrypted; a passphrase is required")]
    KeyNeedsPassphrase,
    #[error("Could not load private key: {0}")]
    Key(String),
    #[error("SSH agent: {0}")]
    Agent(String),
    #[error("SSH error: {0}")]
    Protocol(String),
    #[error("SFTP error: {0}")]
    Sftp(String),
    #[error("{0}")]
    Io(String),
    #[error("Cancelled")]
    Cancelled,
    #[error("The connection is closed")]
    Closed,
}

impl SshError {
    /// Stable machine-readable code for the UI.
    pub fn code(&self) -> &'static str {
        match self {
            SshError::Connect { .. } => "connect",
            SshError::Timeout(_) => "timeout",
            SshError::HostKeyUnknown(_) => "hostKeyUnknown",
            SshError::HostKeyChanged { .. } => "hostKeyChanged",
            SshError::Auth(_) => "auth",
            SshError::KeyNeedsPassphrase => "keyNeedsPassphrase",
            SshError::Key(_) => "key",
            SshError::Agent(_) => "agent",
            SshError::Protocol(_) => "protocol",
            SshError::Sftp(_) => "sftp",
            SshError::Io(_) => "io",
            SshError::Cancelled => "cancelled",
            SshError::Closed => "closed",
        }
    }

    pub fn host_key(&self) -> Option<&HostKeyInfo> {
        match self {
            SshError::HostKeyUnknown(i) => Some(i),
            SshError::HostKeyChanged { info, .. } => Some(info),
            _ => None,
        }
    }
}

impl From<russh::Error> for SshError {
    fn from(e: russh::Error) -> Self {
        SshError::Protocol(e.to_string())
    }
}

impl From<russh_sftp::client::error::Error> for SshError {
    fn from(e: russh_sftp::client::error::Error) -> Self {
        SshError::Sftp(e.to_string())
    }
}

impl From<std::io::Error> for SshError {
    fn from(e: std::io::Error) -> Self {
        SshError::Io(e.to_string())
    }
}
