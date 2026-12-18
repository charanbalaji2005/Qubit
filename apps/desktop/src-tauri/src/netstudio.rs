//! Network Studio commands: TLS inspection, HTTP probes, RDAP, Wake-on-LAN,
//! the socket table, public IP and streamed traceroute. The work is in
//! `qubit-net`; this module adds threading, streaming and cancellation.

use crate::error::{ApiError, ApiResult};
use qubit_net as net;
use serde::Serialize;
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::Duration;
use tauri::ipc::Channel;
use tokio::io::{AsyncBufReadExt, BufReader};

const LIMIT: Duration = Duration::from_secs(15);

fn err(e: String) -> ApiError {
    ApiError::new("network", e)
}

#[tauri::command]
pub async fn net_tls(target: String) -> ApiResult<net::TlsReport> {
    net::tls_inspect(&target, LIMIT).await.map_err(err)
}

#[tauri::command]
pub async fn net_http(url: String, method: String, follow: bool) -> ApiResult<net::HttpProbe> {
    net::http_probe(&url, &method, if follow { 10 } else { 0 }, LIMIT)
        .await
        .map_err(err)
}

#[tauri::command]
pub async fn net_rdap(query: String) -> ApiResult<net::RdapResult> {
    net::rdap_lookup(&query, LIMIT).await.map_err(err)
}

#[tauri::command]
pub async fn net_wol(
    mac: String,
    broadcast: Option<String>,
    port: Option<u16>,
) -> ApiResult<String> {
    net::wake(&mac, broadcast.as_deref(), port.unwrap_or(9))
        .await
        .map_err(err)
}

#[tauri::command]
pub async fn net_sockets() -> ApiResult<Vec<net::SocketEntry>> {
    tauri::async_runtime::spawn_blocking(net::list_sockets)
        .await
        .map_err(|e| err(e.to_string()))?
        .map_err(err)
}

/// Asks api.ipify.org, which the UI names before the user clicks.
#[tauri::command]
pub async fn net_public_ip() -> ApiResult<String> {
    let (_, status, v) = net::get_json(
        "https://api.ipify.org/?format=json",
        "application/json",
        4096,
        LIMIT,
    )
    .await
    .map_err(err)?;
    match (status, v["ip"].as_str()) {
        (200, Some(ip)) => Ok(ip.to_string()),
        _ => Err(err(format!("api.ipify.org answered HTTP {status}"))),
    }
}

// ----------------------------------------------------------- traceroute --

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum TraceEvent {
    Started { program: String },
    Line { text: String, hop: Option<net::Hop> },
    Done { code: Option<i32> },
    Error { message: String },
}

fn running() -> &'static Mutex<HashMap<String, tokio::process::Child>> {
    static R: OnceLock<Mutex<HashMap<String, tokio::process::Child>>> = OnceLock::new();
    R.get_or_init(Default::default)
}

fn lock<'a, T>(m: &'a Mutex<T>) -> std::sync::MutexGuard<'a, T> {
    m.lock().unwrap_or_else(|p| p.into_inner())
}

/// Starts a traceroute and streams its output; returns an id for
/// `net_traceroute_stop`.
#[tauri::command]
pub async fn net_traceroute_start(
    host: String,
    max_hops: u8,
    channel: Channel<TraceEvent>,
) -> ApiResult<String> {
    let host = host.trim().trim_matches(['[', ']']).to_string();
    let candidates =
        net::traceroute_commands(&host, max_hops, cfg!(windows)).map_err(ApiError::invalid)?;
    let mut spawned = None;
    let mut missing = Vec::new();
    for (program, args) in candidates {
        match qubit_runtime::devops::spawn_background(&program, &args) {
            Ok(child) => {
                spawned = Some((program, child));
                break;
            }
            Err(_) => missing.push(program),
        }
    }
    let (program, mut child) = spawned.ok_or_else(|| {
        ApiError::new(
            "missing",
            format!(
                "{} is not installed (on Debian/Ubuntu: sudo apt install traceroute)",
                missing.join(" or ")
            ),
        )
    })?;
    let stdout = child.stdout.take().ok_or_else(|| err("no output".into()))?;
    let stderr = child.stderr.take();
    let id = uuid::Uuid::new_v4().to_string();
    lock(running()).insert(id.clone(), child);
    let _ = channel.send(TraceEvent::Started { program });

    let task_id = id.clone();
    tokio::spawn(async move {
        let mut lines = BufReader::new(stdout).split(b'\n');
        while let Ok(Some(raw)) = lines.next_segment().await {
            let text = String::from_utf8_lossy(&raw).trim_end().to_string();
            if text.is_empty() {
                continue;
            }
            let hop = net::parse_hop(&text);
            if channel.send(TraceEvent::Line { text, hop }).is_err() {
                break; // the window went away
            }
        }
        if let Some(e) = stderr {
            let mut buf = String::new();
            let mut r = BufReader::new(e);
            let mut line = String::new();
            while r.read_line(&mut line).await.unwrap_or(0) > 0 {
                buf.push_str(&line);
                line.clear();
            }
            if !buf.trim().is_empty() {
                let _ = channel.send(TraceEvent::Error {
                    message: buf.trim().to_string(),
                });
            }
        }
        let child = lock(running()).remove(&task_id);
        let code = match child {
            Some(mut c) => c.wait().await.ok().and_then(|s| s.code()),
            None => None, // stopped by the user
        };
        let _ = channel.send(TraceEvent::Done { code });
    });
    Ok(id)
}

#[tauri::command]
pub async fn net_traceroute_stop(id: String) -> ApiResult<()> {
    let child = lock(running()).remove(&id);
    if let Some(mut c) = child {
        let _ = c.kill().await;
    }
    Ok(())
}

/// Ends every running traceroute (on app exit).
pub fn stop_all_traceroutes() {
    for (_, mut c) in lock(running()).drain() {
        let _ = c.start_kill();
    }
}
