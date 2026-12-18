//! Saved connections, host keys, snippets, settings and the audit log.

use crate::error::{ApiError, ApiResult};
use crate::state::AppState;
use qubit_core::sshconfig::{self, SshConfigHost};
use qubit_core::{AuthMethod, ConnectionProfile, EnvLabel};
use qubit_ssh::KnownHostEntry;
use qubit_store::{AuditEvent, SecretKind, Snippet};
use serde::{Deserialize, Serialize};
use tauri::State;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    pub version: String,
    pub data_dir: String,
    pub platform: String,
    pub arch: String,
    pub keyring: Result<(), String>,
    pub known_hosts_file: String,
    pub username: Option<String>,
    pub hostname: Option<String>,
}

#[tauri::command]
pub fn app_info(state: State<'_, AppState>) -> AppInfo {
    AppInfo {
        version: env!("CARGO_PKG_VERSION").into(),
        data_dir: state.data_dir.display().to_string(),
        platform: std::env::consts::OS.into(),
        arch: std::env::consts::ARCH.into(),
        keyring: state.secrets.available(),
        known_hosts_file: state.known.app_file().display().to_string(),
        username: std::env::var("USER")
            .or_else(|_| std::env::var("USERNAME"))
            .ok(),
        hostname: qubit_runtime::system_summary().hostname,
    }
}

