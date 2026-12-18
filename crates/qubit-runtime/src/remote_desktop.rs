//! Launch RDP/VNC sessions in the system's native client.
//!
//! Qubit milestone 1 does not embed an RDP/VNC renderer; instead it hands the
//! connection to a client that is already installed (mstsc, Screen Sharing,
//! FreeRDP, Remmina, TigerVNC…) and reports clearly when none is available.

use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Protocol {
    Rdp,
    Vnc,
}

impl Protocol {
    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "rdp" => Some(Protocol::Rdp),
            "vnc" => Some(Protocol::Vnc),
            _ => None,
        }
    }
    pub fn default_port(self) -> u16 {
        match self {
            Protocol::Rdp => 3389,
            Protocol::Vnc => 5900,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LaunchCommand {
    pub client: String,
    pub program: String,
    pub args: Vec<String>,
}

fn host_port(host: &str, port: u16) -> String {
    let h = host.trim().trim_start_matches('[').trim_end_matches(']');
    if h.contains(':') {
        format!("[{h}]:{port}")
    } else {
        format!("{h}:{port}")
    }
}

/// Pick a client for this OS. `has` reports whether a program is on PATH
/// (injected so the selection logic is unit-testable).
pub fn plan(
    os: &str,
    proto: Protocol,
    host: &str,
    port: u16,
    user: Option<&str>,
    has: &dyn Fn(&str) -> bool,
) -> Result<LaunchCommand, String> {
    let hp = host_port(host, port);
    let user = user.map(str::trim).filter(|u| !u.is_empty());
    let cmd = |client: &str, program: &str, args: Vec<String>| LaunchCommand {
        client: client.into(),
        program: program.into(),
        args,
    };
    match (os, proto) {
        ("windows", Protocol::Rdp) => Ok(cmd(
            "Remote Desktop Connection",
            "mstsc.exe",
            vec![format!("/v:{hp}")],
        )),
        ("windows", Protocol::Vnc) => ["vncviewer.exe", "tvnviewer.exe"]
            .iter()
            .find(|p| has(p))
            .map(|p| cmd("VNC Viewer", p, vec![hp.clone()]))
            .ok_or_else(|| {
                "No VNC viewer found. Install TigerVNC, TightVNC or RealVNC Viewer.".into()
            }),
        ("macos", Protocol::Vnc) => Ok(cmd(
            "Screen Sharing",
            "open",
            vec![format!(
                "vnc://{}{}",
                user.map(|u| format!("{u}@")).unwrap_or_default(),
                hp
            )],
        )),
        ("macos", Protocol::Rdp) => {
            let mut url = format!("rdp://full%20address=s:{hp}");
            if let Some(u) = user {
                url.push_str(&format!("&username=s:{u}"));
            }
            Ok(cmd(
                "Windows App / Microsoft Remote Desktop",
                "open",
                vec![url],
            ))
        }
        (_, Protocol::Rdp) => {
            for p in ["xfreerdp3", "xfreerdp", "wlfreerdp"] {
                if has(p) {
                    let mut args = vec![
                        format!("/v:{hp}"),
                        "/dynamic-resolution".into(),
                        "+clipboard".into(),
                    ];
                    if let Some(u) = user {
                        args.push(format!("/u:{u}"));
                    }
                    return Ok(cmd("FreeRDP", p, args));
                }
            }
            if has("remmina") {
                return Ok(cmd(
                    "Remmina",
                    "remmina",
                    vec![
                        "-c".into(),
                        format!(
                            "rdp://{}{}",
                            user.map(|u| format!("{u}@")).unwrap_or_default(),
                            hp
                        ),
                    ],
                ));
            }
            Err("No RDP client found. Install FreeRDP (xfreerdp) or Remmina.".into())
        }
        (_, Protocol::Vnc) => {
            for p in ["vncviewer", "gvncviewer", "xtigervncviewer"] {
                if has(p) {
                    return Ok(cmd("VNC Viewer", p, vec![hp.clone()]));
                }
            }
            if has("remmina") {
                return Ok(cmd(
                    "Remmina",
                    "remmina",
                    vec!["-c".into(), format!("vnc://{hp}")],
                ));
            }
            Err("No VNC viewer found. Install TigerVNC (vncviewer) or Remmina.".into())
        }
    }
}

/// Start the client detached from Qubit.
pub fn launch(
    proto: Protocol,
    host: &str,
    port: u16,
    user: Option<&str>,
) -> Result<LaunchCommand, String> {
    let os = std::env::consts::OS;
    let c = plan(os, proto, host, port, user, &|p| which::which(p).is_ok())?;
    let mut command = std::process::Command::new(&c.program);
    command
        .args(&c.args)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null());
    command
        .spawn()
        .map_err(|e| format!("could not start {}: {e}", c.client))?;
    Ok(c)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn picks_native_clients() {
        let none = |_: &str| false;
        assert_eq!(
            plan("windows", Protocol::Rdp, "10.0.0.5", 3389, None, &none)
                .unwrap()
                .args,
            vec!["/v:10.0.0.5:3389"]
        );
        assert_eq!(
            plan("macos", Protocol::Vnc, "mac.local", 5900, Some("me"), &none)
                .unwrap()
                .args,
            vec!["vnc://me@mac.local:5900"]
        );
        assert!(plan("linux", Protocol::Rdp, "h", 3389, None, &none).is_err());
        let free = |p: &str| p == "xfreerdp";
        let c = plan(
            "linux",
            Protocol::Rdp,
            "fe80::1",
            3390,
            Some("admin"),
            &free,
        )
        .unwrap();
        assert_eq!(c.program, "xfreerdp");
        assert!(c.args.contains(&"/v:[fe80::1]:3390".to_string()));
        assert!(c.args.contains(&"/u:admin".to_string()));
        let rem = |p: &str| p == "remmina";
        assert_eq!(
            plan("linux", Protocol::Vnc, "h", 5901, None, &rem)
                .unwrap()
                .args,
            vec!["-c", "vnc://h:5901"]
        );
    }
}
