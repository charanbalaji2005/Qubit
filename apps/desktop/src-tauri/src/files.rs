//! SFTP commands. One SFTP subsystem channel is opened lazily per SSH
//! session and reused, so the file panel follows the active terminal.

use crate::error::{ApiError, ApiResult};
use crate::state::{lock, AppState};
use qubit_ssh::{RemoteEntry, SftpClient};
use serde::Serialize;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, State};
use tokio_util::sync::CancellationToken;

async fn sftp(state: &AppState, session_id: &str) -> ApiResult<Arc<SftpClient>> {
    let mut map = state.sftp.lock().await;
    if let Some(s) = map.get(session_id) {
        return Ok(s.clone());
    }
    let client = state
        .ssh_client(session_id)
        .ok_or_else(|| ApiError::not_found("ssh session"))?;
    let s = Arc::new(client.sftp().await?);
    map.insert(session_id.to_string(), s.clone());
    Ok(s)
}

#[tauri::command]
pub async fn sftp_home(state: State<'_, AppState>, session_id: String) -> ApiResult<String> {
    Ok(sftp(&state, &session_id).await?.home().await?)
}

#[tauri::command]
pub async fn sftp_list(
    state: State<'_, AppState>,
    session_id: String,
    path: String,
) -> ApiResult<Vec<RemoteEntry>> {
    let s = sftp(&state, &session_id).await?;
    let path = if path.is_empty() {
        s.home().await?
    } else {
        s.canonicalize(&path).await?
    };
    Ok(s.list(&path).await?)
}

#[tauri::command]
pub async fn sftp_mkdir(
    state: State<'_, AppState>,
    session_id: String,
    path: String,
) -> ApiResult<()> {
    Ok(sftp(&state, &session_id).await?.mkdir(&path).await?)
}

#[tauri::command]
pub async fn sftp_rename(
    state: State<'_, AppState>,
    session_id: String,
    from: String,
    to: String,
) -> ApiResult<()> {
    Ok(sftp(&state, &session_id).await?.rename(&from, &to).await?)
}

#[tauri::command]
pub async fn sftp_chmod(
    state: State<'_, AppState>,
    session_id: String,
    path: String,
    mode: u32,
) -> ApiResult<()> {
    Ok(sftp(&state, &session_id).await?.chmod(&path, mode).await?)
}

#[tauri::command]
pub async fn sftp_remove(
    state: State<'_, AppState>,
    session_id: String,
    path: String,
) -> ApiResult<()> {
    if path.trim().is_empty() || path.trim() == "/" {
        return Err(ApiError::invalid("refusing to delete the root directory"));
    }
    let s = sftp(&state, &session_id).await?;
    s.remove(&path).await?;
    if let Some(c) = state.ssh_client(&session_id) {
        state
            .store
            .audit("sftp.delete", &format!("{}@{}", c.username, c.host), &path);
    }
    Ok(())
}

#[tauri::command]
pub async fn sftp_read_text(
    state: State<'_, AppState>,
    session_id: String,
    path: String,
) -> ApiResult<String> {
    let bytes = sftp(&state, &session_id)
        .await?
        .read_file(&path, 2 * 1024 * 1024)
        .await?;
    String::from_utf8(bytes).map_err(|_| ApiError::invalid("this file is not UTF-8 text"))
}

