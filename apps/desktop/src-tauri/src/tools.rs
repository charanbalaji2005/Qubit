//! Tunnels, network diagnostics and local runtime commands.

use crate::error::{ApiError, ApiResult};
use crate::state::{lock, AppState, RunningTunnel};
use crate::term::{connect_profile, Credentials};
use qubit_net as net;
use qubit_runtime::{self as runtime, Engine};
use qubit_ssh::tunnel::{self, TunnelStatsSnapshot};
use qubit_store::TunnelSpec;
use serde::Serialize;
use std::time::Duration;
use tauri::{AppHandle, State};

// ---- tunnels -----------------------------------------------------------------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TunnelView {
    #[serde(flatten)]
    pub spec: TunnelSpec,
    pub running: bool,
    pub bound: Option<String>,
    pub stats: Option<TunnelStatsSnapshot>,
    pub started_at: Option<i64>,
    pub public_bind: bool,
}

#[tauri::command]
pub fn tunnels_list(state: State<'_, AppState>) -> ApiResult<Vec<TunnelView>> {
    let specs = state.store.list_tunnels()?;
    let mut running = lock(&state.tunnels);
    // Drop tunnels whose SSH connection died.
    running.retain(|_, t| !t.client.is_closed() && !t.handle.is_stopped());
    Ok(specs
        .into_iter()
        .map(|spec| {
            let r = running.get(&spec.id);
            TunnelView {
                public_bind: spec.is_public_bind(),
                running: r.is_some(),
                bound: r.map(|t| t.handle.bound.to_string()),
                stats: r.map(|t| t.handle.stats.snapshot()),
                started_at: r.map(|t| t.started_at),
                spec,
            }
        })
        .collect())
}

#[tauri::command]
pub fn tunnel_save(state: State<'_, AppState>, tunnel: TunnelSpec) -> ApiResult<TunnelSpec> {
    state
        .store
        .get_connection(&tunnel.connection_id)
        .map_err(|_| ApiError::invalid("choose a saved connection"))?;
    Ok(state.store.save_tunnel(tunnel)?)
}

#[tauri::command]
pub fn tunnel_delete(state: State<'_, AppState>, id: String) -> ApiResult<()> {
    if let Some(t) = lock(&state.tunnels).remove(&id) {
        t.handle.stop();
    }
    Ok(state.store.delete_tunnel(&id)?)
}

#[tauri::command]
pub async fn tunnel_start(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    credentials: Option<Credentials>,
) -> ApiResult<()> {
    if lock(&state.tunnels).contains_key(&id) {
        return Ok(());
    }
    let spec = state.store.get_tunnel(&id)?;
    let profile = state.store.get_connection(&spec.connection_id)?;
    let client = connect_profile(&app, &state, &profile, &credentials.unwrap_or_default()).await?;
    let host = if spec.bind_host == "localhost" {
        "127.0.0.1"
    } else {
        spec.bind_host.as_str()
    };
    let bind: std::net::SocketAddr = format!("{}:{}", host, spec.bind_port)
        .parse()
        .or_else(|_| format!("[{}]:{}", host, spec.bind_port).parse())
        .map_err(|_| ApiError::invalid("invalid bind address"))?;
    let handle = match spec.kind.as_str() {
        "local" => {
            tunnel::local_forward(
                client.clone(),
                bind,
                spec.dest_host.clone().unwrap_or_default(),
                spec.dest_port.unwrap_or(0),
            )
            .await?
        }
        "dynamic" => tunnel::socks_proxy(client.clone(), bind).await?,
        _ => return Err(ApiError::invalid("unknown tunnel kind")),
    };
    state.store.audit(
        "tunnel.start",
        &spec.name,
        &format!("{} on {}", spec.kind, handle.bound),
    );
    lock(&state.tunnels).insert(
        id,
        RunningTunnel {
            handle,
            client,
            started_at: qubit_store::now(),
        },
    );
    Ok(())
}

#[tauri::command]
pub async fn tunnel_stop(state: State<'_, AppState>, id: String) -> ApiResult<()> {
    let t = lock(&state.tunnels).remove(&id);
    if let Some(t) = t {
        t.handle.stop();
        t.client.disconnect().await;
    }
    Ok(())
}

// ---- network tools -------------------------------------------------------------

#[tauri::command]
pub async fn net_ping(host: String, port: u16, count: u32) -> net::PingSummary {
    net::tcp_ping(&host, port, count.clamp(1, 20), Duration::from_secs(3)).await
}

#[tauri::command]
pub async fn net_dns(name: String, record_type: String) -> ApiResult<Vec<net::DnsAnswer>> {
    Ok(net::dns_lookup(&name, &record_type).await?)
}

