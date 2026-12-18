//! Local file browser for local and WSL tabs: Windows drives, the home
//! folder, and WSL distributions through `\\wsl.localhost\<distro>`.
//! Paths use forward slashes (Windows accepts them), so the frontend can
//! treat local, WSL and SFTP paths the same way.

use crate::error::{ApiError, ApiResult};
use serde::Serialize;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalEntry {
    pub name: String,
    pub path: String,
    pub kind: &'static str,
    pub size: u64,
    pub mode: Option<u32>,
    pub mtime: Option<u64>,
    pub uid: Option<u32>,
    pub gid: Option<u32>,
    pub owner: Option<String>,
    pub group: Option<String>,
    pub hidden: bool,
}

fn io(e: std::io::Error) -> ApiError {
    let code = match e.kind() {
        std::io::ErrorKind::NotFound => "notFound",
        std::io::ErrorKind::PermissionDenied => "denied",
        _ => "io",
    };
    ApiError::new(code, e.to_string())
}

pub fn norm(p: &str) -> String {
    let s = p.replace('\\', "/");
    // "C:" alone means the drive's current folder on Windows; use its root.
    if s.len() == 2 && s.ends_with(':') {
        return format!("{s}/");
    }
    s
}

fn checked(p: &str) -> ApiResult<PathBuf> {
    let p = p.trim();
    if p.is_empty() || p.contains('\0') {
        return Err(ApiError::invalid("empty path"));
    }
    Ok(PathBuf::from(norm(p)))
}

fn join(dir: &str, name: &str) -> String {
    if dir.ends_with('/') {
        format!("{dir}{name}")
    } else {
        format!("{dir}/{name}")
    }
}

#[cfg(windows)]
fn hidden_attr(md: &std::fs::Metadata) -> bool {
    use std::os::windows::fs::MetadataExt;
    md.file_attributes() & 0x2 != 0
}
#[cfg(not(windows))]
fn hidden_attr(_: &std::fs::Metadata) -> bool {
    false
}
#[cfg(unix)]
fn unix_mode(md: &std::fs::Metadata) -> Option<u32> {
    use std::os::unix::fs::PermissionsExt;
    Some(md.permissions().mode() & 0o7777)
}
#[cfg(not(unix))]
fn unix_mode(_: &std::fs::Metadata) -> Option<u32> {
    None
}

pub fn list(dir: &str) -> ApiResult<Vec<LocalEntry>> {
    let base = norm(dir);
    let mut out = Vec::new();
    for e in std::fs::read_dir(checked(&base)?).map_err(io)?.flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        let ft = e.file_type().ok();
        let symlink = ft.is_some_and(|t| t.is_symlink());
        // Follow links for size and kind, like a file manager does.
        let md = std::fs::metadata(e.path()).or_else(|_| e.metadata()).ok();
        let kind = match (&md, symlink) {
            (Some(m), _) if m.is_dir() => "dir",
            (_, true) => "symlink",
            (Some(m), _) if m.is_file() => "file",
            _ => "other",
        };
        out.push(LocalEntry {
            path: join(&base, &name),
            hidden: name.starts_with('.') || md.as_ref().is_some_and(hidden_attr),
            size: md.as_ref().map(|m| m.len()).unwrap_or(0),
            mode: md.as_ref().and_then(unix_mode),
            mtime: md
                .as_ref()
                .and_then(|m| m.modified().ok())
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_secs()),
            uid: None,
            gid: None,
            owner: None,
            group: None,
            kind,
            name,
        });
    }
    out.sort_by(|a, b| {
        (a.kind != "dir")
            .cmp(&(b.kind != "dir"))
            .then(a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    Ok(out)
}

/// Windows drive roots that exist ("C:/", "D:/" …); "/" elsewhere.
pub fn drives() -> Vec<String> {
    if cfg!(windows) {
        (b'A'..=b'Z')
            .map(|c| format!("{}:/", c as char))
            .filter(|d| Path::new(d).exists())
            .collect()
    } else {
        vec!["/".into()]
    }
}

#[tauri::command]
pub async fn local_fs_list(path: String) -> ApiResult<Vec<LocalEntry>> {
    tokio::task::spawn_blocking(move || list(&path))
        .await
        .map_err(|e| ApiError::new("io", e.to_string()))?
}

#[tauri::command]
pub fn local_fs_drives() -> Vec<String> {
    drives()
}

/// The starting folder: the user's home, or for a WSL tab the distro user's
/// home seen from Windows (`//wsl.localhost/<distro>/home/<user>`).
#[tauri::command]
pub async fn local_fs_home(wsl: Option<String>) -> ApiResult<String> {
    if let Some(distro) = wsl.filter(|d| !d.is_empty()) {
        if !distro
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c))
        {
            return Err(ApiError::invalid("invalid distribution name"));
        }
        let mut c = tokio::process::Command::new("wsl.exe");
        c.args(["-d", &distro, "-e", "sh", "-c", "printf %s \"$HOME\""])
            .stdin(std::process::Stdio::null())
            .kill_on_drop(true);
        #[cfg(windows)]
        c.creation_flags(0x0800_0000);
        let home = match tokio::time::timeout(std::time::Duration::from_secs(20), c.output()).await
        {
            Ok(Ok(o)) if o.status.success() => {
                String::from_utf8_lossy(&o.stdout).trim().to_string()
            }
            _ => String::new(),
        };
        let home = if home.starts_with('/') {
            home
        } else {
            "/".into()
        };
        for root in ["//wsl.localhost", "//wsl$"] {
            let p = format!("{root}/{distro}{home}");
            if Path::new(&p).exists() {
                return Ok(p.trim_end_matches('/').to_string());
            }
        }
        return Err(ApiError::new("notFound", format!("cannot reach {distro} files through \\\\wsl.localhost; is the distribution running?")));
    }
    let home = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" })
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(if cfg!(windows) { "C:/" } else { "/" }));
    Ok(norm(&home.display().to_string()))
}

