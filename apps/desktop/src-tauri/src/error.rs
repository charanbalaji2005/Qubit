use qubit_ssh::{HostKeyInfo, SshError};
use qubit_store::StoreError;
use serde::Serialize;

/// Error shape returned to the frontend for every command.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApiError {
    pub code: String,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub host_key: Option<Box<HostKeyInfo>>,
}

pub type ApiResult<T> = Result<T, ApiError>;

impl ApiError {
    pub fn new(code: &str, message: impl Into<String>) -> Self {
        Self {
            code: code.into(),
            message: message.into(),
            host_key: None,
        }
    }
    pub fn invalid(message: impl Into<String>) -> Self {
        Self::new("invalid", message)
    }
    pub fn not_found(what: &str) -> Self {
        Self::new("notFound", format!("{what} not found"))
    }
}

impl From<SshError> for ApiError {
    fn from(e: SshError) -> Self {
        Self {
            code: e.code().into(),
            message: e.to_string(),
            host_key: e.host_key().cloned().map(Box::new),
        }
    }
}

impl From<StoreError> for ApiError {
    fn from(e: StoreError) -> Self {
        let code = match &e {
            StoreError::Invalid(_) => "invalid",
            StoreError::NotFound => "notFound",
            StoreError::Keyring(_) => "keyring",
            _ => "storage",
        };
        Self::new(code, e.to_string())
    }
}

impl From<qubit_pty::PtyError> for ApiError {
    fn from(e: qubit_pty::PtyError) -> Self {
        Self::new("pty", e.to_string())
    }
}

impl From<String> for ApiError {
    fn from(s: String) -> Self {
        Self::new("error", s)
    }
}
