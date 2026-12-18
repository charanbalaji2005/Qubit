//! Open sockets: listening ports and active connections, with the owning
//! process, read through the operating system's socket tables.

use netstat2::{get_sockets_info, AddressFamilyFlags, ProtocolFlags, ProtocolSocketInfo};
use serde::Serialize;
use std::collections::HashMap;
use sysinfo::{Pid, ProcessesToUpdate, System};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SocketEntry {
    pub protocol: &'static str,
    pub local_addr: String,
    pub local_port: u16,
    pub remote_addr: Option<String>,
    pub remote_port: Option<u16>,
    /// TCP state (Listen, Established, ...); empty for UDP.
    pub state: String,
    pub pid: Option<u32>,
    pub process: Option<String>,
}

pub fn list_sockets() -> Result<Vec<SocketEntry>, String> {
    let info = get_sockets_info(
        AddressFamilyFlags::IPV4 | AddressFamilyFlags::IPV6,
        ProtocolFlags::TCP | ProtocolFlags::UDP,
    )
    .map_err(|e| format!("cannot read the socket table: {e}"))?;
    let mut sys = System::new();
    sys.refresh_processes(ProcessesToUpdate::All, true);
    let mut names: HashMap<u32, Option<String>> = HashMap::new();
    let mut name = |pid: u32| -> Option<String> {
        names
            .entry(pid)
            .or_insert_with(|| {
                sys.process(Pid::from_u32(pid))
                    .map(|p| p.name().to_string_lossy().into_owned())
            })
            .clone()
    };
    let mut out = Vec::with_capacity(info.len());
    for s in info {
        let pid = s.associated_pids.first().copied();
        let process = pid.and_then(&mut name);
        out.push(match s.protocol_socket_info {
            ProtocolSocketInfo::Tcp(t) => SocketEntry {
                protocol: "TCP",
                local_addr: t.local_addr.to_string(),
                local_port: t.local_port,
                remote_addr: Some(t.remote_addr.to_string()),
                remote_port: Some(t.remote_port),
                state: format!("{:?}", t.state),
                pid,
                process,
            },
            ProtocolSocketInfo::Udp(u) => SocketEntry {
                protocol: "UDP",
                local_addr: u.local_addr.to_string(),
                local_port: u.local_port,
                remote_addr: None,
                remote_port: None,
                state: String::new(),
                pid,
                process,
            },
        });
    }
    out.sort_by(|a, b| {
        (a.state != "Listen", a.protocol, a.local_port).cmp(&(
            b.state != "Listen",
            b.protocol,
            b.local_port,
        ))
    });
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sees_our_own_listener() {
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        let all = list_sockets().unwrap();
        let me = all
            .iter()
            .find(|s| s.protocol == "TCP" && s.local_port == port)
            .expect("our listener is listed");
        assert_eq!(me.state, "Listen");
        assert_eq!(me.pid, Some(std::process::id()));
    }
}