#[tauri::command]
pub fn connections_list(state: State<'_, AppState>) -> ApiResult<Vec<ConnectionProfile>> {
    Ok(state.store.list_connections()?)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SecretInput {
    /// `Some("")` clears the stored secret; `None` leaves it unchanged.
    pub password: Option<String>,
    pub passphrase: Option<String>,
}

#[tauri::command]
pub fn connection_save(
    state: State<'_, AppState>,
    profile: ConnectionProfile,
    secret: Option<SecretInput>,
) -> ApiResult<ConnectionProfile> {
    let is_new = profile.id.is_empty();
    let mut saved = state.store.save_connection(profile)?;
    if let Some(s) = secret {
        let mut has = saved.has_secret;
        for (value, kind) in [
            (s.password, SecretKind::Password),
            (s.passphrase, SecretKind::Passphrase),
        ] {
            match value {
                Some(v) if v.is_empty() => {
                    state.secrets.delete(&saved.id, kind)?;
                    has = false;
                }
                Some(v) => {
                    state.secrets.set(&saved.id, kind, &v)?;
                    has = true;
                }
                None => {}
            }
        }
        if has != saved.has_secret {
            state.store.set_has_secret(&saved.id, has)?;
            saved.has_secret = has;
        }
    }
    state.store.audit(
        if is_new {
            "connection.create"
        } else {
            "connection.update"
        },
        &saved.name,
        &saved.host,
    );
    Ok(saved)
}

#[tauri::command]
pub fn connection_delete(state: State<'_, AppState>, id: String) -> ApiResult<()> {
    let p = state.store.get_connection(&id)?;
    state.secrets.delete_all(&id);
    state.store.delete_connection(&id)?;
    state.store.audit("connection.delete", &p.name, &p.host);
    Ok(())
}

#[tauri::command]
pub fn connection_toggle_favorite(
    state: State<'_, AppState>,
    id: String,
) -> ApiResult<ConnectionProfile> {
    let mut p = state.store.get_connection(&id)?;
    p.favorite = !p.favorite;
    Ok(state.store.save_connection(p)?)
}

/// Copyable OpenSSH command for a profile. Never includes secrets.
#[tauri::command]
pub fn connection_ssh_command(state: State<'_, AppState>, id: String) -> ApiResult<String> {
    let p = state.store.get_connection(&id)?;
    let jump = match &p.jump_id {
        Some(j) => state.store.get_connection(j).ok(),
        None => None,
    };
    Ok(qubit_core::sshcmd::ssh_command(&p, jump.as_ref()))
}

fn ssh_config_path() -> Option<std::path::PathBuf> {
    qubit_ssh::KnownHosts::default_user_file().map(|p| p.with_file_name("config"))
}

#[tauri::command]
pub fn ssh_config_preview() -> ApiResult<Vec<SshConfigHost>> {
    let path = ssh_config_path().ok_or_else(|| ApiError::not_found("home directory"))?;
    let text = std::fs::read_to_string(&path)
        .map_err(|e| ApiError::new("io", format!("cannot read {}: {e}", path.display())))?;
    Ok(sshconfig::parse(&text))
}

/// Import selected aliases from ~/.ssh/config. ProxyJump is resolved against
/// hosts imported in the same batch (or existing profiles with that name).
#[tauri::command]
pub fn ssh_config_import(state: State<'_, AppState>, aliases: Vec<String>) -> ApiResult<usize> {
    let hosts = ssh_config_preview()?;
    let default_user = std::env::var("USER")
        .or_else(|_| std::env::var("USERNAME"))
        .unwrap_or_else(|_| "root".into());
    let mut created: Vec<(String, ConnectionProfile)> = Vec::new();
    let selected: Vec<&SshConfigHost> = hosts
        .iter()
        .filter(|h| aliases.contains(&h.alias))
        .collect();
    for h in &selected {
        let p = ConnectionProfile {
            id: String::new(),
            name: h.alias.clone(),
            host: h.effective_host().to_string(),
            port: h.port.unwrap_or(22),
            username: h.user.clone().unwrap_or_else(|| default_user.clone()),
            auth: if h.identity_file.is_some() {
                AuthMethod::PrivateKey
            } else {
                AuthMethod::Agent
            },
            key_path: h.identity_file.clone(),
            jump_id: None,
            folder: Some("Imported".into()),
            env: EnvLabel::None,
            tags: vec!["ssh-config".into()],
            favorite: false,
            keepalive_secs: 30,
            has_secret: false,
            created_at: 0,
            last_used_at: None,
        };
        created.push((h.alias.clone(), state.store.save_connection(p)?));
    }
    let existing = state.store.list_connections()?;
    for h in &selected {
        let Some(jump_alias) = h
            .proxy_jump
            .as_deref()
            .map(|j| j.split(',').next().unwrap_or(j))
        else {
            continue;
        };
        let jump_name = jump_alias
            .split('@')
            .next_back()
            .unwrap_or(jump_alias)
            .split(':')
            .next()
            .unwrap_or(jump_alias);
        let jump_id = created
            .iter()
            .find(|(a, _)| a == jump_name)
            .map(|(_, p)| p.id.clone())
            .or_else(|| {
                existing
                    .iter()
                    .find(|p| p.name == jump_name)
                    .map(|p| p.id.clone())
            });
        if let (Some(jid), Some((_, p))) = (jump_id, created.iter().find(|(a, _)| a == &h.alias)) {
            let mut p = p.clone();
            p.jump_id = Some(jid);
            let _ = state.store.save_connection(p);
        }
    }
    state.store.audit(
        "connection.import",
        "~/.ssh/config",
        &format!("{} hosts", created.len()),
    );
    Ok(created.len())
}

#[tauri::command]
pub fn hostkey_trust(
    state: State<'_, AppState>,
    host: String,
    port: u16,
    public_key: String,
) -> ApiResult<()> {
    state.known.trust(&host, port, &public_key)?;
    state.store.audit(
        "hostkey.trust",
        &format!("{host}:{port}"),
        public_key.split_whitespace().next().unwrap_or(""),
    );
    Ok(())
}

/// Remove Qubit's record for a host so a legitimately rotated key can be
/// re-verified. Requires the user to have confirmed in the UI.
#[tauri::command]
pub fn hostkey_forget(state: State<'_, AppState>, host: String, port: u16) -> ApiResult<usize> {
    let n = state.known.forget(&host, port)?;
    state.store.audit(
        "hostkey.forget",
        &format!("{host}:{port}"),
        &format!("{n} entries"),
    );
    Ok(n)
}

#[tauri::command]
pub fn hostkey_list(state: State<'_, AppState>) -> Vec<KnownHostEntry> {
    state.known.list()
}

#[tauri::command]
pub fn snippets_list(state: State<'_, AppState>) -> ApiResult<Vec<Snippet>> {
    Ok(state.store.list_snippets()?)
}

#[tauri::command]
pub fn snippet_save(state: State<'_, AppState>, snippet: Snippet) -> ApiResult<Snippet> {
    Ok(state.store.save_snippet(snippet)?)
}

#[tauri::command]
pub fn snippet_delete(state: State<'_, AppState>, id: String) -> ApiResult<()> {
    Ok(state.store.delete_snippet(&id)?)
}

#[tauri::command]
pub fn settings_get(
    state: State<'_, AppState>,
) -> ApiResult<serde_json::Map<String, serde_json::Value>> {
    Ok(state.store.all_settings()?)
}

#[tauri::command]
pub fn settings_set(
    state: State<'_, AppState>,
    key: String,
    value: serde_json::Value,
) -> ApiResult<()> {
    if key.len() > 64
        || !key
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '_')
    {
        return Err(ApiError::invalid("invalid setting key"));
    }
    Ok(state.store.set_setting(&key, &value)?)
}

#[tauri::command]
pub fn audit_log(state: State<'_, AppState>, limit: Option<u32>) -> ApiResult<Vec<AuditEvent>> {
    Ok(state.store.audit_log(limit.unwrap_or(200).min(2000))?)
}

#[tauri::command]
pub fn broadcast_audit(state: State<'_, AppState>, targets: Vec<String>, command: String) {
    state
        .store
        .audit("broadcast", &targets.join(", "), &command);
}

/// Frontend diagnostics (uncaught errors, boot failures) go to the app log.
#[tauri::command]
pub fn frontend_log(level: String, message: String) {
    let message: String = message.chars().take(4000).collect();
    match level.as_str() {
        "error" => tracing::error!(target: "frontend", "{message}"),
        "warn" => tracing::warn!(target: "frontend", "{message}"),
        _ => tracing::info!(target: "frontend", "{message}"),
    }
}
