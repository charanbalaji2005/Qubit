//! Network diagnostics that need no elevated privileges.
//!
//! ICMP ping requires raw sockets (admin/root) on most systems, so Qubit's
//! ping measures TCP handshake time to a port instead and says so in the UI.

mod cert;
mod dns;
mod http;
mod rdap;
mod sockets;
mod subnet;
mod trace;
mod wol;

pub use cert::{parse_cert, CertInfo};
pub use dns::{dns_lookup, reverse_lookup, DnsAnswer};
pub use http::{
    get_json, http_probe, parse_target, tls_inspect, HttpHop, HttpProbe, Timings, TlsInfo,
    TlsReport,
};
pub use rdap::{rdap_lookup, RdapEntity, RdapResult};
pub use sockets::{list_sockets, SocketEntry};
pub use subnet::{subnet_info, SubnetInfo};
pub use trace::{commands as traceroute_commands, parse_hop, valid_host, Hop};
pub use wol::{magic_packet, parse_mac, wake};

use serde::Serialize;
use std::net::SocketAddr;
use std::time::{Duration, Instant};
use tokio::io::AsyncReadExt;
use tokio::net::TcpStream;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PingResult {
    pub seq: u32,
    pub addr: Option<String>,
    pub ms: Option<f64>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PingSummary {
    pub results: Vec<PingResult>,
    pub sent: u32,
    pub received: u32,
    pub min_ms: Option<f64>,
    pub avg_ms: Option<f64>,
    pub max_ms: Option<f64>,
}

fn strip(host: &str) -> &str {
    host.trim().trim_start_matches('[').trim_end_matches(']')
}

async fn resolve(host: &str, port: u16) -> Result<Vec<SocketAddr>, String> {
    let addrs: Vec<SocketAddr> = tokio::net::lookup_host((strip(host), port))
        .await
        .map_err(|e| format!("cannot resolve {host}: {e}"))?
        .collect();
    if addrs.is_empty() {
        Err(format!("{host} has no addresses"))
    } else {
        Ok(addrs)
    }
}

/// Measure TCP connect time `count` times.
pub async fn tcp_ping(host: &str, port: u16, count: u32, timeout: Duration) -> PingSummary {
    let mut results = Vec::new();
    for seq in 1..=count.max(1) {
        let r = match resolve(host, port).await {
            Err(e) => PingResult {
                seq,
                addr: None,
                ms: None,
                error: Some(e),
            },
            Ok(addrs) => {
                let addr = addrs[0];
                let start = Instant::now();
                match tokio::time::timeout(timeout, TcpStream::connect(addr)).await {
                    Ok(Ok(_)) => PingResult {
                        seq,
                        addr: Some(addr.to_string()),
                        ms: Some(start.elapsed().as_secs_f64() * 1000.0),
                        error: None,
                    },
                    Ok(Err(e)) => PingResult {
                        seq,
                        addr: Some(addr.to_string()),
                        ms: None,
                        error: Some(e.to_string()),
                    },
                    Err(_) => PingResult {
                        seq,
                        addr: Some(addr.to_string()),
                        ms: None,
                        error: Some("timed out".into()),
                    },
                }
            }
        };
        results.push(r);
        if seq < count {
            tokio::time::sleep(Duration::from_millis(400)).await;
        }
    }
    summarize(results)
}

fn summarize(results: Vec<PingResult>) -> PingSummary {
    let ok: Vec<f64> = results.iter().filter_map(|r| r.ms).collect();
    PingSummary {
        sent: results.len() as u32,
        received: ok.len() as u32,
        min_ms: ok.iter().cloned().reduce(f64::min),
        max_ms: ok.iter().cloned().reduce(f64::max),
        avg_ms: if ok.is_empty() {
            None
        } else {
            Some(ok.iter().sum::<f64>() / ok.len() as f64)
        },
        results,
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PortResult {
    pub port: u16,
    pub open: bool,
    pub ms: Option<f64>,
    pub detail: String,
}

/// Maximum number of ports checked in one call, to keep this a diagnostic
/// rather than a scanner.
pub const MAX_PORTS: usize = 1024;

/// Parse "22,80,443,8000-8010" into a sorted, de-duplicated list.
pub fn parse_ports(spec: &str) -> Result<Vec<u16>, String> {
    let mut out = Vec::new();
    for part in spec.split(',').map(str::trim).filter(|p| !p.is_empty()) {
        if let Some((a, b)) = part.split_once('-') {
            let a: u16 = a.trim().parse().map_err(|_| format!("bad port '{a}'"))?;
            let b: u16 = b.trim().parse().map_err(|_| format!("bad port '{b}'"))?;
            if a == 0 || b < a {
                return Err(format!("bad range '{part}'"));
            }
            out.extend(a..=b);
        } else {
            let p: u16 = part.parse().map_err(|_| format!("bad port '{part}'"))?;
            if p == 0 {
                return Err("port 0 is not valid".into());
            }
            out.push(p);
        }
        if out.len() > MAX_PORTS {
            return Err(format!("at most {MAX_PORTS} ports per check"));
        }
    }
    out.sort_unstable();
    out.dedup();
    if out.is_empty() {
        return Err("enter at least one port".into());
    }
    Ok(out)
}

/// Check TCP reachability of `ports` on one host (bounded concurrency).
pub async fn check_ports(
    host: &str,
    ports: &[u16],
    timeout: Duration,
) -> Result<Vec<PortResult>, String> {
    use futures::stream::{self, StreamExt};
    let ip = resolve(host, 0).await?[0].ip();
    let mut res: Vec<PortResult> = stream::iter(ports.iter().copied())
        .map(|port| async move {
            let start = Instant::now();
            match tokio::time::timeout(timeout, TcpStream::connect((ip, port))).await {
                Ok(Ok(_)) => PortResult {
                    port,
                    open: true,
                    ms: Some(start.elapsed().as_secs_f64() * 1000.0),
                    detail: "open".into(),
                },
                Ok(Err(e)) if e.kind() == std::io::ErrorKind::ConnectionRefused => PortResult {
                    port,
                    open: false,
                    ms: None,
                    detail: "closed".into(),
                },
                Ok(Err(e)) => PortResult {
                    port,
                    open: false,
                    ms: None,
                    detail: e.to_string(),
                },
                Err(_) => PortResult {
                    port,
                    open: false,
                    ms: None,
                    detail: "filtered (timeout)".into(),
                },
            }
        })
        .buffer_unordered(32)
        .collect()
        .await;
    res.sort_by_key(|r| r.port);
    Ok(res)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DoctorStep {
    pub name: String,
    pub ok: bool,
    pub ms: Option<f64>,
    pub detail: String,
}

/// Step-by-step diagnosis of why an SSH server is (un)reachable:
/// DNS → TCP → SSH protocol banner. Authentication is tested separately by
/// actually connecting, so no credentials are needed here.
pub async fn ssh_doctor(host: &str, port: u16, timeout: Duration) -> Vec<DoctorStep> {
    let mut steps = Vec::new();
    let t = Instant::now();
    let addrs = match resolve(host, port).await {
        Ok(a) => {
            steps.push(DoctorStep {
                name: "Resolve name".into(),
                ok: true,
                ms: Some(t.elapsed().as_secs_f64() * 1000.0),
                detail: a
                    .iter()
                    .map(|a| a.ip().to_string())
                    .collect::<Vec<_>>()
                    .join(", "),
            });
            a
        }
        Err(e) => {
            steps.push(DoctorStep {
                name: "Resolve name".into(),
                ok: false,
                ms: None,
                detail: e,
            });
            return steps;
        }
    };
    let t = Instant::now();
    let mut stream = None;
    let mut last_err = String::new();
    for a in &addrs {
        match tokio::time::timeout(timeout, TcpStream::connect(a)).await {
            Ok(Ok(s)) => {
                steps.push(DoctorStep {
                    name: "Open TCP connection".into(),
                    ok: true,
                    ms: Some(t.elapsed().as_secs_f64() * 1000.0),
                    detail: format!("connected to {a}"),
                });
                stream = Some(s);
                break;
            }
            Ok(Err(e)) => last_err = format!("{a}: {e}"),
            Err(_) => {
                last_err = format!(
                    "{a}: no answer within {} s (firewall or wrong port?)",
                    timeout.as_secs()
                )
            }
        }
    }
    let Some(mut s) = stream else {
        steps.push(DoctorStep {
            name: "Open TCP connection".into(),
            ok: false,
            ms: None,
            detail: last_err,
        });
        return steps;
    };
    let t = Instant::now();
    let mut buf = vec![0u8; 512];
    let mut got = Vec::new();
    let banner = loop {
        match tokio::time::timeout(timeout, s.read(&mut buf)).await {
            Ok(Ok(0)) => {
                break Err("the server closed the connection without an SSH banner".to_string())
            }
            Ok(Ok(n)) => {
                got.extend_from_slice(&buf[..n]);
                if let Some(pos) = got.iter().position(|&b| b == b'\n') {
                    let line = String::from_utf8_lossy(&got[..pos]).trim().to_string();
                    if line.starts_with("SSH-") {
                        break Ok(line);
                    }
                    got.drain(..=pos); // pre-banner lines are allowed by RFC 4253
                }
                if got.len() > 8192 {
                    break Err("no SSH banner in the first 8 KiB".into());
                }
            }
            Ok(Err(e)) => break Err(e.to_string()),
            Err(_) => break Err("connected, but the service did not speak SSH".into()),
        }
    };
    match banner {
        Ok(line) => steps.push(DoctorStep {
            name: "SSH handshake banner".into(),
            ok: line.starts_with("SSH-2.0") || line.starts_with("SSH-1.99"),
            ms: Some(t.elapsed().as_secs_f64() * 1000.0),
            detail: line,
        }),
        Err(e) => steps.push(DoctorStep {
            name: "SSH handshake banner".into(),
            ok: false,
            ms: None,
            detail: e,
        }),
    }
    steps
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::AsyncWriteExt;

    #[test]
    fn port_parsing() {
        assert_eq!(parse_ports("22, 80,443,80").unwrap(), vec![22, 80, 443]);
        assert_eq!(parse_ports("8000-8002").unwrap(), vec![8000, 8001, 8002]);
        assert!(parse_ports("0").is_err());
        assert!(parse_ports("5-1").is_err());
        assert!(parse_ports("1-65535").is_err());
        assert!(parse_ports("").is_err());
    }

    #[tokio::test]
    async fn ping_and_ports_on_loopback() {
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = l.local_addr().unwrap().port();
        tokio::spawn(async move {
            loop {
                let _ = l.accept().await;
            }
        });
        let s = tcp_ping("127.0.0.1", port, 2, Duration::from_secs(2)).await;
        assert_eq!(s.received, 2);
        assert!(s.avg_ms.is_some());

        let closed = std::net::TcpListener::bind("127.0.0.1:0")
            .unwrap()
            .local_addr()
            .unwrap()
            .port();
        let r = check_ports("127.0.0.1", &[port, closed], Duration::from_secs(2))
            .await
            .unwrap();
        assert!(r.iter().find(|p| p.port == port).unwrap().open);
        assert!(!r.iter().find(|p| p.port == closed).unwrap().open);
    }

    #[tokio::test]
    async fn doctor_detects_ssh_and_non_ssh() {
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = l.local_addr().unwrap().port();
        tokio::spawn(async move {
            while let Ok((mut s, _)) = l.accept().await {
                let _ = s.write_all(b"SSH-2.0-OpenSSH_9.6 Test\r\n").await;
            }
        });
        let steps = ssh_doctor("127.0.0.1", port, Duration::from_secs(2)).await;
        assert_eq!(steps.len(), 3);
        assert!(steps.iter().all(|s| s.ok), "{steps:?}");
        assert!(steps[2].detail.contains("OpenSSH_9.6"));

        let l2 = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let p2 = l2.local_addr().unwrap().port();
        tokio::spawn(async move {
            while let Ok((mut s, _)) = l2.accept().await {
                let _ = s.write_all(b"HTTP/1.1 400 Bad Request\r\n\r\n").await;
            }
        });
        let steps = ssh_doctor("127.0.0.1", p2, Duration::from_secs(1)).await;
        assert!(!steps.last().unwrap().ok);
    }
}
