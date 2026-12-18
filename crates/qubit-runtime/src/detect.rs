use crate::run;
use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Engine {
    Docker,
    Podman,
}

impl Engine {
    /// ConPTY's PATH search tries the literal filename first. Docker Desktop
    /// ships a Unix script named "docker" alongside the Windows executable.
    pub fn executable(self) -> &'static str {
        match self {
            Engine::Docker if cfg!(windows) => "docker.exe",
            Engine::Podman if cfg!(windows) => "podman.exe",
            _ => self.program(),
        }
    }

    pub fn program(self) -> &'static str {
        match self {
            Engine::Docker => "docker",
            Engine::Podman => "podman",
        }
    }
    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "docker" => Some(Engine::Docker),
            "podman" => Some(Engine::Podman),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineStatus {
    pub engine: Engine,
    pub installed: bool,
    pub running: bool,
    pub version: Option<String>,
    pub detail: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WslDistro {
    pub name: String,
    pub state: String,
    pub version: u8,
    pub is_default: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WslStatus {
    pub available: bool,
    pub distros: Vec<WslDistro>,
    pub detail: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ContainerInfo {
    pub id: String,
    pub name: String,
    pub image: String,
    pub state: String,
    pub status: String,
    pub engine: Engine,
    pub managed: bool,
    pub distro: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeReport {
    pub os: String,
    pub os_version: Option<String>,
    pub arch: String,
    pub cpu_count: usize,
    pub total_memory_bytes: u64,
    pub wsl: Option<WslStatus>,
    pub engines: Vec<EngineStatus>,
    pub recommended: Option<String>,
}

/// `wsl.exe` writes UTF-16LE; decode it (falling back to UTF-8).
pub fn decode_wsl(bytes: &[u8]) -> String {
    if bytes.len() >= 2
        && bytes.len().is_multiple_of(2)
        && bytes.iter().skip(1).step_by(2).filter(|&&b| b == 0).count() * 2 >= bytes.len() / 2
    {
        let u: Vec<u16> = bytes
            .as_chunks::<2>()
            .0
            .iter()
            .copied()
            .map(u16::from_le_bytes)
            .collect();
        String::from_utf16_lossy(&u)
            .trim_start_matches('\u{feff}')
            .to_string()
    } else {
        String::from_utf8_lossy(bytes).into_owned()
    }
}

/// Parse `wsl -l -v`:
/// ```text
///   NAME            STATE           VERSION
/// * Ubuntu          Running         2
///   docker-desktop  Stopped         2
/// ```
pub fn parse_wsl_list(text: &str) -> Vec<WslDistro> {
    text.lines()
        .skip_while(|l| !l.contains("NAME"))
        .skip(1)
        .filter_map(|l| {
            let l = l.trim_end_matches('\r');
            let is_default = l.trim_start().starts_with('*');
            let cols: Vec<&str> = l
                .trim_start()
                .trim_start_matches('*')
                .split_whitespace()
                .collect();
            if cols.len() < 3 {
                return None;
            }
            let version = cols[cols.len() - 1].parse().ok()?;
            let state = cols[cols.len() - 2].to_string();
            let name = cols[..cols.len() - 2].join(" ");
            Some(WslDistro {
                name,
                state,
                version,
                is_default,
            })
        })
        .collect()
}

/// Parse `wsl -l -o` (online distributions) into (name, friendly name).
pub fn parse_wsl_online(text: &str) -> Vec<(String, String)> {
    text.lines()
        .skip_while(|l| !l.trim_start().starts_with("NAME"))
        .skip(1)
        .filter_map(|l| {
            let l = l.trim();
            let (name, friendly) = l.split_once(char::is_whitespace)?;
            Some((name.trim().to_string(), friendly.trim().to_string()))
        })
        .collect()
}

async fn engine_status(engine: Engine) -> EngineStatus {
    let program = engine.executable();
    if which::which(program).is_err() {
        return EngineStatus {
            engine,
            installed: false,
            running: false,
            version: None,
            detail: None,
        };
    }
    let fmt = match engine {
        Engine::Docker => "{{.Server.Version}}",
        Engine::Podman => "{{.Version}}",
    };
    match run(program, &["version", "--format", fmt], 8).await {
        Some((true, out, _)) => {
            let v = String::from_utf8_lossy(&out).trim().to_string();
            EngineStatus {
                engine,
                installed: true,
                running: !v.is_empty(),
                version: Some(v).filter(|v| !v.is_empty()),
                detail: None,
            }
        }
        Some((false, _, err)) => {
            let low = err.to_ascii_lowercase();
            let detail =
                if low.contains("connect") || low.contains("daemon") || low.contains("socket") {
                    "Installed, but the engine isn't running".to_string()
                } else {
                    err.lines()
                        .last()
                        .unwrap_or("the engine is not running")
                        .chars()
                        .take(120)
                        .collect()
                };
            EngineStatus {
                engine,
                installed: true,
                running: false,
                version: None,
                detail: Some(detail),
            }
        }
        None => EngineStatus {
            engine,
            installed: true,
            running: false,
            version: None,
            detail: Some("timed out talking to the engine".into()),
        },
    }
}

async fn wsl_status() -> Option<WslStatus> {
    if !cfg!(windows) {
        return None;
    }
    if which::which("wsl.exe").is_err() {
        return Some(WslStatus {
            available: false,
            distros: vec![],
            detail: Some("WSL is not installed".into()),
        });
    }
    match run("wsl.exe", &["-l", "-v"], 10).await {
        Some((ok, out, _)) => {
            let text = decode_wsl(&out);
            let distros = parse_wsl_list(&text);
            Some(WslStatus {
                available: ok || !distros.is_empty(),
                detail: if distros.is_empty() {
                    Some(text.lines().next().unwrap_or("").trim().to_string())
                        .filter(|s| !s.is_empty())
                } else {
                    None
                },
                distros,
            })
        }
        None => Some(WslStatus {
            available: false,
            distros: vec![],
            detail: Some("wsl.exe did not respond".into()),
        }),
    }
}

pub async fn detect() -> RuntimeReport {
    let (wsl, docker, podman) = tokio::join!(
        wsl_status(),
        engine_status(Engine::Docker),
        engine_status(Engine::Podman)
    );
    let mut sys = sysinfo::System::new();
    sys.refresh_memory();
    let engines = vec![docker, podman];
    let recommended = if wsl.as_ref().map(|w| w.available).unwrap_or(false) {
        Some("wsl".to_string())
    } else {
        engines
            .iter()
            .find(|e| e.running)
            .map(|e| e.engine.program().to_string())
    };
    RuntimeReport {
        os: std::env::consts::OS.to_string(),
        os_version: sysinfo::System::long_os_version(),
        arch: std::env::consts::ARCH.to_string(),
        cpu_count: std::thread::available_parallelism()
            .map(|n| n.get())
            .unwrap_or(1),
        total_memory_bytes: sys.total_memory(),
        wsl,
        engines,
        recommended,
    }
}

pub(crate) fn parse_ps_json(engine: Engine, text: &str) -> Vec<ContainerInfo> {
    let mut out = Vec::new();
    let mut push = |v: &serde_json::Value| {
        let s = |k: &str| v.get(k).and_then(|x| x.as_str()).unwrap_or("").to_string();
        let names = match v.get("Names") {
            Some(serde_json::Value::Array(a)) => a
                .iter()
                .filter_map(|x| x.as_str())
                .collect::<Vec<_>>()
                .join(","),
            Some(serde_json::Value::String(s)) => s.clone(),
            _ => String::new(),
        };
        let labels = v.get("Labels");
        let label = |k: &str| -> Option<String> {
            match labels {
                Some(serde_json::Value::Object(m)) => {
                    m.get(k).and_then(|x| x.as_str()).map(String::from)
                }
                Some(serde_json::Value::String(s)) => s
                    .split(',')
                    .find_map(|kv| kv.strip_prefix(&format!("{k}=")).map(String::from)),
                _ => None,
            }
        };
        let distro = label("qubit.distro");
        out.push(ContainerInfo {
            id: {
                let id = s("ID");
                if id.is_empty() {
                    s("Id")
                } else {
                    id
                }
            }
            .chars()
            .take(12)
            .collect(),
            name: names,
            image: s("Image"),
            state: s("State").to_lowercase(),
            status: s("Status"),
            engine,
            managed: distro.is_some(),
            distro,
        });
    };
    let trimmed = text.trim();
    if trimmed.starts_with('[') {
        // podman prints a JSON array
        if let Ok(serde_json::Value::Array(a)) = serde_json::from_str::<serde_json::Value>(trimmed)
        {
            a.iter().for_each(&mut push);
        }
    } else {
        for line in trimmed.lines() {
            if let Ok(v) = serde_json::from_str::<serde_json::Value>(line) {
                push(&v);
            }
        }
    }
    out
}

pub async fn list_containers(engine: Engine) -> Result<Vec<ContainerInfo>, String> {
    let args: &[&str] = match engine {
        Engine::Docker => &["ps", "-a", "--no-trunc", "--format", "{{json .}}"],
        Engine::Podman => &["ps", "-a", "--format", "json"],
    };
    match run(engine.executable(), args, 10).await {
        Some((true, out, _)) => Ok(parse_ps_json(engine, &String::from_utf8_lossy(&out))),
        Some((false, _, err)) => Err(err.trim().to_string()),
        None => Err(format!("{} did not respond", engine.program())),
    }
}

/// Start, stop or restart any container (validated name/id).
pub async fn container_action(engine: Engine, container: &str, action: &str) -> Result<(), String> {
    if container.is_empty()
        || container.len() > 128
        || !container
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "_.-".contains(c))
    {
        return Err("invalid container name".into());
    }
    if !matches!(action, "start" | "stop" | "restart") {
        return Err(format!("unsupported action '{action}'"));
    }
    match run(engine.executable(), &[action, container], 60).await {
        Some((true, _, _)) => Ok(()),
        Some((false, _, e)) => Err(e.trim().to_string()),
        None => Err(format!("{} did not respond", engine.program())),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wsl_list() {
        let text = "  NAME                   STATE           VERSION\r\n* Ubuntu-24.04           Running         2\r\n  docker-desktop         Stopped         2\r\n  Legacy                 Stopped         1\r\n";
        let utf16: Vec<u8> = text.encode_utf16().flat_map(|u| u.to_le_bytes()).collect();
        let decoded = decode_wsl(&utf16);
        let v = parse_wsl_list(&decoded);
        assert_eq!(v.len(), 3);
        assert_eq!(
            v[0],
            WslDistro {
                name: "Ubuntu-24.04".into(),
                state: "Running".into(),
                version: 2,
                is_default: true
            }
        );
        assert_eq!(v[2].version, 1);
        assert!(!v[1].is_default);
    }

    #[test]
    fn wsl_online() {
        let t = "The following is a list of valid distributions that can be installed.\nInstall using 'wsl.exe --install <Distro>'.\n\nNAME                            FRIENDLY NAME\nUbuntu                          Ubuntu\nDebian                          Debian GNU/Linux\nkali-linux                      Kali Linux Rolling\n";
        let v = parse_wsl_online(t);
        assert_eq!(v.len(), 3);
        assert_eq!(v[1], ("Debian".into(), "Debian GNU/Linux".into()));
    }

    #[test]
    fn docker_and_podman_ps() {
        let d = r#"{"ID":"0123456789abcdef","Image":"ubuntu:24.04","Names":"qubit-ubuntu","State":"running","Status":"Up 3 minutes","Labels":"qubit.distro=ubuntu,other=x"}
{"ID":"fedcba9876543210","Image":"nginx","Names":"web","State":"exited","Status":"Exited (0)","Labels":""}"#;
        let v = parse_ps_json(Engine::Docker, d);
        assert_eq!(v.len(), 2);
        assert_eq!(v[0].id, "0123456789ab");
        assert_eq!(v[0].distro.as_deref(), Some("ubuntu"));
        assert!(!v[1].managed);
        let p = r#"[{"Id":"aaaabbbbccccdddd","Image":"docker.io/library/alpine:3","Names":["qubit-alpine"],"State":"Exited","Status":"Exited (0) 1 hour ago","Labels":{"qubit.distro":"alpine"}}]"#;
        let v = parse_ps_json(Engine::Podman, p);
        assert_eq!(v[0].name, "qubit-alpine");
        assert_eq!(v[0].state, "exited");
        assert!(v[0].managed);
    }
}