#[tauri::command]
pub async fn net_reverse(ip: String) -> ApiResult<Vec<String>> {
    Ok(net::reverse_lookup(&ip).await?)
}

#[tauri::command]
pub async fn net_ports(
    state: State<'_, AppState>,
    host: String,
    ports: String,
    authorized: bool,
) -> ApiResult<Vec<net::PortResult>> {
    if !authorized {
        return Err(ApiError::new(
            "notAuthorized",
            "Confirm that you own or are authorized to test this host before checking ports.",
        ));
    }
    let list = net::parse_ports(&ports)?;
    state.store.audit("net.portcheck", &host, &ports);
    Ok(net::check_ports(&host, &list, Duration::from_millis(1500)).await?)
}

#[tauri::command]
pub fn net_subnet(input: String) -> ApiResult<net::SubnetInfo> {
    Ok(net::subnet_info(&input)?)
}

#[tauri::command]
pub async fn net_doctor(host: String, port: u16) -> Vec<net::DoctorStep> {
    net::ssh_doctor(&host, port, Duration::from_secs(6)).await
}

#[tauri::command]
pub fn net_interfaces(state: State<'_, AppState>) -> Vec<runtime::InterfaceInfo> {
    lock(&state.local_monitor).interfaces()
}

// ---- local runtimes ----------------------------------------------------------

#[tauri::command]
pub async fn runtime_detect() -> runtime::RuntimeReport {
    runtime::detect().await
}

#[tauri::command]
pub fn distro_catalog() -> &'static [runtime::Distro] {
    runtime::CATALOG
}

#[tauri::command]
pub async fn containers_list(engine: String) -> ApiResult<Vec<runtime::ContainerInfo>> {
    let e = Engine::parse(&engine)
        .ok_or_else(|| ApiError::invalid("engine must be docker or podman"))?;
    Ok(runtime::list_containers(e).await?)
}

#[tauri::command]
pub async fn linux_env_stop(engine: String, distro_id: String) -> ApiResult<()> {
    let e = Engine::parse(&engine).ok_or_else(|| ApiError::invalid("bad engine"))?;
    Ok(runtime::linux_env::stop(e, &distro_id).await?)
}

#[tauri::command]
pub async fn linux_env_remove(
    state: State<'_, AppState>,
    engine: String,
    distro_id: String,
    delete_home: bool,
) -> ApiResult<()> {
    let e = Engine::parse(&engine).ok_or_else(|| ApiError::invalid("bad engine"))?;
    runtime::linux_env::remove(e, &distro_id, delete_home).await?;
    state.store.audit(
        "linux.remove",
        &distro_id,
        if delete_home {
            "including home volume"
        } else {
            "kept home volume"
        },
    );
    Ok(())
}

#[tauri::command]
pub async fn container_action(
    state: State<'_, AppState>,
    engine: String,
    container: String,
    action: String,
) -> ApiResult<()> {
    let e = Engine::parse(&engine).ok_or_else(|| ApiError::invalid("bad engine"))?;
    runtime::container_action(e, &container, &action).await?;
    state
        .store
        .audit(&format!("container.{action}"), &container, &engine);
    Ok(())
}

#[tauri::command]
pub fn system_summary(state: State<'_, AppState>) -> serde_json::Value {
    let s = runtime::system_summary();
    let tunnels = lock(&state.tunnels).len();
    let mut v = serde_json::to_value(s).unwrap_or_default();
    v["activeTunnels"] = serde_json::json!(tunnels);
    v
}

/// Open an RDP or VNC session in the system's native client.
#[tauri::command]
pub fn remote_desktop_launch(
    state: State<'_, AppState>,
    protocol: String,
    host: String,
    port: Option<u16>,
    username: Option<String>,
) -> ApiResult<runtime::remote_desktop::LaunchCommand> {
    use runtime::remote_desktop::{launch, Protocol};
    let proto = Protocol::parse(&protocol)
        .ok_or_else(|| ApiError::invalid("protocol must be rdp or vnc"))?;
    if !qubit_core::is_valid_host(&host) {
        return Err(ApiError::invalid(format!("'{host}' is not a valid host")));
    }
    if let Some(u) = &username {
        if u.chars()
            .any(|c| c.is_whitespace() || c == '&' || c == '@' || c == '/')
        {
            return Err(ApiError::invalid("invalid user name"));
        }
    }
    let port = port.filter(|p| *p > 0).unwrap_or(proto.default_port());
    let cmd = launch(proto, &host, port, username.as_deref())?;
    state.store.audit(
        &format!("{protocol}.launch"),
        &format!("{host}:{port}"),
        &cmd.client,
    );
    Ok(cmd)
}
