//! Host key verification against OpenSSH-format known_hosts files.
//!
//! Qubit records keys it learns in its *own* file and also honours the user's
//! `~/.ssh/known_hosts` read-only, so keys already trusted by OpenSSH are
//! accepted without prompting. A changed key always blocks the connection.

use crate::error::{HostKeyInfo, SshError};
use russh::keys::{HashAlg, PublicKey};
use serde::Serialize;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

#[derive(Debug)]
pub struct KnownHosts {
    app_file: PathBuf,
    user_file: Option<PathBuf>,
    write_lock: Mutex<()>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KnownHostEntry {
    pub hosts: String,
    pub algorithm: String,
    pub fingerprint: String,
}

pub(crate) fn host_pattern(host: &str, port: u16) -> String {
    let host = host.trim_start_matches('[').trim_end_matches(']');
    if port == 22 {
        host.to_string()
    } else {
        format!("[{host}]:{port}")
    }
}

pub(crate) fn describe(host: &str, port: u16, key: &PublicKey) -> HostKeyInfo {
    HostKeyInfo {
        host: host.to_string(),
        port,
        algorithm: key.algorithm().to_string(),
        fingerprint: key.fingerprint(HashAlg::Sha256).to_string(),
        public_key: key.to_openssh().unwrap_or_default(),
    }
}

impl KnownHosts {
    pub fn new(app_file: impl Into<PathBuf>, user_file: Option<PathBuf>) -> Self {
        Self {
            app_file: app_file.into(),
            user_file,
            write_lock: Mutex::new(()),
        }
    }

    /// `~/.ssh/known_hosts` if a home directory exists.
    pub fn default_user_file() -> Option<PathBuf> {
        std::env::var_os("HOME")
            .or_else(|| std::env::var_os("USERPROFILE"))
            .map(|h| PathBuf::from(h).join(".ssh").join("known_hosts"))
    }

    pub fn app_file(&self) -> &Path {
        &self.app_file
    }

    /// `Ok(true)` trusted, `Ok(false)` unknown, `Err(HostKeyChanged)` mismatch.
    pub fn check(&self, host: &str, port: u16, key: &PublicKey) -> Result<bool, SshError> {
        let host = host.trim_start_matches('[').trim_end_matches(']');
        let files = std::iter::once(&self.app_file).chain(self.user_file.iter());
        for file in files {
            match russh::keys::check_known_hosts_path(host, port, key, file) {
                Ok(true) => return Ok(true),
                Ok(false) => {}
                Err(russh::keys::Error::KeyChanged { line }) => {
                    return Err(SshError::HostKeyChanged {
                        info: Box::new(describe(host, port, key)),
                        file: file.display().to_string(),
                        line,
                    })
                }
                // An unreadable/garbled user file must not make every host "unknown"
                // silently trusted; treat as no information and keep checking.
                Err(e) => tracing::warn!("known_hosts {}: {e}", file.display()),
            }
        }
        Ok(false)
    }

    /// Record `public_key` (OpenSSH format) as trusted for host:port.
    pub fn trust(&self, host: &str, port: u16, public_key: &str) -> Result<(), SshError> {
        let key = PublicKey::from_openssh(public_key.trim())
            .map_err(|e| SshError::Key(format!("invalid host key: {e}")))?;
        let _g = self
            .write_lock
            .lock()
            .map_err(|_| SshError::Io("lock poisoned".into()))?;
        if let Some(dir) = self.app_file.parent() {
            std::fs::create_dir_all(dir)?;
        }
        let mut f = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(&self.app_file)?;
        let line = format!(
            "{} {} {}\n",
            host_pattern(host, port),
            key.algorithm(),
            key.to_openssh()
                .map_err(|e| SshError::Key(e.to_string()))?
                .split_whitespace()
                .nth(1)
                .unwrap_or_default()
        );
        f.write_all(line.as_bytes())?;
        Ok(())
    }

