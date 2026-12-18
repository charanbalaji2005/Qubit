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
        let (disk_total_bytes, disk_used_bytes) = self.disk_usage();
        LocalMetrics {
            cpu_percent: self.sys.global_cpu_usage(),
            cpu_count: self.sys.cpus().len().max(1),
            mem_total_bytes: self.sys.total_memory(),
            mem_used_bytes: self.sys.used_memory(),
            disk_total_bytes,
            disk_used_bytes,
            net_rx_bps: rate(rx),
            net_tx_bps: rate(tx),
            uptime_secs: System::uptime(),
            os: System::long_os_version(),
            hostname: System::host_name(),
        }
    }

    /// Total and used bytes of the system disk: the Windows system drive
    /// (normally C:), elsewhere the disk holding the home directory.
    fn disk_usage(&self) -> (u64, u64) {
        #[cfg(windows)]
        if let Some(v) = windows_system_drive_usage() {
            return v;
        }
        let home = if cfg!(windows) {
            std::env::var("SystemDrive")
                .map(|d| format!("{d}\\"))
                .or_else(|_| std::env::var("USERPROFILE"))
        } else {
            std::env::var("HOME")
        }
        .unwrap_or_else(|_| {
            if cfg!(windows) {
                "C:\\".into()
            } else {
                "/".into()
            }
        });
        let home = std::path::Path::new(&home);
        let disk = self
            .disks
            .iter()
            .filter(|d| d.total_space() > 0 && home.starts_with(d.mount_point()))
            .max_by_key(|d| d.mount_point().as_os_str().len())
            .or_else(|| self.disks.iter().max_by_key(|d| d.total_space()));
        disk.map(|d| {
            (
                d.total_space(),
                d.total_space().saturating_sub(d.available_space()),
            )
        })
        .unwrap_or((0, 0))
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

/// Asks Windows directly for the size of the system drive, which works even
/// when volume enumeration skips it (no access to the volume device, BitLocker,
/// unusual mount setups).
#[cfg(windows)]
fn windows_system_drive_usage() -> Option<(u64, u64)> {
    use windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;
    let drive = std::env::var("SystemDrive").unwrap_or_else(|_| "C:".into());
    let root: Vec<u16> = format!("{}\\", drive.trim_end_matches('\\'))
        .encode_utf16()
        .chain([0])
        .collect();
    let (mut avail, mut total, mut free) = (0u64, 0u64, 0u64);
    // SAFETY: `root` is NUL-terminated and the out pointers are valid u64s.
    let ok = unsafe { GetDiskFreeSpaceExW(root.as_ptr(), &mut avail, &mut total, &mut free) };
    (ok != 0 && total > 0).then(|| (total, total.saturating_sub(free)))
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
