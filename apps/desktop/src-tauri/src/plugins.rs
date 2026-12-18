//! User plugins.
//!
//! A plugin is a folder in `<data dir>/plugins/<id>/` with a `plugin.json`
//! manifest and, optionally, an HTML panel. Panels are served by the
//! `qubitplugin` URI scheme and shown in a sandboxed iframe (scripts only,
//! opaque origin), so they cannot reach the Tauri IPC, the network or the
//! app's DOM. Everything a plugin does goes through `postMessage` to the
//! app, which checks the call against the permissions the user granted.
//!
//! Granted permissions are recorded when the user enables a plugin. If the
//! manifest later asks for more, the plugin is switched off until the user
//! approves the new list.

use crate::error::{ApiError, ApiResult};
use crate::state::AppState;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::borrow::Cow;
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use tauri::http::{Request, Response, StatusCode};
use tauri::{AppHandle, Manager, Runtime, State, UriSchemeContext};

pub const SCHEME: &str = "qubitplugin";
pub const API_VERSION: u32 = 1;

/// Every permission a manifest may request, with what it allows.
pub const PERMISSIONS: &[(&str, &str)] = &[
    ("terminal.send", "Type text into the active terminal"),
    ("ssh.exec", "Run commands on the active SSH connection"),
    ("notify", "Show notifications"),
    ("storage", "Keep its own settings and data"),
    ("clipboard.write", "Copy text to the clipboard"),
    ("open.url", "Open https:// links in your browser"),
    (
        "devops.read",
        "Read Docker containers and Kubernetes contexts and pods",
    ),
];

const MAX_STORAGE: usize = 1024 * 1024;
const MAX_INSTALL_BYTES: u64 = 25 * 1024 * 1024;
const MAX_INSTALL_FILES: usize = 1000;