#[tauri::command]
pub async fn local_fs_mkdir(path: String) -> ApiResult<()> {
    tokio::fs::create_dir(checked(&path)?).await.map_err(io)
}

#[tauri::command]
pub async fn local_fs_rename(from: String, to: String) -> ApiResult<()> {
    let to = checked(&to)?;
    if to.exists() {
        return Err(ApiError::new(
            "exists",
            "a file with that name already exists",
        ));
    }
    tokio::fs::rename(checked(&from)?, to).await.map_err(io)
}

#[tauri::command]
pub async fn local_fs_remove(path: String) -> ApiResult<()> {
    let p = checked(&path)?;
    let md = tokio::fs::symlink_metadata(&p).await.map_err(io)?;
    if md.is_dir() {
        if p.parent().is_none() {
            return Err(ApiError::invalid("refusing to delete a drive root"));
        }
        tokio::fs::remove_dir_all(p).await.map_err(io)
    } else {
        tokio::fs::remove_file(p).await.map_err(io)
    }
}

const MAX_TEXT: u64 = 5 * 1024 * 1024;

#[tauri::command]
pub async fn local_fs_read_text(path: String) -> ApiResult<String> {
    let p = checked(&path)?;
    let md = tokio::fs::metadata(&p).await.map_err(io)?;
    if md.len() > MAX_TEXT {
        return Err(ApiError::invalid("the file is larger than 5 MB"));
    }
    let bytes = tokio::fs::read(p).await.map_err(io)?;
    String::from_utf8(bytes).map_err(|_| ApiError::invalid("not a UTF-8 text file"))
}

#[tauri::command]
pub async fn local_fs_write_text(path: String, content: String) -> ApiResult<()> {
    tokio::fs::write(checked(&path)?, content).await.map_err(io)
}

/// Copy a file (the local equivalent of upload and download).
#[tauri::command]
pub async fn local_fs_copy(from: String, to: String) -> ApiResult<u64> {
    tokio::fs::copy(checked(&from)?, checked(&to)?)
        .await
        .map_err(io)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn lists_and_normalises() {
        assert_eq!(norm("C:"), "C:/");
        assert_eq!(
            norm(r"\\wsl.localhost\Ubuntu\home"),
            "//wsl.localhost/Ubuntu/home"
        );
        let dir = std::env::temp_dir().join(format!("qubit-lfs-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("sub")).unwrap();
        std::fs::write(dir.join("b.txt"), "hi").unwrap();
        std::fs::write(dir.join(".hidden"), "").unwrap();
        let l = list(&dir.display().to_string()).unwrap();
        assert_eq!(l[0].name, "sub");
        assert_eq!(l[0].kind, "dir");
        assert!(l
            .iter()
            .any(|e| e.name == "b.txt" && e.size == 2 && !e.path.contains('\\')));
        assert!(l.iter().any(|e| e.name == ".hidden" && e.hidden));
        let _ = std::fs::remove_dir_all(dir);
        assert!(!drives().is_empty());
    }
}
