use serde::Serialize;
use std::time::Instant;
use sysinfo::{Disks, Networks, System};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalMetrics {
    pub cpu_percent: f32,
    pub cpu_count: usize,
    pub mem_total_bytes: u64,
    pub mem_used_bytes: u64,
    pub disk_total_bytes: u64,
    pub disk_used_bytes: u64,
    pub net_rx_bps: Option<f64>,
    pub net_tx_bps: Option<f64>,
    pub uptime_secs: u64,
    pub os: Option<String>,
    pub hostname: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InterfaceInfo {
    pub name: String,
    pub mac: String,
    pub addresses: Vec<String>,
    pub rx_bytes: u64,
    pub tx_bytes: u64,
}

/// Keeps sysinfo state between samples so CPU and network rates are real
/// deltas rather than guesses.
pub struct LocalMonitor {
    sys: System,
    nets: Networks,
    disks: Disks,
    last: Option<Instant>,
}

impl Default for LocalMonitor {
    fn default() -> Self {
        Self::new()
    }
}

impl LocalMonitor {
    pub fn new() -> Self {
        let mut sys = System::new();
        sys.refresh_cpu_usage();
        sys.refresh_memory();
        Self {
            sys,
            nets: Networks::new_with_refreshed_list(),
            disks: Disks::new_with_refreshed_list(),
            last: None,
        }
    }

    pub fn sample(&mut self) -> LocalMetrics {
        self.sys.refresh_cpu_usage();
        self.sys.refresh_memory();
        self.nets.refresh(true);
        self.disks.refresh(true);
        let now = Instant::now();
        let elapsed = self.last.map(|l| now.duration_since(l).as_secs_f64());
        self.last = Some(now);
        let (rx, tx) = self
            .nets
            .iter()
            .filter(|(n, _)| !n.starts_with("lo"))
            .fold((0u64, 0u64), |(r, t), (_, d)| {
                (r + d.received(), t + d.transmitted())
            });
        let rate = |b: u64| elapsed.filter(|e| *e > 0.0).map(|e| b as f64 / e);
        // The disk holding the home directory (or the largest one).
        let home = std::env::var("HOME")
            .or_else(|_| std::env::var("USERPROFILE"))
            .unwrap_or_else(|_| "/".into());
        let disk = self
            .disks
            .iter()
            .filter(|d| std::path::Path::new(&home).starts_with(d.mount_point()))
            .max_by_key(|d| d.mount_point().as_os_str().len())
            .or_else(|| self.disks.iter().max_by_key(|d| d.total_space()));
        LocalMetrics {
            cpu_percent: self.sys.global_cpu_usage(),
            cpu_count: self.sys.cpus().len().max(1),
            mem_total_bytes: self.sys.total_memory(),
            mem_used_bytes: self.sys.used_memory(),
            disk_total_bytes: disk.map(|d| d.total_space()).unwrap_or(0),
            disk_used_bytes: disk
                .map(|d| d.total_space().saturating_sub(d.available_space()))
                .unwrap_or(0),
            net_rx_bps: rate(rx),
            net_tx_bps: rate(tx),
            uptime_secs: System::uptime(),
            os: System::long_os_version(),
            hostname: System::host_name(),
        }
    }

    pub fn interfaces(&mut self) -> Vec<InterfaceInfo> {
        self.nets.refresh(true);
        let mut v: Vec<InterfaceInfo> = self
            .nets
            .iter()
            .map(|(name, d)| InterfaceInfo {
                name: name.clone(),
                mac: d.mac_address().to_string(),
                addresses: d
                    .ip_networks()
                    .iter()
                    .map(|n| format!("{}/{}", n.addr, n.prefix))
                    .collect(),
                rx_bytes: d.total_received(),
                tx_bytes: d.total_transmitted(),
            })
            .collect();
        v.sort_by(|a, b| a.name.cmp(&b.name));
        v
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemSummary {
    pub os: Option<String>,
    pub kernel: Option<String>,
    pub hostname: Option<String>,
    pub username: Option<String>,
    pub uptime_secs: u64,
    pub cpu_count: usize,
    pub mem_total_bytes: u64,
    /// An SSH agent is reachable (`SSH_AUTH_SOCK`, or the Windows OpenSSH agent pipe).
    pub ssh_agent: bool,
    /// `DISPLAY` from the environment, if set.
    pub display: Option<String>,
    /// Something accepts X11 connections on display 0 (TCP port 6000 on this computer).
    pub x_server: bool,
}

/// Facts about this computer for the session banner. All values are read
/// from the system; unknown ones are `None`.
pub fn system_summary() -> SystemSummary {
    let mut sys = System::new();
    sys.refresh_memory();
    SystemSummary {
        os: System::long_os_version(),
        kernel: System::kernel_version(),
        hostname: System::host_name(),
        username: std::env::var("USER")
            .or_else(|_| std::env::var("USERNAME"))
            .ok(),
        uptime_secs: System::uptime(),
        cpu_count: std::thread::available_parallelism()
            .map(|n| n.get())
            .unwrap_or(1),
        mem_total_bytes: sys.total_memory(),
        ssh_agent: ssh_agent_available(),
        display: std::env::var("DISPLAY")
            .ok()
            .filter(|d| !d.trim().is_empty()),
        x_server: x_server_listening(),
    }
}

fn ssh_agent_available() -> bool {
    if let Some(sock) = std::env::var_os("SSH_AUTH_SOCK") {
        if std::path::Path::new(&sock).exists() {
            return true;
        }
    }
    windows_agent_pipe()
}

/// Lists named pipes instead of opening the agent pipe, so the check never
/// takes a connection from the agent.
#[cfg(windows)]
fn windows_agent_pipe() -> bool {
    std::fs::read_dir(r"\\.\pipe\")
        .map(|dir| {
            dir.flatten()
                .any(|e| e.file_name().eq_ignore_ascii_case("openssh-ssh-agent"))
        })
        .unwrap_or(false)
}

#[cfg(not(windows))]
fn windows_agent_pipe() -> bool {
    false
}

/// Loopback connects are refused at once when nothing listens, so the short
/// timeout only matters if a firewall silently drops the packet.
fn x_server_listening() -> bool {
    let addr = std::net::SocketAddr::from(([127, 0, 0, 1], 6000));
    std::net::TcpStream::connect_timeout(&addr, std::time::Duration::from_millis(150)).is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn samples_are_real_and_rates_need_two_samples() {
        let mut m = LocalMonitor::new();
        let a = m.sample();
        assert!(a.mem_total_bytes > 0);
        assert!(a.net_rx_bps.is_none());
        std::thread::sleep(std::time::Duration::from_millis(250));
        let b = m.sample();
        assert!(b.net_rx_bps.is_some());
        assert!((0.0..=100.0).contains(&b.cpu_percent));
        assert!(!m.interfaces().is_empty());
    }
}
