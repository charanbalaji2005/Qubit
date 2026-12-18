//! SSH port forwarding: local (`ssh -L`) and dynamic SOCKS5 (`ssh -D`).
//!
//! Listeners bind to the address the caller passes; the desktop app defaults
//! to 127.0.0.1 so forwarded services are never exposed on the LAN unless the
//! user explicitly chooses another bind address.

use crate::client::SshClient;
use crate::error::SshError;
use serde::Serialize;
use std::net::SocketAddr;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio_util::sync::CancellationToken;

#[derive(Debug, Default)]
pub struct TunnelStats {
    pub bytes_up: AtomicU64,
    pub bytes_down: AtomicU64,
    pub active: AtomicU64,
    pub total: AtomicU64,
    pub errors: AtomicU64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TunnelStatsSnapshot {
    pub bytes_up: u64,
    pub bytes_down: u64,
    pub active: u64,
    pub total: u64,
    pub errors: u64,
}

impl TunnelStats {
    pub fn snapshot(&self) -> TunnelStatsSnapshot {
        TunnelStatsSnapshot {
            bytes_up: self.bytes_up.load(Ordering::Relaxed),
            bytes_down: self.bytes_down.load(Ordering::Relaxed),
            active: self.active.load(Ordering::Relaxed),
            total: self.total.load(Ordering::Relaxed),
            errors: self.errors.load(Ordering::Relaxed),
        }
    }
}

pub struct TunnelHandle {
    cancel: CancellationToken,
    pub stats: Arc<TunnelStats>,
    pub bound: SocketAddr,
}

impl TunnelHandle {
    pub fn stop(&self) {
        self.cancel.cancel();
    }
    pub fn is_stopped(&self) -> bool {
        self.cancel.is_cancelled()
    }
}

impl Drop for TunnelHandle {
    fn drop(&mut self) {
        self.cancel.cancel();
    }
}

async fn pump<R, W>(mut r: R, mut w: W, counter: Arc<TunnelStats>, up: bool)
where
    R: AsyncRead + Unpin,
    W: AsyncWrite + Unpin,
{
    let mut buf = vec![0u8; 32 * 1024];
    loop {
        let n = match r.read(&mut buf).await {
            Ok(0) | Err(_) => break,
            Ok(n) => n,
        };
        if w.write_all(&buf[..n]).await.is_err() {
            break;
        }
        let c = if up {
            &counter.bytes_up
        } else {
            &counter.bytes_down
        };
        c.fetch_add(n as u64, Ordering::Relaxed);
    }
    let _ = w.shutdown().await;
}

async fn bridge(
    client: Arc<SshClient>,
    sock: TcpStream,
    peer: SocketAddr,
    host: String,
    port: u16,
    stats: Arc<TunnelStats>,
    cancel: CancellationToken,
) {
    stats.total.fetch_add(1, Ordering::Relaxed);
    let ch = match client
        .direct_tcpip(&host, port, &peer.ip().to_string(), peer.port())
        .await
    {
        Ok(c) => c,
        Err(e) => {
            tracing::warn!("tunnel to {host}:{port} failed: {e}");
            stats.errors.fetch_add(1, Ordering::Relaxed);
            return;
        }
    };
    stats.active.fetch_add(1, Ordering::Relaxed);
    let stream = ch.into_stream();
    let (cr, cw) = tokio::io::split(stream);
    let (sr, sw) = sock.into_split();
    let up = pump(sr, cw, stats.clone(), true);
    let down = pump(cr, sw, stats.clone(), false);
    tokio::select! {
        _ = async { tokio::join!(up, down) } => {}
        _ = cancel.cancelled() => {}
    }
    stats.active.fetch_sub(1, Ordering::Relaxed);
}

/// `ssh -L bind:dest_host:dest_port`
pub async fn local_forward(
    client: Arc<SshClient>,
    bind: SocketAddr,
    dest_host: String,
    dest_port: u16,
) -> Result<TunnelHandle, SshError> {
    let listener = TcpListener::bind(bind)
        .await
        .map_err(|e| SshError::Io(format!("cannot listen on {bind}: {e}")))?;
    let bound = listener.local_addr()?;
    let cancel = CancellationToken::new();
    let stats = Arc::new(TunnelStats::default());
    let (c2, s2) = (cancel.clone(), stats.clone());
    tokio::spawn(async move {
        loop {
            tokio::select! {
                _ = c2.cancelled() => break,
                acc = listener.accept() => {
                    let Ok((sock, peer)) = acc else { continue };
                    if client.is_closed() { c2.cancel(); break; }
                    let _ = sock.set_nodelay(true);
                    tokio::spawn(bridge(client.clone(), sock, peer, dest_host.clone(), dest_port, s2.clone(), c2.clone()));
                }
            }
        }
    });
    Ok(TunnelHandle {
        cancel,
        stats,
        bound,
    })
}

/// `ssh -D bind` — SOCKS5 (no authentication, CONNECT only; IPv4, IPv6, domain).
pub async fn socks_proxy(
    client: Arc<SshClient>,
    bind: SocketAddr,
) -> Result<TunnelHandle, SshError> {
    let listener = TcpListener::bind(bind)
        .await
        .map_err(|e| SshError::Io(format!("cannot listen on {bind}: {e}")))?;
    let bound = listener.local_addr()?;
    let cancel = CancellationToken::new();
    let stats = Arc::new(TunnelStats::default());
    let (c2, s2) = (cancel.clone(), stats.clone());
    tokio::spawn(async move {
        loop {
            tokio::select! {
                _ = c2.cancelled() => break,
                acc = listener.accept() => {
                    let Ok((mut sock, peer)) = acc else { continue };
                    if client.is_closed() { c2.cancel(); break; }
                    let (client, stats, cancel) = (client.clone(), s2.clone(), c2.clone());
                    tokio::spawn(async move {
                        match socks5_handshake(&mut sock).await {
                            Ok((host, port)) => {
                                // Reply success before bridging (bound addr 0.0.0.0:0).
                                if sock.write_all(&[5, 0, 0, 1, 0, 0, 0, 0, 0, 0]).await.is_ok() {
                                    bridge(client, sock, peer, host, port, stats, cancel).await;
                                }
                            }
                            Err(code) => {
                                stats.errors.fetch_add(1, Ordering::Relaxed);
                                let _ = sock.write_all(&[5, code, 0, 1, 0, 0, 0, 0, 0, 0]).await;
                            }
                        }
                    });
                }
            }
        }
    });
    Ok(TunnelHandle {
        cancel,
        stats,
        bound,
    })
}

/// Returns the requested destination, or a SOCKS5 reply code on failure.
async fn socks5_handshake<S: AsyncRead + AsyncWrite + Unpin>(
    s: &mut S,
) -> Result<(String, u16), u8> {
    const GENERAL: u8 = 1;
    let mut hdr = [0u8; 2];
    s.read_exact(&mut hdr).await.map_err(|_| GENERAL)?;
    if hdr[0] != 5 {
        return Err(GENERAL);
    }
    let mut methods = vec![0u8; hdr[1] as usize];
    s.read_exact(&mut methods).await.map_err(|_| GENERAL)?;
    if !methods.contains(&0) {
        let _ = s.write_all(&[5, 0xff]).await;
        return Err(GENERAL);
    }
    s.write_all(&[5, 0]).await.map_err(|_| GENERAL)?;
    let mut req = [0u8; 4];
    s.read_exact(&mut req).await.map_err(|_| GENERAL)?;
    if req[0] != 5 {
        return Err(GENERAL);
    }
    if req[1] != 1 {
        return Err(7); // command not supported
    }
    let host = match req[3] {
        1 => {
            let mut a = [0u8; 4];
            s.read_exact(&mut a).await.map_err(|_| GENERAL)?;
            std::net::Ipv4Addr::from(a).to_string()
        }
        3 => {
            let mut l = [0u8; 1];
            s.read_exact(&mut l).await.map_err(|_| GENERAL)?;
            let mut d = vec![0u8; l[0] as usize];
            s.read_exact(&mut d).await.map_err(|_| GENERAL)?;
            String::from_utf8(d).map_err(|_| GENERAL)?
        }
        4 => {
            let mut a = [0u8; 16];
            s.read_exact(&mut a).await.map_err(|_| GENERAL)?;
            std::net::Ipv6Addr::from(a).to_string()
        }
        _ => return Err(8), // address type not supported
    };
    let mut p = [0u8; 2];
    s.read_exact(&mut p).await.map_err(|_| GENERAL)?;
    Ok((host, u16::from_be_bytes(p)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn socks5_parses_domain_connect() {
        let (mut a, mut b) = tokio::io::duplex(256);
        let client = tokio::spawn(async move {
            a.write_all(&[5, 1, 0]).await.unwrap();
            let mut r = [0u8; 2];
            a.read_exact(&mut r).await.unwrap();
            assert_eq!(r, [5, 0]);
            let mut req = vec![5, 1, 0, 3, 11];
            req.extend_from_slice(b"example.com");
            req.extend_from_slice(&443u16.to_be_bytes());
            a.write_all(&req).await.unwrap();
        });
        let got = socks5_handshake(&mut b).await.unwrap();
        client.await.unwrap();
        assert_eq!(got, ("example.com".to_string(), 443));
    }

    #[tokio::test]
    async fn socks5_rejects_bind_command() {
        let (mut a, mut b) = tokio::io::duplex(256);
        tokio::spawn(async move {
            a.write_all(&[5, 1, 0]).await.unwrap();
            let mut r = [0u8; 2];
            a.read_exact(&mut r).await.unwrap();
            a.write_all(&[5, 2, 0, 1, 127, 0, 0, 1, 0, 80])
                .await
                .unwrap();
        });
        assert_eq!(socks5_handshake(&mut b).await, Err(7));
    }
}