// ---------------------------------------------------------------- model --

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginCommand {
    pub id: String,
    pub title: String,
    /// Text typed into the active terminal (a declarative command); without
    /// it the command is delivered to the plugin's panel.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub send: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Manifest {
    pub id: String,
    pub name: String,
    pub version: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub author: String,
    #[serde(default = "api_v1")]
    pub api_version: u32,
    #[serde(default)]
    pub panel: Option<String>,
    #[serde(default)]
    pub permissions: Vec<String>,
    #[serde(default)]
    pub commands: Vec<PluginCommand>,
}
fn api_v1() -> u32 {
    API_VERSION
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginInfo {
    /// Folder name; equals `manifest.id` when the manifest is valid.
    pub id: String,
    pub manifest: Option<Manifest>,
    pub error: Option<String>,
    pub enabled: bool,
    /// Permissions the user approved.
    pub granted: Vec<String>,
    /// The manifest asks for permissions the user has not approved.
    pub needs_consent: bool,
    pub path: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginList {
    pub dir: String,
    pub api_version: u32,
    pub plugins: Vec<PluginInfo>,
    pub permissions: Vec<(String, String)>,
}

#[derive(Debug, Default, Clone, Serialize, Deserialize)]
struct Grant {
    enabled: bool,
    granted: Vec<String>,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct StateFile {
    #[serde(default)]
    plugins: BTreeMap<String, Grant>,
}

// ----------------------------------------------------------- validation --

pub fn valid_id(id: &str) -> bool {
    (2..=48).contains(&id.len())
        && id.as_bytes()[0].is_ascii_alphanumeric()
        && id
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

fn valid_rel_path(p: &str) -> bool {
    !p.is_empty()
        && p.len() <= 200
        && !p.starts_with('/')
        && !p.contains('\\')
        && !p.contains(':')
        && p.split('/')
            .all(|seg| !seg.is_empty() && seg != "." && seg != ".." && !seg.starts_with('.'))
}

pub fn validate(m: &Manifest, folder: &str) -> Result<(), String> {
    if !valid_id(&m.id) {
        return Err("id must be 2–48 characters: a–z, 0–9 and -".into());
    }
    if m.id != folder {
        return Err(format!(
            "id \"{}\" does not match its folder \"{folder}\"",
            m.id
        ));
    }
    if m.name.trim().is_empty() || m.name.len() > 64 {
        return Err("name must be 1–64 characters".into());
    }
    if m.version.is_empty() || m.version.len() > 32 {
        return Err("version must be 1–32 characters".into());
    }
    if m.description.len() > 300 || m.author.len() > 100 {
        return Err("description (300) or author (100) is too long".into());
    }
    if m.api_version != API_VERSION {
        return Err(format!(
            "apiVersion {} is not supported (this Qubit supports {API_VERSION})",
            m.api_version
        ));
    }
    if let Some(p) = &m.panel {
        if !valid_rel_path(p) || !(p.ends_with(".html") || p.ends_with(".htm")) {
            return Err("panel must be a relative .html path inside the plugin".into());
        }
    }
    for p in &m.permissions {
        if !PERMISSIONS.iter().any(|(k, _)| k == p) {
            return Err(format!("unknown permission \"{p}\""));
        }
    }
    if m.commands.len() > 50 {
        return Err("at most 50 commands".into());
    }
    let mut seen = std::collections::HashSet::new();
    for c in &m.commands {
        if !valid_id(&c.id) || !seen.insert(&c.id) {
            return Err(format!("command id \"{}\" is invalid or repeated", c.id));
        }
        if c.title.trim().is_empty() || c.title.len() > 64 {
            return Err(format!(
                "command \"{}\" needs a title of 1–64 characters",
                c.id
            ));
        }
        match &c.send {
            Some(s) if s.len() > 4096 => {
                return Err(format!("command \"{}\": send is too long", c.id))
            }
            Some(_) if !m.permissions.iter().any(|p| p == "terminal.send") => {
                return Err(format!(
                    "command \"{}\" uses send, which needs the terminal.send permission",
                    c.id
                ))
            }
            None if m.panel.is_none() => {
                return Err(format!(
                    "command \"{}\" has no send text and the plugin has no panel to handle it",
                    c.id
                ))
            }
            _ => {}
        }
    }
    Ok(())
}

fn read_manifest(dir: &Path, folder: &str) -> Result<Manifest, String> {
    let text = std::fs::read_to_string(dir.join("plugin.json"))
        .map_err(|e| format!("plugin.json: {e}"))?;
    let m: Manifest = serde_json::from_str(&text).map_err(|e| format!("plugin.json: {e}"))?;
    validate(&m, folder)?;
    if let Some(p) = &m.panel {
        if !dir.join(p).is_file() {
            return Err(format!("panel file \"{p}\" is missing"));
        }
    }
    Ok(m)
}

// ---------------------------------------------------------------- state --

pub fn plugins_dir(data_dir: &Path) -> PathBuf {
    data_dir.join("plugins")
}
fn state_path(data_dir: &Path) -> PathBuf {
    data_dir.join("plugin-state.json")
}
fn load_state(data_dir: &Path) -> StateFile {
    std::fs::read_to_string(state_path(data_dir))
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_default()
}
fn save_state(data_dir: &Path, s: &StateFile) -> ApiResult<()> {
    let text =
        serde_json::to_string_pretty(s).map_err(|e| ApiError::new("plugins", e.to_string()))?;
    write_atomic(&state_path(data_dir), text.as_bytes())
}
fn write_atomic(path: &Path, bytes: &[u8]) -> ApiResult<()> {
    let tmp = path.with_extension("tmp");
    std::fs::write(&tmp, bytes).map_err(|e| ApiError::new("io", e.to_string()))?;
    std::fs::rename(&tmp, path).map_err(|e| ApiError::new("io", e.to_string()))
}

fn info(data_dir: &Path, id: &str, state: &StateFile) -> PluginInfo {
    let dir = plugins_dir(data_dir).join(id);
    let grant = state.plugins.get(id).cloned().unwrap_or_default();
    let (manifest, error) = match read_manifest(&dir, id) {
        Ok(m) => (Some(m), None),
        Err(e) => (None, Some(e)),
    };
    let needs_consent = manifest
        .as_ref()
        .is_some_and(|m| m.permissions.iter().any(|p| !grant.granted.contains(p)));
    PluginInfo {
        id: id.to_string(),
        enabled: grant.enabled && manifest.is_some() && !needs_consent,
        granted: grant.granted,
        needs_consent,
        manifest,
        error,
        path: dir.display().to_string(),
    }
}

/// The plugin, if it is installed, valid, enabled and fully approved.
fn active(data_dir: &Path, id: &str) -> Option<PluginInfo> {
    if !valid_id(id) {
        return None;
    }
    let p = info(data_dir, id, &load_state(data_dir));
    p.enabled.then_some(p)
}

// ------------------------------------------------------------- commands --

#[tauri::command]
pub fn plugins_list(state: State<'_, AppState>) -> ApiResult<PluginList> {
    let root = plugins_dir(&state.data_dir);
    std::fs::create_dir_all(&root).map_err(|e| ApiError::new("io", e.to_string()))?;
    let st = load_state(&state.data_dir);
    let mut plugins: Vec<PluginInfo> = std::fs::read_dir(&root)
        .map_err(|e| ApiError::new("io", e.to_string()))?
        .flatten()
        .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
        .filter_map(|e| e.file_name().to_str().map(String::from))
        .filter(|n| !n.starts_with('.'))
        .map(|n| {
            if valid_id(&n) {
                info(&state.data_dir, &n, &st)
            } else {
                PluginInfo {
                    id: n.clone(),
                    manifest: None,
                    error: Some("folder name is not a valid plugin id (a–z, 0–9 and -)".into()),
                    enabled: false,
                    granted: vec![],
                    needs_consent: false,
                    path: root.join(&n).display().to_string(),
                }
            }
        })
        .collect();
    plugins.sort_by(|a, b| a.id.cmp(&b.id));
    Ok(PluginList {
        dir: root.display().to_string(),
        api_version: API_VERSION,
        plugins,
        permissions: PERMISSIONS
            .iter()
            .map(|(a, b)| (a.to_string(), b.to_string()))
            .collect(),
    })
}

/// Enable (granting exactly the permissions the manifest lists, which the
/// user has just reviewed) or disable a plugin.
#[tauri::command]
pub fn plugins_set_enabled(
    state: State<'_, AppState>,
    id: String,
    enabled: bool,
) -> ApiResult<PluginInfo> {
    if !valid_id(&id) {
        return Err(ApiError::invalid("invalid plugin id"));
    }
    let mut st = load_state(&state.data_dir);
    let dir = plugins_dir(&state.data_dir).join(&id);
    if enabled {
        let m = read_manifest(&dir, &id).map_err(ApiError::invalid)?;
        st.plugins.insert(
            id.clone(),
            Grant {
                enabled: true,
                granted: m.permissions,
            },
        );
    } else if let Some(g) = st.plugins.get_mut(&id) {
        g.enabled = false;
    }
    save_state(&state.data_dir, &st)?;
    Ok(info(&state.data_dir, &id, &st))
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TemplateInfo {
    pub id: &'static str,
    pub name: &'static str,
    pub description: &'static str,
    pub permissions: Vec<&'static str>,
}

#[tauri::command]
pub fn plugins_templates() -> Vec<TemplateInfo> {
    TEMPLATES
        .iter()
        .map(|t| TemplateInfo {
            id: t.id,
            name: t.name,
            description: t.description,
            permissions: t.permissions.to_vec(),
        })
        .collect()
}

/// Create a plugin from a built-in template and enable it.
#[tauri::command]
pub fn plugins_create(
    state: State<'_, AppState>,
    template: String,
    id: String,
    name: String,
) -> ApiResult<PluginInfo> {
    let t = TEMPLATES
        .iter()
        .find(|t| t.id == template)
        .ok_or_else(|| ApiError::not_found("template"))?;
    let name = name.trim();
    if !valid_id(&id) {
        return Err(ApiError::invalid(
            "id must be 2–48 characters: a–z, 0–9 and -",
        ));
    }
    if name.is_empty()
        || name.len() > 64
        || name
            .chars()
            .any(|c| c.is_control() || "\"\\<>&".contains(c))
    {
        return Err(ApiError::invalid(
            "name must be 1–64 characters without quotes or < > &",
        ));
    }
    let dir = plugins_dir(&state.data_dir).join(&id);
    if dir.exists() {
        return Err(ApiError::new(
            "exists",
            format!("a plugin named \"{id}\" already exists"),
        ));
    }
    std::fs::create_dir_all(&dir).map_err(|e| ApiError::new("io", e.to_string()))?;
    for (file, body) in t.files {
        let text = body.replace("{{ID}}", &id).replace("{{NAME}}", name);
        std::fs::write(dir.join(file), text).map_err(|e| ApiError::new("io", e.to_string()))?;
    }
    let m = read_manifest(&dir, &id).map_err(ApiError::invalid)?;
    let mut st = load_state(&state.data_dir);
    st.plugins.insert(
        id.clone(),
        Grant {
            enabled: true,
            granted: m.permissions,
        },
    );
    save_state(&state.data_dir, &st)?;
    Ok(info(&state.data_dir, &id, &st))
}

/// Copy a plugin folder into the plugins directory. It stays disabled until
/// the user reviews its permissions and enables it.
#[tauri::command]
pub fn plugins_install(
    state: State<'_, AppState>,
    source: String,
    replace: bool,
) -> ApiResult<PluginInfo> {
    let src = PathBuf::from(&source);
    let text = std::fs::read_to_string(src.join("plugin.json"))
        .map_err(|_| ApiError::invalid("the folder has no plugin.json"))?;
    let m: Manifest =
        serde_json::from_str(&text).map_err(|e| ApiError::invalid(format!("plugin.json: {e}")))?;
    validate(&m, &m.id).map_err(ApiError::invalid)?;
    let root = plugins_dir(&state.data_dir);
    std::fs::create_dir_all(&root).map_err(|e| ApiError::new("io", e.to_string()))?;
    let dest = root.join(&m.id);
    if let (Ok(a), Ok(b)) = (src.canonicalize(), dest.canonicalize()) {
        if a == b {
            return Err(ApiError::invalid(
                "that folder is already the installed plugin",
            ));
        }
    }
    if dest.exists() && !replace {
        return Err(ApiError::new(
            "exists",
            format!("\"{}\" is already installed", m.id),
        ));
    }
    let staging = root.join(format!(".install-{}", m.id));
    let _ = std::fs::remove_dir_all(&staging);
    let mut budget = (0u64, 0usize);
    if let Err(e) = copy_tree(&src, &staging, &mut budget) {
        let _ = std::fs::remove_dir_all(&staging);
        return Err(ApiError::new("io", e));
    }
    if dest.exists() {
        std::fs::remove_dir_all(&dest).map_err(|e| ApiError::new("io", e.to_string()))?;
    }
    std::fs::rename(&staging, &dest).map_err(|e| ApiError::new("io", e.to_string()))?;
    let mut st = load_state(&state.data_dir);
    // A reinstall keeps earlier approvals, but new permissions need consent.
    st.plugins.entry(m.id.clone()).or_default();
    save_state(&state.data_dir, &st)?;
    Ok(info(&state.data_dir, &m.id, &st))
}

fn copy_tree(src: &Path, dest: &Path, budget: &mut (u64, usize)) -> Result<(), String> {
    std::fs::create_dir_all(dest).map_err(|e| e.to_string())?;
    for entry in std::fs::read_dir(src).map_err(|e| e.to_string())?.flatten() {
        let name = entry.file_name();
        let n = name.to_string_lossy();
        if n.starts_with('.') || n == "node_modules" {
            continue;
        }
        let ft = entry.file_type().map_err(|e| e.to_string())?;
        if ft.is_symlink() {
            continue;
        }
        if ft.is_dir() {
            copy_tree(&entry.path(), &dest.join(&name), budget)?;
        } else if ft.is_file() {
            let len = entry.metadata().map(|m| m.len()).unwrap_or(0);
            budget.0 += len;
            budget.1 += 1;
            if budget.0 > MAX_INSTALL_BYTES || budget.1 > MAX_INSTALL_FILES {
                return Err("the plugin is larger than 25 MB or 1000 files".into());
            }
            std::fs::copy(entry.path(), dest.join(&name)).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

#[tauri::command]
pub fn plugins_remove(state: State<'_, AppState>, id: String) -> ApiResult<()> {
    if !valid_id(&id) {
        return Err(ApiError::invalid("invalid plugin id"));
    }
    let dir = plugins_dir(&state.data_dir).join(&id);
    if dir.exists() {
        std::fs::remove_dir_all(&dir).map_err(|e| ApiError::new("io", e.to_string()))?;
    }
    let mut st = load_state(&state.data_dir);
    st.plugins.remove(&id);
    save_state(&state.data_dir, &st)?;
    let _ = std::fs::remove_file(storage_path(&state.data_dir, &id));
    Ok(())
}

/// Open the plugins folder (or one plugin's folder) in the file manager.
#[tauri::command]
pub fn plugins_reveal(
    app: AppHandle,
    state: State<'_, AppState>,
    id: Option<String>,
) -> ApiResult<()> {
    use tauri_plugin_opener::OpenerExt;
    let mut dir = plugins_dir(&state.data_dir);
    if let Some(id) = id.filter(|i| valid_id(i)) {
        dir = dir.join(id);
    }
    std::fs::create_dir_all(&dir).map_err(|e| ApiError::new("io", e.to_string()))?;
    app.opener()
        .open_path(dir.display().to_string(), None::<&str>)
        .map_err(|e| ApiError::new("io", e.to_string()))
}

// -------------------------------------------------------------- storage --

fn storage_path(data_dir: &Path, id: &str) -> PathBuf {
    data_dir.join("plugin-data").join(format!("{id}.json"))
}
fn load_storage(data_dir: &Path, id: &str) -> serde_json::Map<String, Value> {
    std::fs::read_to_string(storage_path(data_dir, id))
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_default()
}

fn check_storage(data_dir: &Path, id: &str, key: &str) -> ApiResult<()> {
    let p = active(data_dir, id)
        .ok_or_else(|| ApiError::new("plugins", "the plugin is not enabled"))?;
    if !p.granted.iter().any(|g| g == "storage") {
        return Err(ApiError::new(
            "denied",
            "the plugin does not have the storage permission",
        ));
    }
    if key.is_empty() || key.len() > 128 {
        return Err(ApiError::invalid("storage keys are 1–128 characters"));
    }
    Ok(())
}

#[tauri::command]
pub fn plugin_storage_get(state: State<'_, AppState>, id: String, key: String) -> ApiResult<Value> {
    check_storage(&state.data_dir, &id, &key)?;
    Ok(load_storage(&state.data_dir, &id)
        .remove(&key)
        .unwrap_or(Value::Null))
}

/// Store a value (`null` deletes the key).
#[tauri::command]
pub fn plugin_storage_set(
    state: State<'_, AppState>,
    id: String,
    key: String,
    value: Value,
) -> ApiResult<()> {
    check_storage(&state.data_dir, &id, &key)?;
    let mut map = load_storage(&state.data_dir, &id);
    if value.is_null() {
        map.remove(&key);
    } else {
        map.insert(key, value);
    }
    let text = serde_json::to_string(&map).map_err(|e| ApiError::new("plugins", e.to_string()))?;
    if text.len() > MAX_STORAGE {
        return Err(ApiError::invalid("plugin storage is limited to 1 MB"));
    }
    let path = storage_path(&state.data_dir, &id);
    std::fs::create_dir_all(path.parent().unwrap())
        .map_err(|e| ApiError::new("io", e.to_string()))?;
    write_atomic(&path, text.as_bytes())
}

// ------------------------------------------------------------- protocol --

const PANEL_CSP: &str = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; \
img-src 'self' data:; font-src 'self' data:; media-src 'self'; connect-src 'none'; \
frame-src 'none'; worker-src 'none'; object-src 'none'; form-action 'none'; base-uri 'none'";

fn mime(path: &str) -> &'static str {
    match path
        .rsplit('.')
        .next()
        .unwrap_or("")
        .to_ascii_lowercase()
        .as_str()
    {
        "html" | "htm" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "ico" => "image/x-icon",
        "woff2" => "font/woff2",
        "woff" => "font/woff",
        "txt" | "md" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

fn percent_decode(s: &str) -> Option<String> {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' {
            let h = std::str::from_utf8(b.get(i + 1..i + 3)?).ok()?;
            out.push(u8::from_str_radix(h, 16).ok()?);
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

fn respond(status: StatusCode, mime: &str, body: Vec<u8>) -> Response<Cow<'static, [u8]>> {
    Response::builder()
        .status(status)
        .header("Content-Type", mime)
        .header("Content-Security-Policy", PANEL_CSP)
        .header("X-Content-Type-Options", "nosniff")
        .header("Referrer-Policy", "no-referrer")
        .header("Cache-Control", "no-store")
        .body(Cow::Owned(body))
        .unwrap_or_else(|_| Response::new(Cow::Borrowed(&[][..])))
}

/// Resolve `/<id>/<file>` to bytes, for enabled plugins only.
pub fn serve(data_dir: &Path, raw_path: &str) -> (StatusCode, &'static str, Vec<u8>) {
    let not_found = (
        StatusCode::NOT_FOUND,
        "text/plain; charset=utf-8",
        b"not found".to_vec(),
    );
    let Some(path) = percent_decode(raw_path.split(['?', '#']).next().unwrap_or("")) else {
        return not_found;
    };
    let path = path.trim_start_matches('/');
    let Some((id, rest)) = path.split_once('/') else {
        return not_found;
    };
    if active(data_dir, id).is_none() {
        return (
            StatusCode::FORBIDDEN,
            "text/plain; charset=utf-8",
            b"plugin is not enabled".to_vec(),
        );
    }
    if rest == "qubit-sdk.js" {
        return (
            StatusCode::OK,
            "text/javascript; charset=utf-8",
            SDK_JS.as_bytes().to_vec(),
        );
    }
    if !valid_rel_path(rest) || rest == "plugin.json" {
        return not_found;
    }
    let base = plugins_dir(data_dir).join(id);
    let (Ok(base), Ok(file)) = (base.canonicalize(), base.join(rest).canonicalize()) else {
        return not_found;
    };
    if !file.starts_with(&base) || !file.is_file() {
        return not_found;
    }
    match std::fs::read(&file) {
        Ok(bytes) => (StatusCode::OK, mime(rest), bytes),
        Err(_) => not_found,
    }
}

pub fn protocol<R: Runtime>(
    ctx: UriSchemeContext<'_, R>,
    request: Request<Vec<u8>>,
) -> Response<Cow<'static, [u8]>> {
    if request.method() != tauri::http::Method::GET && request.method() != tauri::http::Method::HEAD
    {
        return respond(
            StatusCode::METHOD_NOT_ALLOWED,
            "text/plain",
            b"method not allowed".to_vec(),
        );
    }
    let Some(state) = ctx.app_handle().try_state::<AppState>() else {
        return respond(
            StatusCode::SERVICE_UNAVAILABLE,
            "text/plain",
            b"starting".to_vec(),
        );
    };
    let (status, mime, body) = serve(&state.data_dir, request.uri().path());
    respond(status, mime, body)
}

// ------------------------------------------------------------ templates --

struct Template {
    id: &'static str,
    name: &'static str,
    description: &'static str,
    permissions: &'static [&'static str],
    files: &'static [(&'static str, &'static str)],
}

/// The SDK every panel loads with `<script src="qubit-sdk.js">`.
pub const SDK_JS: &str = include_str!("../plugin-sdk/qubit-sdk.js");

const TEMPLATES: &[Template] = &[
    Template {
        id: "panel",
        name: "Panel",
        description: "A panel with buttons that type into the terminal, show a notification and keep a counter in storage.",
        permissions: &["terminal.send", "notify", "storage"],
        files: &[
            ("plugin.json", include_str!("../plugin-sdk/templates/panel/plugin.json")),
            ("index.html", include_str!("../plugin-sdk/templates/panel/index.html")),
            ("main.js", include_str!("../plugin-sdk/templates/panel/main.js")),
            ("style.css", include_str!("../plugin-sdk/templates/style.css")),
            ("README.md", include_str!("../plugin-sdk/templates/panel/README.md")),
        ],
    },
    Template {
        id: "commands",
        name: "Command pack",
        description: "Commands in the command palette that type ready-made text into the active terminal. No code.",
        permissions: &["terminal.send"],
        files: &[
            ("plugin.json", include_str!("../plugin-sdk/templates/commands/plugin.json")),
            ("README.md", include_str!("../plugin-sdk/templates/commands/README.md")),
        ],
    },
    Template {
        id: "ssh-toolkit",
        name: "SSH toolkit",
        description: "Runs uptime, disk and memory checks on the active SSH connection and shows the results.",
        permissions: &["ssh.exec", "clipboard.write", "notify"],
        files: &[
            ("plugin.json", include_str!("../plugin-sdk/templates/ssh-toolkit/plugin.json")),
            ("index.html", include_str!("../plugin-sdk/templates/ssh-toolkit/index.html")),
            ("main.js", include_str!("../plugin-sdk/templates/ssh-toolkit/main.js")),
            ("style.css", include_str!("../plugin-sdk/templates/style.css")),
        ],
    },
    Template {
        id: "devops-dashboard",
        name: "DevOps dashboard",
        description: "Lists Docker containers and Kubernetes pods, and opens a shell in a container from the panel.",
        permissions: &["devops.read", "terminal.send", "notify"],
        files: &[
            ("plugin.json", include_str!("../plugin-sdk/templates/devops-dashboard/plugin.json")),
            ("index.html", include_str!("../plugin-sdk/templates/devops-dashboard/index.html")),
            ("main.js", include_str!("../plugin-sdk/templates/devops-dashboard/main.js")),
            ("style.css", include_str!("../plugin-sdk/templates/style.css")),
        ],
    },
    Template {
        id: "xml-tools",
        name: "XML tools",
        description: "Validates, formats, minifies, converts and queries XML with Qubit's native XML engine.",
        permissions: &["clipboard.write", "notify"],
        files: &[
            ("plugin.json", include_str!("../plugin-sdk/templates/xml-tools/plugin.json")),
            ("index.html", include_str!("../plugin-sdk/templates/xml-tools/index.html")),
            ("main.js", include_str!("../plugin-sdk/templates/xml-tools/main.js")),
            ("style.css", include_str!("../plugin-sdk/templates/style.css")),
        ],
    },
];

#[cfg(test)]
mod tests {
    use super::*;

    fn manifest(id: &str) -> Manifest {
        Manifest {
            id: id.into(),
            name: "X".into(),
            version: "1.0.0".into(),
            description: String::new(),
            author: String::new(),
            api_version: 1,
            panel: Some("index.html".into()),
            permissions: vec!["notify".into()],
            commands: vec![],
        }
    }

    #[test]
    fn ids_and_paths() {
        assert!(valid_id("hello-world"));
        assert!(!valid_id("-x"));
        assert!(!valid_id("Hello"));
        assert!(!valid_id("a"));
        assert!(!valid_id("a/b"));
        assert!(valid_rel_path("ui/index.html"));
        assert!(!valid_rel_path("../x"));
        assert!(!valid_rel_path("a/../../x"));
        assert!(!valid_rel_path(".git/config"));
        assert!(!valid_rel_path("C:/x"));
        assert!(!valid_rel_path("a\\b"));
    }

    #[test]
    fn manifests_are_checked() {
        assert!(validate(&manifest("demo"), "demo").is_ok());
        assert!(validate(&manifest("demo"), "other").is_err());
        let mut m = manifest("demo");
        m.permissions.push("fs.write".into());
        assert!(validate(&m, "demo")
            .unwrap_err()
            .contains("unknown permission"));
        let mut m = manifest("demo");
        m.commands.push(PluginCommand {
            id: "go".into(),
            title: "Go".into(),
            send: Some("ls\r".into()),
        });
        assert!(validate(&m, "demo").unwrap_err().contains("terminal.send"));
        let mut m = manifest("demo");
        m.panel = Some("../../evil.html".into());
        assert!(validate(&m, "demo").is_err());
    }

    #[test]
    fn templates_produce_valid_plugins() {
        for t in TEMPLATES {
            let (_, body) = t.files.iter().find(|(f, _)| *f == "plugin.json").unwrap();
            let text = body
                .replace("{{ID}}", "my-plugin")
                .replace("{{NAME}}", "My plugin");
            let m: Manifest =
                serde_json::from_str(&text).unwrap_or_else(|e| panic!("{}: {e}", t.id));
            validate(&m, "my-plugin").unwrap_or_else(|e| panic!("{}: {e}", t.id));
            assert_eq!(m.permissions, t.permissions, "{}", t.id);
            if let Some(p) = &m.panel {
                assert!(t.files.iter().any(|(f, _)| f == p), "{}", t.id);
            }
        }
    }

    #[test]
    fn serving_is_confined() {
        let tmp = std::env::temp_dir().join(format!("qubit-plugins-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&tmp);
        let dir = plugins_dir(&tmp).join("demo");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            dir.join("plugin.json"),
            serde_json::to_string(&manifest("demo")).unwrap(),
        )
        .unwrap();
        std::fs::write(dir.join("index.html"), "<p>hi</p>").unwrap();
        std::fs::write(tmp.join("secret.txt"), "secret").unwrap();
        // Disabled plugins are not served.
        assert_eq!(serve(&tmp, "/demo/index.html").0, StatusCode::FORBIDDEN);
        let mut st = StateFile::default();
        st.plugins.insert(
            "demo".into(),
            Grant {
                enabled: true,
                granted: vec!["notify".into()],
            },
        );
        save_state(&tmp, &st).unwrap();
        assert_eq!(serve(&tmp, "/demo/index.html").0, StatusCode::OK);
        assert_eq!(
            serve(&tmp, "/demo/index.html").1,
            "text/html; charset=utf-8"
        );
        assert_eq!(serve(&tmp, "/demo/qubit-sdk.js").0, StatusCode::OK);
        assert_eq!(
            serve(&tmp, "/demo/../../secret.txt").0,
            StatusCode::NOT_FOUND
        );
        assert_eq!(
            serve(&tmp, "/demo/%2e%2e/%2e%2e/secret.txt").0,
            StatusCode::NOT_FOUND
        );
        assert_eq!(serve(&tmp, "/demo/plugin.json").0, StatusCode::NOT_FOUND);
        // More permissions in the manifest switch the plugin off until approved.
        let mut m = manifest("demo");
        m.permissions.push("storage".into());
        std::fs::write(dir.join("plugin.json"), serde_json::to_string(&m).unwrap()).unwrap();
        assert_eq!(serve(&tmp, "/demo/index.html").0, StatusCode::FORBIDDEN);
        let p = info(&tmp, "demo", &load_state(&tmp));
        assert!(p.needs_consent && !p.enabled);
        let _ = std::fs::remove_dir_all(&tmp);
    }
}
