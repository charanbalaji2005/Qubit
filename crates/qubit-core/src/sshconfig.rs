//! Minimal OpenSSH client config (`~/.ssh/config`) importer.
//!
//! Supports `Host`, `HostName`, `User`, `Port`, `IdentityFile` and `ProxyJump`.
//! Wildcard host patterns are skipped because they are defaults, not hosts.

#[derive(Debug, Clone, PartialEq, Eq, Default, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SshConfigHost {
    pub alias: String,
    pub host_name: Option<String>,
    pub user: Option<String>,
    pub port: Option<u16>,
    pub identity_file: Option<String>,
    pub proxy_jump: Option<String>,
}

impl SshConfigHost {
    pub fn effective_host(&self) -> &str {
        self.host_name.as_deref().unwrap_or(&self.alias)
    }
}

fn split_kv(line: &str) -> Option<(String, String)> {
    let line = line.trim();
    if line.is_empty() || line.starts_with('#') {
        return None;
    }
    let idx = line.find(|c: char| c.is_whitespace() || c == '=')?;
    let key = line[..idx].to_ascii_lowercase();
    let rest = line[idx..].trim_start_matches(|c: char| c.is_whitespace() || c == '=');
    let val = rest.trim().trim_matches('"').to_string();
    Some((key, val))
}

pub fn parse(text: &str) -> Vec<SshConfigHost> {
    let mut out: Vec<SshConfigHost> = Vec::new();
    // indices into `out` of the hosts the current block applies to
    let mut current: Vec<usize> = Vec::new();
    for raw in text.lines() {
        let Some((key, val)) = split_kv(raw) else {
            continue;
        };
        match key.as_str() {
            "host" => {
                current.clear();
                for alias in val.split_whitespace() {
                    if alias.contains('*') || alias.contains('?') || alias.starts_with('!') {
                        continue;
                    }
                    out.push(SshConfigHost {
                        alias: alias.to_string(),
                        ..Default::default()
                    });
                    current.push(out.len() - 1);
                }
            }
            "match" => current.clear(),
            _ => {
                for &i in &current {
                    let h = &mut out[i];
                    // OpenSSH semantics: first obtained value wins.
                    match key.as_str() {
                        "hostname" if h.host_name.is_none() => h.host_name = Some(val.clone()),
                        "user" if h.user.is_none() => h.user = Some(val.clone()),
                        "port" if h.port.is_none() => h.port = val.parse().ok(),
                        "identityfile" if h.identity_file.is_none() => {
                            h.identity_file = Some(val.clone())
                        }
                        "proxyjump" if h.proxy_jump.is_none() && val != "none" => {
                            h.proxy_jump = Some(val.clone())
                        }
                        _ => {}
                    }
                }
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_blocks() {
        let cfg = r#"
# global
Host *
  User nobody
  ServerAliveInterval 30

Host web prod-web
  HostName 203.0.113.10
  User ubuntu
  Port 2222
  IdentityFile ~/.ssh/id_ed25519
  IdentityFile ~/.ssh/ignored

Host db
  hostname=10.0.0.4
  ProxyJump web
Match host foo
  User x
"#;
        let hosts = parse(cfg);
        assert_eq!(hosts.len(), 3);
        assert_eq!(hosts[0].alias, "web");
        assert_eq!(hosts[1].alias, "prod-web");
        assert_eq!(hosts[1].host_name.as_deref(), Some("203.0.113.10"));
        assert_eq!(hosts[0].port, Some(2222));
        assert_eq!(hosts[0].identity_file.as_deref(), Some("~/.ssh/id_ed25519"));
        assert_eq!(hosts[2].host_name.as_deref(), Some("10.0.0.4"));
        assert_eq!(hosts[2].proxy_jump.as_deref(), Some("web"));
        assert_eq!(hosts[2].user, None);
        assert_eq!(hosts[2].effective_host(), "10.0.0.4");
    }
}
