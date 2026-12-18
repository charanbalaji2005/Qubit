//! Generates copyable OpenSSH command lines for saved profiles.
//!
//! Passwords and passphrases are never part of the generated command.

use crate::model::{AuthMethod, ConnectionProfile};

/// Quote a word for POSIX shells only when it contains special characters.
pub fn shell_quote(s: &str) -> String {
    if !s.is_empty()
        && s.chars()
            .all(|c| c.is_ascii_alphanumeric() || "-_./:@,+=%~[]".contains(c))
    {
        return s.to_string();
    }
    format!("'{}'", s.replace('\'', r"'\''"))
}

fn host_for_jump(p: &ConnectionProfile) -> String {
    let host = if p.host.contains(':') && !p.host.starts_with('[') {
        format!("[{}]", p.host)
    } else {
        p.host.clone()
    };
    if p.port == 22 {
        format!("{}@{}", p.username, host)
    } else {
        format!("{}@{}:{}", p.username, host, p.port)
    }
}

/// Build `ssh ...` for a profile. `jump` is the resolved jump profile, if any.
pub fn ssh_command(p: &ConnectionProfile, jump: Option<&ConnectionProfile>) -> String {
    let mut parts: Vec<String> = vec!["ssh".into()];
    if p.port != 22 {
        parts.push("-p".into());
        parts.push(p.port.to_string());
    }
    if p.auth == AuthMethod::PrivateKey {
        if let Some(k) = p.key_path.as_deref().filter(|k| !k.trim().is_empty()) {
            parts.push("-i".into());
            parts.push(shell_quote(k));
        }
    }
    if let Some(j) = jump {
        parts.push("-J".into());
        parts.push(shell_quote(&host_for_jump(j)));
    }
    if p.keepalive_secs > 0 {
        parts.push("-o".into());
        parts.push(format!("ServerAliveInterval={}", p.keepalive_secs));
    }
    let host = p.host.trim_start_matches('[').trim_end_matches(']');
    parts.push(shell_quote(&format!("{}@{}", p.username, host)));
    parts.join(" ")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::EnvLabel;

    fn p(host: &str, port: u16) -> ConnectionProfile {
        ConnectionProfile {
            id: "1".into(),
            name: "n".into(),
            host: host.into(),
            port,
            username: "root".into(),
            auth: AuthMethod::Password,
            key_path: None,
            jump_id: None,
            folder: None,
            env: EnvLabel::None,
            tags: vec![],
            favorite: false,
            keepalive_secs: 0,
            has_secret: true,
            created_at: 0,
            last_used_at: None,
        }
    }

    #[test]
    fn basic() {
        assert_eq!(ssh_command(&p("1.2.3.4", 22), None), "ssh root@1.2.3.4");
        assert_eq!(ssh_command(&p("h", 2222), None), "ssh -p 2222 root@h");
    }

    #[test]
    fn key_jump_keepalive() {
        let mut t = p("10.0.0.9", 22);
        t.auth = AuthMethod::PrivateKey;
        t.key_path = Some("/home/me/My Keys/id".into());
        t.keepalive_secs = 30;
        let j = p("bastion.example.com", 2200);
        assert_eq!(
            ssh_command(&t, Some(&j)),
            "ssh -i '/home/me/My Keys/id' -J root@bastion.example.com:2200 -o ServerAliveInterval=30 root@10.0.0.9"
        );
    }

    #[test]
    fn ipv6_jump() {
        let t = p("10.0.0.9", 22);
        let j = p("fe80::1", 22);
        assert_eq!(
            ssh_command(&t, Some(&j)),
            "ssh -J root@[fe80::1] root@10.0.0.9"
        );
    }

    #[test]
    fn never_contains_password_flag() {
        let cmd = ssh_command(&p("h", 22), None);
        assert!(!cmd.contains("sshpass") && !cmd.contains("-pw"));
    }

    #[test]
    fn quoting() {
        assert_eq!(shell_quote("it's"), r"'it'\''s'");
        assert_eq!(shell_quote(""), "''");
        assert_eq!(shell_quote("a;rm -rf /"), "'a;rm -rf /'");
    }
}
