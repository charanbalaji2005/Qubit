//! Additional interactive clients run under the same PTY as local shells.
use serde::Deserialize;

#[derive(Deserialize)]
pub struct Client {
    pub protocol: String,
    pub host: String,
    pub user: String,
    pub port: u32,
}

impl Client {
    pub fn validate(&self) -> Result<(), String> {
        self.command().map(|_| ())
    }
    fn command(&self) -> Result<(&'static str, Vec<String>), String> {
        let Self {
            protocol,
            host,
            user,
            port,
        } = self;
        let n = port.to_string();
        if protocol == "serial" {
            if !(50..=4_000_000).contains(port) {
                return Err("Invalid baud rate".into());
            }
            if cfg!(windows) {
                let device = host.to_ascii_uppercase();
                if !device
                    .strip_prefix("COM")
                    .is_some_and(|s| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit()))
                {
                    return Err("Use a device such as COM3".into());
                }
                return Ok((
                    "plink",
                    vec![
                        "-serial".into(),
                        device,
                        "-sercfg".into(),
                        format!("{n},8,n,1,N"),
                    ],
                ));
            }
            if !["/dev/tty", "/dev/cu."].iter().any(|p| host.starts_with(p))
                || !host[5..]
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || "._-".contains(c))
            {
                return Err("Enter a serial device under /dev".into());
            }
            return Ok(("picocom", vec!["-b".into(), n, host.clone()]));
        }
        if host.is_empty()
            || host.len() > 253
            || host.starts_with('-')
            || !host
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || ".-_".contains(c))
                && host.parse::<std::net::Ipv6Addr>().is_err()
            || user.starts_with('-')
            || !user
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || ".-_".contains(c))
            || !(1..=65535).contains(port)
        {
            return Err("Check host name, username and port".into());
        }
        let target = if host.contains(':') && protocol == "sftp" {
            format!("[{host}]")
        } else {
            host.clone()
        };
        let login = if user.is_empty() {
            target
        } else {
            format!("{user}@{target}")
        };
        Ok(match protocol.as_str() {
            "raw" => ("raw", vec![]),
            "telnet" => ("telnet", vec![host.clone(), n]),
            "ftp" if cfg!(windows) => ("ftp", vec![host.clone()]),
            "ftp" => ("ftp", vec![host.clone(), n]),
            "sftp" => ("sftp", vec!["-P".into(), n, login]),
            "mosh" => ("mosh", vec![format!("--ssh=ssh -p {n}"), login]),
            "rlogin" => (
                "rlogin",
                if user.is_empty() {
                    vec![host.clone()]
                } else {
                    vec!["-l".into(), user.clone(), host.clone()]
                },
            ),
            // Trusted forwarding (-Y): untrusted -X needs a local `xauth`
            // program to mint a cookie, which Windows does not have, so -X
            // silently leaves DISPLAY unset on the server.
            "x11" => ("ssh", vec!["-Y".into(), "-p".into(), n, login]),
            _ => return Err("Unsupported session type".into()),
        })
    }
    pub fn resolve(&self) -> Result<(String, Vec<String>), String> {
        let (name, args) = self.command()?;
        let exe = format!("{name}{}", std::env::consts::EXE_SUFFIX);
        let path=which::which(&exe).map_err(|_|format!("{exe} is missing. Install it locally and restart Qubit, or choose another session type."))?;
        Ok((path.to_string_lossy().into_owned(), args))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn validates_client_arguments() {
        let mut c = Client {
            protocol: "sftp".into(),
            host: "::1".into(),
            user: "dev".into(),
            port: 2222,
        };
        assert_eq!(c.command().unwrap().1, ["-P", "2222", "dev@[::1]"]);
        for bad in ["-oProxyCommand=x", "host;cmd", "host/path", "user@host", ""] {
            c.host = bad.into();
            assert!(c.command().is_err());
        }
        c.host = "localhost".into();
        c.protocol = "cmd".into();
        assert!(c.command().is_err());
    }
}