#[tauri::command]
pub async fn sftp_write_text(
    state: State<'_, AppState>,
    session_id: String,
    path: String,
    content: String,
) -> ApiResult<()> {
    Ok(sftp(&state, &session_id)
        .await?
        .write_file(&path, content.as_bytes())
        .await?)
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ProgressEvent {
    transfer_id: String,
    done: u64,
    total: Option<u64>,
    bytes_per_sec: f64,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TransferResult {
    pub transfer_id: String,
    pub bytes: u64,
    pub sha256: String,
    /// `Some(true)` when the remote `sha256sum` matched, `None` if not checked
    /// (e.g. the server has no sha256sum).
    pub verified: Option<bool>,
    pub seconds: f64,
}

fn throttled_progress(
    app: AppHandle,
    id: String,
) -> impl FnMut(qubit_ssh::TransferProgress) + Send {
    let start = Instant::now();
    let mut last = Instant::now() - Duration::from_secs(1);
    move |p| {
        let is_last = p.total.map(|t| p.done >= t).unwrap_or(false);
        if last.elapsed() >= Duration::from_millis(120) || is_last {
            last = Instant::now();
            let secs = start.elapsed().as_secs_f64().max(0.001);
            let _ = app.emit(
                "transfer://progress",
                ProgressEvent {
                    transfer_id: id.clone(),
                    done: p.done,
                    total: p.total,
                    bytes_per_sec: p.done as f64 / secs,
                },
            );
        }
    }
}

async fn verify_remote(
    state: &AppState,
    session_id: &str,
    remote: &str,
    sha: &str,
) -> Option<bool> {
    let c = state.ssh_client(session_id)?;
    let quoted = qubit_core::sshcmd::shell_quote(remote);
    let out = c
        .exec(
            &format!("sha256sum -- {quoted} 2>/dev/null || shasum -a 256 -- {quoted} 2>/dev/null"),
            Duration::from_secs(120),
            4096,
        )
        .await
        .ok()?;
    let remote_sum = out.stdout.split_whitespace().next()?.to_ascii_lowercase();
    if remote_sum.len() != 64 {
        return None;
    }
    Some(remote_sum == sha)
}

#[tauri::command]
pub async fn sftp_download(
    app: AppHandle,
    state: State<'_, AppState>,
    session_id: String,
    transfer_id: String,
    remote: String,
    local: String,
    verify: bool,
) -> ApiResult<TransferResult> {
    let s = sftp(&state, &session_id).await?;
    let cancel = CancellationToken::new();
    lock(&state.transfers).insert(transfer_id.clone(), cancel.clone());
    let start = Instant::now();
    let local_path = PathBuf::from(&local);
    let res = s
        .download(
            &remote,
            &local_path,
            &cancel,
            throttled_progress(app.clone(), transfer_id.clone()),
        )
        .await;
    lock(&state.transfers).remove(&transfer_id);
    let sha = res?;
    let bytes = std::fs::metadata(&local_path).map(|m| m.len()).unwrap_or(0);
    let verified = if verify {
        verify_remote(&state, &session_id, &remote, &sha).await
    } else {
        None
    };
    Ok(TransferResult {
        transfer_id,
        bytes,
        sha256: sha,
        verified,
        seconds: start.elapsed().as_secs_f64(),
    })
}

#[tauri::command]
pub async fn sftp_upload(
    app: AppHandle,
    state: State<'_, AppState>,
    session_id: String,
    transfer_id: String,
    local: String,
    remote: String,
    verify: bool,
) -> ApiResult<TransferResult> {
    let s = sftp(&state, &session_id).await?;
    let cancel = CancellationToken::new();
    lock(&state.transfers).insert(transfer_id.clone(), cancel.clone());
    let start = Instant::now();
    let local_path = PathBuf::from(&local);
    let res = s
        .upload(
            &local_path,
            &remote,
            &cancel,
            throttled_progress(app.clone(), transfer_id.clone()),
        )
        .await;
    lock(&state.transfers).remove(&transfer_id);
    let sha = res?;
    let bytes = std::fs::metadata(&local_path).map(|m| m.len()).unwrap_or(0);
    let verified = if verify {
        verify_remote(&state, &session_id, &remote, &sha).await
    } else {
        None
    };
    if let Some(c) = state.ssh_client(&session_id) {
        state.store.audit(
            "sftp.upload",
            &format!("{}@{}", c.username, c.host),
            &remote,
        );
    }
    Ok(TransferResult {
        transfer_id,
        bytes,
        sha256: sha,
        verified,
        seconds: start.elapsed().as_secs_f64(),
    })
}

#[tauri::command]
pub fn transfer_cancel(state: State<'_, AppState>, transfer_id: String) {
    if let Some(c) = lock(&state.transfers).get(&transfer_id) {
        c.cancel();
    }
}
