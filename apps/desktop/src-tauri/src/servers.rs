//! Small network services run from this computer ("Servers management"):
//! an HTTP file server and a read-only TFTP server, both sharing one folder.
//!
//! Both bind to 127.0.0.1 unless the user chooses to listen on every
//! interface, never write to disk, and refuse paths outside the shared folder.

use crate::error::{ApiError, ApiResult};
use crate::state::{lock, AppState};
use serde::{Deserialize, Serialize};
use std::net::SocketAddr;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tauri::State;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, UdpSocket};
use tokio_util::sync::CancellationToken;

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerConfig {
    /// Folder that is shared.
    pub root: String,
    pub port: u16,
    /// Listen on every network interface instead of only this computer.
    pub public: bool,
}

pub struct RunningServer {
    cancel: CancellationToken,
    bound: SocketAddr,
    config: ServerConfig,
    started_at: i64,
    requests: Arc<AtomicU64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerStatus {
    id: &'static str,
    running: bool,
    bound: Option<String>,
    config: Option<ServerConfig>,
    started_at: Option<i64>,
    requests: u64,
}

pub const KINDS: [&str; 2] = ["http", "tftp"];

fn now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or_default()
}

/// Resolve a request path inside `root`. Rejects `..`, absolute paths, drive
/// prefixes and anything that escapes the root through links.
pub fn resolve(root: &Path, request: &str) -> Option<PathBuf> {
    // TFTP/HTTP clients on Windows send `\` separators; treat them as `/`
    // on every platform (the component check below still rejects `..`).
    let rel = request.replace('\\', "/");
    let rel = rel.trim_start_matches('/');
    let mut out = root.to_path_buf();
    for part in Path::new(rel).components() {
        match part {
            Component::Normal(p) => out.push(p),
            Component::CurDir => {}
            _ => return None,
        }
    }
    let canon_root = root.canonicalize().ok()?;
    let canon = out.canonicalize().ok()?;
    canon.starts_with(&canon_root).then_some(canon)
}

fn percent_decode(s: &str) -> Option<String> {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' {
            let hex = std::str::from_utf8(b.get(i + 1..i + 3)?).ok()?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

fn html_escape(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

fn url_escape(s: &str) -> String {
    s.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' | b'/' => {
                (b as char).to_string()
            }
            _ => format!("%{b:02X}"),
        })
        .collect()
}

fn content_type(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .as_deref()
    {
        Some("html" | "htm") => "text/html; charset=utf-8",
        Some(
            "txt" | "log" | "md" | "conf" | "cfg" | "ini" | "sh" | "py" | "rs" | "ts" | "toml"
            | "yaml" | "yml",
        ) => "text/plain; charset=utf-8",
        Some("css") => "text/css",
        Some("js") => "text/javascript",
        Some("json") => "application/json",
        Some("png") => "image/png",
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("gif") => "image/gif",
        Some("svg") => "image/svg+xml",
        Some("pdf") => "application/pdf",
        _ => "application/octet-stream",
    }
}

