use serde::{Deserialize, Serialize};

/// How a saved connection authenticates. Secrets are never part of this model;
/// they live in the OS keyring and are referenced by connection id.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum AuthMethod {
    #[default]
    Password,
    PrivateKey,
    Agent,
    KeyboardInteractive,
}

impl AuthMethod {
    pub fn as_str(&self) -> &'static str {
        match self {
            AuthMethod::Password => "password",
            AuthMethod::PrivateKey => "privateKey",
            AuthMethod::Agent => "agent",
            AuthMethod::KeyboardInteractive => "keyboardInteractive",
        }
    }
    pub fn parse(s: &str) -> Self {
        match s {
            "privateKey" => AuthMethod::PrivateKey,
            "agent" => AuthMethod::Agent,
            "keyboardInteractive" => AuthMethod::KeyboardInteractive,
            _ => AuthMethod::Password,
        }
    }
}

/// Environment label used for protection rules (e.g. confirm before broadcast to prod).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum EnvLabel {
    #[default]
    None,
    Production,
    Staging,
    Development,
    Research,
}

impl EnvLabel {
    pub fn as_str(&self) -> &'static str {
        match self {
            EnvLabel::None => "none",
            EnvLabel::Production => "production",
            EnvLabel::Staging => "staging",
            EnvLabel::Development => "development",
            EnvLabel::Research => "research",
        }
    }
    pub fn parse(s: &str) -> Self {
        match s {
            "production" => EnvLabel::Production,
            "staging" => EnvLabel::Staging,
            "development" => EnvLabel::Development,
            "research" => EnvLabel::Research,
            _ => EnvLabel::None,
        }
    }
}

/// A saved SSH connection profile.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionProfile {
    pub id: String,
    pub name: String,
    pub host: String,
    pub port: u16,
    pub username: String,
    pub auth: AuthMethod,
    pub key_path: Option<String>,
    /// Id of another saved profile used as a ProxyJump host.
    pub jump_id: Option<String>,
    pub folder: Option<String>,
    pub env: EnvLabel,
    pub tags: Vec<String>,
    pub favorite: bool,
    pub keepalive_secs: u32,
    /// Whether a password / passphrase is stored in the OS keyring.
    pub has_secret: bool,
    pub created_at: i64,
    pub last_used_at: Option<i64>,
}

impl ConnectionProfile {
    pub fn validate(&self) -> Result<(), String> {
        if self.name.trim().is_empty() {
            return Err("Name is required".into());
        }
        if !is_valid_host(&self.host) {
            return Err(format!(
                "'{}' is not a valid host name or IP address",
                self.host
            ));
        }
        if self.port == 0 {
            return Err("Port must be between 1 and 65535".into());
        }
        if self.username.trim().is_empty() {
            return Err("Username is required".into());
        }
        if self.username.chars().any(|c| c.is_whitespace() || c == '@') {
            return Err("Username must not contain spaces or '@'".into());
        }
        if self.auth == AuthMethod::PrivateKey
            && self
                .key_path
                .as_deref()
                .map(str::trim)
                .unwrap_or("")
                .is_empty()
        {
            return Err("Choose a private key file".into());
        }
        if self.jump_id.as_deref() == Some(self.id.as_str()) {
            return Err("A connection cannot be its own jump host".into());
        }
        Ok(())
    }
}

/// Accepts DNS names, IPv4 and IPv6 literals (optionally in brackets).
pub fn is_valid_host(host: &str) -> bool {
    let h = host.trim();
    if h.is_empty() || h.len() > 253 {
        return false;
    }
    let unbracketed = h
        .strip_prefix('[')
        .and_then(|s| s.strip_suffix(']'))
        .unwrap_or(h);
    if unbracketed.parse::<std::net::IpAddr>().is_ok() {
        return true;
    }
    h.split('.').all(|label| {
        !label.is_empty()
            && label.len() <= 63
            && !label.starts_with('-')
            && !label.ends_with('-')
            && label
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn profile() -> ConnectionProfile {
        ConnectionProfile {
            id: "a".into(),
            name: "web".into(),
            host: "10.0.0.5".into(),
            port: 22,
            username: "ubuntu".into(),
            auth: AuthMethod::Password,
            key_path: None,
            jump_id: None,
            folder: None,
            env: EnvLabel::None,
            tags: vec![],
            favorite: false,
            keepalive_secs: 30,
            has_secret: false,
            created_at: 0,
            last_used_at: None,
        }
    }

    #[test]
    fn hosts() {
        for ok in [
            "example.com",
            "10.1.2.3",
            "::1",
            "[fe80::1]",
            "my_host",
            "a-b.c",
        ] {
            assert!(is_valid_host(ok), "{ok}");
        }
        for bad in ["", "a..b", "-a.com", "a b", "x".repeat(300).as_str()] {
            assert!(!is_valid_host(bad), "{bad}");
        }
    }

    #[test]
    fn validation() {
        assert!(profile().validate().is_ok());
        let mut p = profile();
        p.auth = AuthMethod::PrivateKey;
        assert!(p.validate().is_err());
        p.key_path = Some("~/.ssh/id_ed25519".into());
        assert!(p.validate().is_ok());
        p.jump_id = Some("a".into());
        assert!(p.validate().is_err());
        let mut p = profile();
        p.username = "a b".into();
        assert!(p.validate().is_err());
    }

    #[test]
    fn enum_roundtrip() {
        for m in [
            AuthMethod::Password,
            AuthMethod::PrivateKey,
            AuthMethod::Agent,
            AuthMethod::KeyboardInteractive,
        ] {
            assert_eq!(AuthMethod::parse(m.as_str()), m);
        }
        for e in [
            EnvLabel::None,
            EnvLabel::Production,
            EnvLabel::Staging,
            EnvLabel::Development,
            EnvLabel::Research,
        ] {
            assert_eq!(EnvLabel::parse(e.as_str()), e);
        }
    }
}
