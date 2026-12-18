use crate::{Result, StoreError};

/// Which secret belongs to a connection.
#[derive(Debug, Clone, Copy)]
pub enum SecretKind {
    Password,
    Passphrase,
}

impl SecretKind {
    fn suffix(self) -> &'static str {
        match self {
            SecretKind::Password => "password",
            SecretKind::Passphrase => "passphrase",
        }
    }
}

/// Thin wrapper over the OS credential vault.
#[derive(Debug, Clone)]
pub struct Secrets {
    service: String,
}

impl Secrets {
    pub fn new(service: impl Into<String>) -> Self {
        Self {
            service: service.into(),
        }
    }

    fn entry(&self, conn_id: &str, kind: SecretKind) -> Result<keyring::Entry> {
        keyring::Entry::new(&self.service, &format!("{conn_id}:{}", kind.suffix()))
            .map_err(|e| StoreError::Keyring(e.to_string()))
    }

    /// Whether the platform credential store can be used at all.
    pub fn available(&self) -> std::result::Result<(), String> {
        keyring::Entry::store_status()
            .as_ref()
            .map(|_| ())
            .map_err(|e| e.to_string())
    }

    pub fn set(&self, conn_id: &str, kind: SecretKind, value: &str) -> Result<()> {
        self.entry(conn_id, kind)?
            .set_password(value)
            .map_err(|e| StoreError::Keyring(e.to_string()))
    }

    pub fn get(&self, conn_id: &str, kind: SecretKind) -> Result<Option<String>> {
        match self.entry(conn_id, kind)?.get_password() {
            Ok(v) => Ok(Some(v)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(StoreError::Keyring(e.to_string())),
        }
    }

    pub fn delete(&self, conn_id: &str, kind: SecretKind) -> Result<()> {
        match self.entry(conn_id, kind)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(StoreError::Keyring(e.to_string())),
        }
    }

    pub fn delete_all(&self, conn_id: &str) {
        let _ = self.delete(conn_id, SecretKind::Password);
        let _ = self.delete(conn_id, SecretKind::Passphrase);
    }
}