async fn http_conn(mut sock: tokio::net::TcpStream, root: PathBuf) -> std::io::Result<()> {
    let mut buf = vec![0u8; 8192];
    let mut len = 0;
    // Read the request head (up to 8 KiB).
    loop {
        let n = tokio::time::timeout(Duration::from_secs(15), sock.read(&mut buf[len..]))
            .await
            .map_err(|_| std::io::Error::from(std::io::ErrorKind::TimedOut))??;
        if n == 0 {
            return Ok(());
        }
        len += n;
        if buf[..len].windows(4).any(|w| w == b"\r\n\r\n") || len == buf.len() {
            break;
        }
    }
    let head = String::from_utf8_lossy(&buf[..len]);
    let mut parts = head.lines().next().unwrap_or_default().split_whitespace();
    let (method, target) = (
        parts.next().unwrap_or_default(),
        parts.next().unwrap_or("/"),
    );
    let reply = |code: &str, ctype: &str, body: Vec<u8>, head_only: bool| {
        let mut out = format!(
            "HTTP/1.1 {code}\r\nContent-Type: {ctype}\r\nContent-Length: {}\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\nServer: Qubit\r\n\r\n",
            body.len()
        )
        .into_bytes();
        if !head_only {
            out.extend(body);
        }
        out
    };
    let head_only = method == "HEAD";
    if method != "GET" && !head_only {
        let r = reply(
            "405 Method Not Allowed",
            "text/plain",
            b"Read-only server\n".to_vec(),
            false,
        );
        return sock.write_all(&r).await;
    }
    let path_part = target.split(['?', '#']).next().unwrap_or("/");
    let Some(decoded) = percent_decode(path_part) else {
        return sock
            .write_all(&reply(
                "400 Bad Request",
                "text/plain",
                b"Bad path\n".to_vec(),
                head_only,
            ))
            .await;
    };
    let Some(path) = resolve(&root, &decoded) else {
        return sock
            .write_all(&reply(
                "404 Not Found",
                "text/plain",
                b"Not found\n".to_vec(),
                head_only,
            ))
            .await;
    };
    if path.is_dir() {
        if !decoded.ends_with('/') {
            let loc = format!("{}/", url_escape(&decoded));
            let r = format!("HTTP/1.1 301 Moved Permanently\r\nLocation: {loc}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
            return sock.write_all(r.as_bytes()).await;
        }
        let index = path.join("index.html");
        if index.is_file() {
            let body = tokio::fs::read(&index).await?;
            return sock
                .write_all(&reply(
                    "200 OK",
                    "text/html; charset=utf-8",
                    body,
                    head_only,
                ))
                .await;
        }
        let mut names = Vec::new();
        let mut rd = tokio::fs::read_dir(&path).await?;
        while let Some(e) = rd.next_entry().await? {
            let name = e.file_name().to_string_lossy().into_owned();
            let dir = e.file_type().await.map(|t| t.is_dir()).unwrap_or(false);
            names.push((dir, name));
        }
        names.sort_by(|a, b| {
            b.0.cmp(&a.0)
                .then(a.1.to_lowercase().cmp(&b.1.to_lowercase()))
        });
        let title = html_escape(&decoded);
        let mut html = format!("<!DOCTYPE html><meta charset=utf-8><title>Index of {title}</title><style>body{{font:14px system-ui;margin:24px}}a{{text-decoration:none}}li{{padding:2px 0}}</style><h2>Index of {title}</h2><ul>");
        if decoded != "/" {
            html.push_str("<li><a href=\"../\">../</a></li>");
        }
        for (dir, name) in names {
            let slash = if dir { "/" } else { "" };
            html.push_str(&format!(
                "<li><a href=\"{}{slash}\">{}{slash}</a></li>",
                url_escape(&name),
                html_escape(&name)
            ));
        }
        html.push_str("</ul>");
        return sock
            .write_all(&reply(
                "200 OK",
                "text/html; charset=utf-8",
                html.into_bytes(),
                head_only,
            ))
            .await;
    }
    let mut file = tokio::fs::File::open(&path).await?;
    let size = file.metadata().await?.len();
    let header = format!(
        "HTTP/1.1 200 OK\r\nContent-Type: {}\r\nContent-Length: {size}\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\nServer: Qubit\r\n\r\n",
        content_type(&path)
    );
    sock.write_all(header.as_bytes()).await?;
    if !head_only {
        tokio::io::copy(&mut file, &mut sock).await?;
    }
    sock.shutdown().await
}

async fn run_http(
    listener: TcpListener,
    root: PathBuf,
    cancel: CancellationToken,
    requests: Arc<AtomicU64>,
) {
    loop {
        tokio::select! {
            _ = cancel.cancelled() => break,
            r = listener.accept() => {
                let Ok((sock, _)) = r else { continue };
                requests.fetch_add(1, Ordering::Relaxed);
                let root = root.clone();
                let cancel = cancel.clone();
                tokio::spawn(async move {
                    tokio::select! {
                        _ = cancel.cancelled() => {}
                        r = http_conn(sock, root) => { if let Err(e) = r { tracing::debug!("http: {e}"); } }
                    }
                });
            }
        }
    }
}

// --- TFTP (RFC 1350, read requests only) ---------------------------------

const TFTP_RRQ: u16 = 1;
const TFTP_WRQ: u16 = 2;
const TFTP_DATA: u16 = 3;
const TFTP_ACK: u16 = 4;
const TFTP_ERROR: u16 = 5;
const BLOCK: usize = 512;

fn tftp_error(code: u16, msg: &str) -> Vec<u8> {
    let mut v = Vec::with_capacity(5 + msg.len());
    v.extend(TFTP_ERROR.to_be_bytes());
    v.extend(code.to_be_bytes());
    v.extend(msg.as_bytes());
    v.push(0);
    v
}

/// Parse a request packet into (opcode, filename).
pub fn tftp_parse_request(pkt: &[u8]) -> Option<(u16, String)> {
    let op = u16::from_be_bytes([*pkt.first()?, *pkt.get(1)?]);
    let rest = pkt.get(2..)?;
    let end = rest.iter().position(|&b| b == 0)?;
    let name = std::str::from_utf8(&rest[..end]).ok()?.to_string();
    Some((op, name))
}

async fn tftp_send(
    peer: SocketAddr,
    bind_ip: std::net::IpAddr,
    path: PathBuf,
    cancel: CancellationToken,
) -> std::io::Result<()> {
    let sock = UdpSocket::bind((bind_ip, 0)).await?;
    sock.connect(peer).await?;
    // Stream block by block: boot images can be gigabytes, and several
    // clients may download at once.
    use tokio::io::AsyncReadExt;
    let mut file = tokio::fs::File::open(&path).await?;
    let mut block: u16 = 1;
    let mut chunk = vec![0u8; BLOCK];
    let mut ack = [0u8; 516];
    loop {
        let mut len = 0;
        while len < BLOCK {
            let n = file.read(&mut chunk[len..]).await?;
            if n == 0 {
                break;
            }
            len += n;
        }
        let mut pkt = Vec::with_capacity(4 + len);
        pkt.extend(TFTP_DATA.to_be_bytes());
        pkt.extend(block.to_be_bytes());
        pkt.extend(&chunk[..len]);
        let mut acked = false;
        for _ in 0..5 {
            sock.send(&pkt).await?;
            let wait = tokio::time::timeout(Duration::from_secs(2), sock.recv(&mut ack));
            tokio::select! {
                _ = cancel.cancelled() => return Ok(()),
                r = wait => match r {
                    Ok(Ok(n)) if n >= 4 && u16::from_be_bytes([ack[0], ack[1]]) == TFTP_ACK && u16::from_be_bytes([ack[2], ack[3]]) == block => { acked = true; break; }
                    Ok(Ok(n)) if n >= 2 && u16::from_be_bytes([ack[0], ack[1]]) == TFTP_ERROR => return Ok(()),
                    _ => {}
                }
            }
        }
        if !acked {
            return Err(std::io::Error::from(std::io::ErrorKind::TimedOut));
        }
        if len < BLOCK {
            return Ok(());
        }
        // Past 65535 blocks the number rolls over to 0, as tftp-hpa and iPXE expect.
        block = block.wrapping_add(1);
    }
}

async fn run_tftp(
    sock: UdpSocket,
    root: PathBuf,
    cancel: CancellationToken,
    requests: Arc<AtomicU64>,
) {
    let bind_ip = sock
        .local_addr()
        .map(|a| a.ip())
        .unwrap_or([127, 0, 0, 1].into());
    let mut buf = [0u8; 1024];
    loop {
        let (n, peer) = tokio::select! {
            _ = cancel.cancelled() => break,
            r = sock.recv_from(&mut buf) => match r { Ok(v) => v, Err(_) => continue },
        };
        requests.fetch_add(1, Ordering::Relaxed);
        match tftp_parse_request(&buf[..n]) {
            Some((TFTP_RRQ, name)) => match resolve(&root, &name).filter(|p| p.is_file()) {
                Some(path) => {
                    let cancel = cancel.clone();
                    tokio::spawn(async move {
                        if let Err(e) = tftp_send(peer, bind_ip, path, cancel).await {
                            tracing::debug!("tftp {peer}: {e}");
                        }
                    });
                }
                None => {
                    let _ = sock.send_to(&tftp_error(1, "File not found"), peer).await;
                }
            },
            Some((TFTP_WRQ, _)) => {
                let _ = sock.send_to(&tftp_error(2, "Read-only server"), peer).await;
            }
            _ => {
                let _ = sock
                    .send_to(&tftp_error(4, "Illegal TFTP operation"), peer)
                    .await;
            }
        }
    }
}

// --- Commands ---------------------------------------------------------------

fn status_of(id: &'static str, s: Option<&RunningServer>) -> ServerStatus {
    ServerStatus {
        id,
        running: s.is_some(),
        bound: s.map(|s| s.bound.to_string()),
        config: s.map(|s| s.config.clone()),
        started_at: s.map(|s| s.started_at),
        requests: s.map(|s| s.requests.load(Ordering::Relaxed)).unwrap_or(0),
    }
}

#[tauri::command]
pub fn servers_list(state: State<'_, AppState>) -> Vec<ServerStatus> {
    let running = lock(&state.servers);
    KINDS
        .iter()
        .map(|id| status_of(id, running.get(*id)))
        .collect()
}

#[tauri::command]
pub async fn server_start(
    state: State<'_, AppState>,
    id: String,
    config: ServerConfig,
) -> ApiResult<ServerStatus> {
    let kind: &'static str = KINDS
        .iter()
        .find(|k| **k == id)
        .copied()
        .ok_or_else(|| ApiError::invalid("unknown server"))?;
    if lock(&state.servers).contains_key(kind) {
        return Err(ApiError::invalid("already running"));
    }
    let root = PathBuf::from(&config.root);
    if !root.is_dir() {
        return Err(ApiError::invalid("choose an existing folder to share"));
    }
    let ip: std::net::IpAddr = if config.public {
        [0, 0, 0, 0].into()
    } else {
        [127, 0, 0, 1].into()
    };
    let cancel = CancellationToken::new();
    let requests = Arc::new(AtomicU64::new(0));
    let in_use = |e: std::io::Error| {
        ApiError::invalid(format!(
            "cannot listen on port {}: {e}{}",
            config.port,
            if config.port < 1024 && !cfg!(windows) {
                " (ports below 1024 need administrator rights)"
            } else {
                ""
            }
        ))
    };
    let bound = match kind {
        "http" => {
            let l = TcpListener::bind((ip, config.port)).await.map_err(in_use)?;
            let bound = l.local_addr().map_err(in_use)?;
            tokio::spawn(run_http(l, root, cancel.clone(), requests.clone()));
            bound
        }
        _ => {
            let s = UdpSocket::bind((ip, config.port)).await.map_err(in_use)?;
            let bound = s.local_addr().map_err(in_use)?;
            tokio::spawn(run_tftp(s, root, cancel.clone(), requests.clone()));
            bound
        }
    };
    state.store.audit(
        "server.start",
        kind,
        &format!("{bound} sharing {}", config.root),
    );
    let mut running = lock(&state.servers);
    running.insert(
        kind,
        RunningServer {
            cancel,
            bound,
            config,
            started_at: now(),
            requests,
        },
    );
    Ok(status_of(kind, running.get(kind)))
}

#[tauri::command]
pub fn server_stop(state: State<'_, AppState>, id: String) -> ServerStatus {
    let kind = KINDS.iter().find(|k| **k == id).copied().unwrap_or("http");
    if let Some(s) = lock(&state.servers).remove(kind) {
        s.cancel.cancel();
        state.store.audit("server.stop", kind, &s.bound.to_string());
    }
    status_of(kind, None)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paths_stay_inside_the_root() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir(dir.path().join("sub")).unwrap();
        std::fs::write(dir.path().join("sub/a.txt"), "hi").unwrap();
        assert!(resolve(dir.path(), "/sub/a.txt").is_some());
        assert!(resolve(dir.path(), "sub\\a.txt").is_some());
        assert!(resolve(dir.path(), "/").is_some());
        assert!(resolve(dir.path(), "/../etc/passwd").is_none());
        assert!(resolve(dir.path(), "/sub/../../x").is_none());
        assert!(resolve(dir.path(), "C:\\Windows\\win.ini").is_none());
        assert!(resolve(dir.path(), "/missing.txt").is_none());
    }

    #[test]
    fn decodes_and_escapes() {
        assert_eq!(percent_decode("/a%20b.txt").as_deref(), Some("/a b.txt"));
        assert_eq!(percent_decode("/%zz"), None);
        assert_eq!(html_escape("<a&\">"), "&lt;a&amp;&quot;&gt;");
        assert_eq!(url_escape("a b#.txt"), "a%20b%23.txt");
    }

    #[test]
    fn parses_tftp_requests() {
        let mut pkt = vec![0, 1];
        pkt.extend(b"boot/pxe.0\0octet\0");
        assert_eq!(tftp_parse_request(&pkt), Some((1, "boot/pxe.0".into())));
        assert_eq!(tftp_parse_request(&[0, 1, b'x']), None);
    }

    #[tokio::test]
    async fn http_serves_files_and_listings() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("hello.txt"), "hello world").unwrap();
        std::fs::write(dir.path().join("R&D.txt"), "x").unwrap();
        let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = l.local_addr().unwrap();
        let cancel = CancellationToken::new();
        tokio::spawn(run_http(
            l,
            dir.path().to_path_buf(),
            cancel.clone(),
            Default::default(),
        ));
        let get = |path: &'static str| async move {
            let mut s = tokio::net::TcpStream::connect(addr).await.unwrap();
            s.write_all(format!("GET {path} HTTP/1.1\r\nHost: x\r\n\r\n").as_bytes())
                .await
                .unwrap();
            let mut out = String::new();
            s.read_to_string(&mut out).await.unwrap();
            out
        };
        let r = get("/hello.txt").await;
        assert!(r.starts_with("HTTP/1.1 200"), "{r}");
        assert!(r.ends_with("hello world"));
        let r = get("/").await;
        assert!(
            r.contains("hello.txt") && r.contains(">R&amp;D.txt<") && !r.contains(">R&D.txt<"),
            "{r}"
        );
        assert!(get("/../Cargo.toml").await.starts_with("HTTP/1.1 404"));
        cancel.cancel();
    }

    #[tokio::test]
    async fn tftp_sends_a_file() {
        let dir = tempfile::tempdir().unwrap();
        let content: Vec<u8> = (0..1300u32).map(|i| (i % 251) as u8).collect();
        std::fs::write(dir.path().join("f.bin"), &content).unwrap();
        let server = UdpSocket::bind("127.0.0.1:0").await.unwrap();
        let addr = server.local_addr().unwrap();
        let cancel = CancellationToken::new();
        tokio::spawn(run_tftp(
            server,
            dir.path().to_path_buf(),
            cancel.clone(),
            Default::default(),
        ));
        let client = UdpSocket::bind("127.0.0.1:0").await.unwrap();
        let mut rrq = vec![0, 1];
        rrq.extend(b"f.bin\0octet\0");
        client.send_to(&rrq, addr).await.unwrap();
        let mut got: Vec<u8> = Vec::new();
        let mut buf = [0u8; 600];
        loop {
            let (n, from) = client.recv_from(&mut buf).await.unwrap();
            assert_eq!(u16::from_be_bytes([buf[0], buf[1]]), TFTP_DATA);
            got.extend(&buf[4..n]);
            client.send_to(&[0, 4, buf[2], buf[3]], from).await.unwrap();
            if n - 4 < BLOCK {
                break;
            }
        }
        assert_eq!(got, content);
        cancel.cancel();
    }
}
