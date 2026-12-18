//! Discovery of local shells available on this machine.

use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ShellKind {
    PowerShell,
    Pwsh,
    Cmd,
    GitBash,
    Wsl,
    Bash,
    Zsh,
    Fish,
    Nushell,
    Sh,
    Other,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShellInfo {
    pub id: String,
    pub name: String,
    pub kind: ShellKind,
    pub program: String,
    pub args: Vec<String>,
    pub is_default: bool,
}

fn kind_for(path: &str) -> ShellKind {
    // Split on both separators so Windows paths classify correctly everywhere.
    let file = path
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or(path)
        .to_ascii_lowercase();
    let base = file.strip_suffix(".exe").unwrap_or(&file).to_string();
    match base.as_str() {
        "bash" => ShellKind::Bash,
        "zsh" => ShellKind::Zsh,
        "fish" => ShellKind::Fish,
        "nu" => ShellKind::Nushell,
        "sh" | "dash" | "ash" => ShellKind::Sh,
        "pwsh" => ShellKind::Pwsh,
        "powershell" => ShellKind::PowerShell,
        "cmd" => ShellKind::Cmd,
        _ => ShellKind::Other,
    }
}

fn pretty(kind: ShellKind, program: &str) -> String {
    match kind {
        ShellKind::PowerShell => "Windows PowerShell".into(),
        ShellKind::Pwsh => "PowerShell".into(),
        ShellKind::Cmd => "Command Prompt".into(),
        ShellKind::GitBash => "Git Bash".into(),
        ShellKind::Wsl => "WSL".into(),
        ShellKind::Bash => "Bash".into(),
        ShellKind::Zsh => "Zsh".into(),
        ShellKind::Fish => "Fish".into(),
        ShellKind::Nushell => "Nushell".into(),
        ShellKind::Sh => std::path::Path::new(program)
            .file_name()
            .map(|f| f.to_string_lossy().into_owned())
            .unwrap_or_else(|| "sh".into()),
        ShellKind::Other => program.to_string(),
    }
}

fn push(
    out: &mut Vec<ShellInfo>,
    program: String,
    args: Vec<String>,
    kind: Option<ShellKind>,
    is_default: bool,
) {
    if out.iter().any(|s| s.program == program && s.args == args) {
        return;
    }
    let kind = kind.unwrap_or_else(|| kind_for(&program));
    out.push(ShellInfo {
        id: format!("shell:{}", program),
        name: pretty(kind, &program),
        kind,
        program,
        args,
        is_default,
    });
}

/// List shells that actually exist on this machine. The first entry with
/// `is_default` is the user's login shell (Unix) or PowerShell (Windows).
pub fn discover_shells() -> Vec<ShellInfo> {
    let mut out: Vec<ShellInfo> = Vec::new();
    if cfg!(windows) {
        if let Ok(p) = which::which("pwsh.exe") {
            push(
                &mut out,
                p.to_string_lossy().into_owned(),
                vec!["-NoLogo".into()],
                Some(ShellKind::Pwsh),
                true,
            );
        }
        if let Ok(p) = which::which("powershell.exe") {
            let first = out.is_empty();
            push(
                &mut out,
                p.to_string_lossy().into_owned(),
                vec!["-NoLogo".into()],
                Some(ShellKind::PowerShell),
                first,
            );
        }
        if let Ok(p) = which::which("cmd.exe") {
            push(
                &mut out,
                p.to_string_lossy().into_owned(),
                vec![],
                Some(ShellKind::Cmd),
                false,
            );
        }
        for candidate in [
            r"C:\Program Files\Git\bin\bash.exe",
            r"C:\Program Files (x86)\Git\bin\bash.exe",
        ] {
            if std::path::Path::new(candidate).exists() {
                push(
                    &mut out,
                    candidate.into(),
                    vec!["--login".into(), "-i".into()],
                    Some(ShellKind::GitBash),
                    false,
                );
                break;
            }
        }
        if let Ok(p) = which::which("nu.exe") {
            push(
                &mut out,
                p.to_string_lossy().into_owned(),
                vec![],
                Some(ShellKind::Nushell),
                false,
            );
        }
    } else {
        let login = std::env::var("SHELL")
            .ok()
            .filter(|s| std::path::Path::new(s).exists());
        if let Some(sh) = &login {
            push(&mut out, sh.clone(), vec!["-l".into()], None, true);
        }
        let listed = std::fs::read_to_string("/etc/shells").unwrap_or_default();
        for line in listed.lines().map(str::trim) {
            if line.is_empty() || line.starts_with('#') || !std::path::Path::new(line).exists() {
                continue;
            }
            // Skip non-interactive helpers and restricted shells sometimes listed in /etc/shells.
            if line.ends_with("nologin")
                || line.ends_with("false")
                || line.ends_with("rbash")
                || line.contains("tmux")
                || line.contains("screen")
            {
                continue;
            }
            // /bin is often a symlink to /usr/bin, and /bin/sh to dash: dedupe by real path.
            let real = std::fs::canonicalize(line)
                .map(|p| p.to_string_lossy().into_owned())
                .unwrap_or_else(|_| line.to_string());
            if out.iter().any(|s| {
                std::fs::canonicalize(&s.program)
                    .map(|p| p.to_string_lossy().into_owned())
                    .unwrap_or_else(|_| s.program.clone())
                    == real
            }) {
                continue;
            }
            // De-duplicate /bin vs /usr/bin variants of the same shell.
            let k = kind_for(line);
            if k != ShellKind::Other && out.iter().any(|s| s.kind == k && s.name == pretty(k, line))
            {
                continue;
            }
            push(&mut out, line.to_string(), vec!["-l".into()], None, false);
        }
        for extra in ["nu", "fish", "zsh", "bash"] {
            if let Ok(p) = which::which(extra) {
                let p = p.to_string_lossy().into_owned();
                let k = kind_for(&p);
                if !out.iter().any(|s| s.kind == k) {
                    push(&mut out, p, vec!["-l".into()], None, false);
                }
            }
        }
        if out.is_empty() {
            push(&mut out, "/bin/sh".into(), vec![], None, true);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn kinds() {
        assert_eq!(kind_for("/usr/bin/zsh"), ShellKind::Zsh);
        assert_eq!(kind_for(r"C:\Windows\System32\cmd.exe"), ShellKind::Cmd);
        assert_eq!(kind_for("/usr/bin/dash"), ShellKind::Sh);
    }

    #[test]
    fn discovers_at_least_one_shell() {
        let shells = discover_shells();
        assert!(!shells.is_empty());
        assert!(shells.iter().any(|s| s.is_default));
    }
}