    /// Remove every entry for host:port from Qubit's own file. Returns the
    /// number of removed lines. The user's OpenSSH file is never modified.
    pub fn forget(&self, host: &str, port: u16) -> Result<usize, SshError> {
        let _g = self
            .write_lock
            .lock()
            .map_err(|_| SshError::Io("lock poisoned".into()))?;
        let Ok(text) = std::fs::read_to_string(&self.app_file) else {
            return Ok(0);
        };
        let pat = host_pattern(host, port);
        let mut removed = 0;
        let kept: Vec<&str> = text
            .lines()
            .filter(|l| {
                let hit = l
                    .split_whitespace()
                    .next()
                    .map(|h| h.split(',').any(|x| x == pat))
                    .unwrap_or(false);
                if hit {
                    removed += 1;
                }
                !hit
            })
            .collect();
        let mut out = kept.join("\n");
        if !out.is_empty() {
            out.push('\n');
        }
        std::fs::write(&self.app_file, out)?;
        Ok(removed)
    }

    pub fn list(&self) -> Vec<KnownHostEntry> {
        let text = std::fs::read_to_string(&self.app_file).unwrap_or_default();
        text.lines()
            .filter(|l| !l.trim().is_empty() && !l.starts_with('#'))
            .filter_map(|l| {
                let mut it = l.split_whitespace();
                let hosts = it.next()?;
                let alg = it.next()?;
                let b64 = it.next()?;
                let key = PublicKey::from_openssh(&format!("{alg} {b64}")).ok()?;
                Some(KnownHostEntry {
                    hosts: hosts.to_string(),
                    algorithm: alg.to_string(),
                    fingerprint: key.fingerprint(HashAlg::Sha256).to_string(),
                })
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const K1: &str =
        "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIFeyHkCETo+8JG413AnhgS6w7fMAxNADPVisTxLPKHZF";
    const K2: &str =
        "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIH8KOAaMik/QyI0PuioAS+frSBiqDdoenbwGRSuKNGmV";

    #[test]
    fn trust_check_change_forget() {
        let dir = tempfile::tempdir().unwrap();
        let kh = KnownHosts::new(dir.path().join("kh"), None);
        let k1 = PublicKey::from_openssh(K1).unwrap();
        let k2 = PublicKey::from_openssh(K2).unwrap();

        assert!(!kh.check("srv.example", 2222, &k1).unwrap());
        kh.trust("srv.example", 2222, K1).unwrap();
        assert!(kh.check("srv.example", 2222, &k1).unwrap());
        // other port is a different host identity
        assert!(!kh.check("srv.example", 22, &k1).unwrap());

        match kh.check("srv.example", 2222, &k2) {
            Err(SshError::HostKeyChanged { line, .. }) => assert_eq!(line, 1),
            other => panic!("expected change, got {other:?}"),
        }
        assert_eq!(kh.list().len(), 1);
        assert_eq!(kh.forget("srv.example", 2222).unwrap(), 1);
        assert!(!kh.check("srv.example", 2222, &k2).unwrap());
    }

    #[test]
    fn user_file_is_honoured_read_only() {
        let dir = tempfile::tempdir().unwrap();
        let user = dir.path().join("user_kh");
        std::fs::write(&user, format!("10.0.0.1 {K1}\n")).unwrap();
        let kh = KnownHosts::new(dir.path().join("app"), Some(user.clone()));
        let k1 = PublicKey::from_openssh(K1).unwrap();
        assert!(kh.check("10.0.0.1", 22, &k1).unwrap());
        assert_eq!(kh.forget("10.0.0.1", 22).unwrap(), 0);
        assert!(std::fs::read_to_string(user).unwrap().contains("10.0.0.1"));
    }

    #[test]
    fn fingerprint_format() {
        let k1 = PublicKey::from_openssh(K1).unwrap();
        let info = describe("h", 22, &k1);
        assert!(info.fingerprint.starts_with("SHA256:"));
        assert_eq!(info.algorithm, "ssh-ed25519");
    }
}
