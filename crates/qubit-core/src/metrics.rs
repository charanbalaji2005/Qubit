//! Remote host metrics collected over SSH from procfs.
//!
//! A single portable POSIX script is executed on the server; its sectioned
//! output is parsed here. CPU and network rates need two samples, so the first
//! sample reports `None` for them rather than an invented value.

use serde::Serialize;

/// The collector script. Runs under `sh` with only POSIX utilities.
pub const COLLECT_SCRIPT: &str = "LC_ALL=C; export LC_ALL; \
echo @@loadavg; cat /proc/loadavg 2>/dev/null; \
echo @@stat; head -n1 /proc/stat 2>/dev/null; \
echo @@mem; cat /proc/meminfo 2>/dev/null; \
echo @@df; (df -Pk / 2>/dev/null || df -k / 2>/dev/null) | tail -n +2; \
echo @@statfs; stat -f -c \"%S %b %f\" / 2>/dev/null; \
echo @@net; cat /proc/net/dev 2>/dev/null; \
echo @@uptime; cat /proc/uptime 2>/dev/null; \
echo @@nproc; (nproc 2>/dev/null || getconf _NPROCESSORS_ONLN 2>/dev/null); \
echo @@os; ( . /etc/os-release 2>/dev/null && echo \"$PRETTY_NAME\" ) || uname -s; \
echo @@kernel; uname -r; \
echo @@gpu; if command -v nvidia-smi >/dev/null 2>&1; then nvidia-smi --query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu --format=csv,noheader,nounits 2>/dev/null; fi; \
echo @@end";

/// Command to pass to an SSH exec request.
pub fn collect_command() -> String {
    format!("sh -c '{}'", COLLECT_SCRIPT)
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct Sample {
    pub cpu_total: Option<u64>,
    pub cpu_idle: Option<u64>,
    pub net_rx: Option<u64>,
    pub net_tx: Option<u64>,
    pub load: Option<[f32; 3]>,
    pub mem_total_kb: Option<u64>,
    pub mem_available_kb: Option<u64>,
    pub swap_total_kb: Option<u64>,
    pub swap_free_kb: Option<u64>,
    pub disk_total_kb: Option<u64>,
    pub disk_used_kb: Option<u64>,
    pub uptime_secs: Option<u64>,
    pub cpu_count: Option<u32>,
    pub os: Option<String>,
    pub kernel: Option<String>,
    pub gpus: Vec<GpuInfo>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GpuInfo {
    pub name: String,
    pub utilization_percent: Option<f32>,
    pub memory_used_mb: Option<u64>,
    pub memory_total_mb: Option<u64>,
    pub temperature_c: Option<f32>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HostMetrics {
    pub os: Option<String>,
    pub kernel: Option<String>,
    pub cpu_count: Option<u32>,
    pub cpu_percent: Option<f32>,
    pub load: Option<[f32; 3]>,
    pub mem_total_kb: Option<u64>,
    pub mem_used_kb: Option<u64>,
    pub swap_total_kb: Option<u64>,
    pub swap_used_kb: Option<u64>,
    pub disk_total_kb: Option<u64>,
    pub disk_used_kb: Option<u64>,
    pub net_rx_bps: Option<f64>,
    pub net_tx_bps: Option<f64>,
    pub uptime_secs: Option<u64>,
    pub gpus: Vec<GpuInfo>,
}

fn sections(text: &str) -> Vec<(&str, Vec<&str>)> {
    let mut out: Vec<(&str, Vec<&str>)> = Vec::new();
    for line in text.lines() {
        if let Some(name) = line.strip_prefix("@@") {
            out.push((name.trim(), Vec::new()));
        } else if let Some(last) = out.last_mut() {
            if !line.trim().is_empty() {
                last.1.push(line);
            }
        }
    }
    out
}

fn num<T: std::str::FromStr>(s: &str) -> Option<T> {
    s.trim().parse().ok()
}

fn opt_f32(s: &str) -> Option<f32> {
    let s = s.trim();
    if s.is_empty() || s.contains("N/A") || s.contains("Not Supported") {
        None
    } else {
        s.parse().ok()
    }
}

pub fn parse_sample(text: &str) -> Sample {
    let mut s = Sample::default();
    for (name, lines) in sections(text) {
        match name {
            "loadavg" => {
                if let Some(l) = lines.first() {
                    let v: Vec<f32> = l.split_whitespace().take(3).filter_map(num).collect();
                    if v.len() == 3 {
                        s.load = Some([v[0], v[1], v[2]]);
                    }
                }
            }
            "stat" => {
                if let Some(l) = lines.first().filter(|l| l.starts_with("cpu ")) {
                    let v: Vec<u64> = l.split_whitespace().skip(1).filter_map(num).collect();
                    if v.len() >= 4 {
                        // user nice system idle iowait irq softirq steal (guest excluded: already in user)
                        let total: u64 = v.iter().take(8).sum();
                        let idle = v[3] + v.get(4).copied().unwrap_or(0);
                        s.cpu_total = Some(total);
                        s.cpu_idle = Some(idle);
                    }
                }
            }
            "mem" => {
                for l in lines {
                    let mut it = l.split_whitespace();
                    let (Some(k), Some(v)) = (it.next(), it.next()) else {
                        continue;
                    };
                    let v: Option<u64> = num(v);
                    match k {
                        "MemTotal:" => s.mem_total_kb = v,
                        "MemAvailable:" => s.mem_available_kb = v,
                        "SwapTotal:" => s.swap_total_kb = v,
                        "SwapFree:" => s.swap_free_kb = v,
                        _ => {}
                    }
                }
            }
            "df" => {
                // Wrapped (non -P) output splits one row over two lines, and a
                // device name may contain spaces: read the three numbers that
                // precede the "NN%" capacity column instead of fixed columns.
                let joined = lines.join(" ");
                let v: Vec<&str> = joined.split_whitespace().collect();
                if let Some(p) = v
                    .iter()
                    .position(|f| f.ends_with('%') && f[..f.len() - 1].parse::<u32>().is_ok())
                    .filter(|p| *p >= 3)
                {
                    if let (Some(t), Some(u)) = (num::<u64>(v[p - 3]), num::<u64>(v[p - 2])) {
                        if t > 0 {
                            s.disk_total_kb = Some(t);
                            s.disk_used_kb = Some(u);
                        }
                    }
                }
            }
            "statfs" if s.disk_total_kb.is_none() => {
                // Fallback when df is missing or cannot read the mount table
                // (common in containers and some VPS images).
                if let Some(l) = lines.first() {
                    let v: Vec<u64> = l.split_whitespace().filter_map(num).collect();
                    if let [bsize, blocks, free, ..] = v[..] {
                        if blocks > 0 {
                            s.disk_total_kb = Some(blocks * bsize / 1024);
                            s.disk_used_kb = Some(blocks.saturating_sub(free) * bsize / 1024);
                        }
                    }
                }
            }
            "net" => {
                let (mut rx, mut tx, mut any) = (0u64, 0u64, false);
                for l in lines {
                    let Some((iface, rest)) = l.split_once(':') else {
                        continue;
                    };
                    let iface = iface.trim();
                    if iface == "lo" || iface.starts_with("Inter") || iface.contains('|') {
                        continue;
                    }
                    let v: Vec<u64> = rest.split_whitespace().filter_map(num).collect();
                    if v.len() >= 9 {
                        rx += v[0];
                        tx += v[8];
                        any = true;
                    }
                }
                if any {
                    s.net_rx = Some(rx);
                    s.net_tx = Some(tx);
                }
            }
            "uptime" => {
                if let Some(l) = lines.first() {
                    s.uptime_secs = l
                        .split_whitespace()
                        .next()
                        .and_then(|x| x.parse::<f64>().ok())
                        .map(|f| f as u64);
                }
            }
            "nproc" => s.cpu_count = lines.first().and_then(|l| num(l)),
            "os" => {
                s.os = lines
                    .first()
                    .map(|l| l.trim().trim_matches('"').to_string())
            }
            "kernel" => s.kernel = lines.first().map(|l| l.trim().to_string()),
            "gpu" => {
                for l in lines {
                    let f: Vec<&str> = l.split(',').map(str::trim).collect();
                    if f.len() >= 4 && !f[0].is_empty() {
                        s.gpus.push(GpuInfo {
                            name: f[0].to_string(),
                            utilization_percent: opt_f32(f[1]),
                            memory_used_mb: num(f[2]),
                            memory_total_mb: num(f[3]),
                            temperature_c: f.get(4).and_then(|t| opt_f32(t)),
                        });
                    }
                }
            }
            _ => {}
        }
    }
    s
}

/// Turn a sample (and the previous one, if any) into displayable metrics.
pub fn derive(prev: Option<&Sample>, cur: &Sample, elapsed_secs: f64) -> HostMetrics {
    let cpu_percent = match (prev, cur.cpu_total, cur.cpu_idle) {
        (Some(p), Some(t), Some(i)) => match (p.cpu_total, p.cpu_idle) {
            (Some(pt), Some(pi)) if t > pt => {
                let dt = (t - pt) as f64;
                let di = i.saturating_sub(pi) as f64;
                Some(((1.0 - di / dt) * 100.0).clamp(0.0, 100.0) as f32)
            }
            _ => None,
        },
        _ => None,
    };
    let rate = |p: Option<u64>, c: Option<u64>| -> Option<f64> {
        match (p, c) {
            (Some(p), Some(c)) if elapsed_secs > 0.0 && c >= p => {
                Some((c - p) as f64 / elapsed_secs)
            }
            _ => None,
        }
    };
    HostMetrics {
        os: cur.os.clone(),
        kernel: cur.kernel.clone(),
        cpu_count: cur.cpu_count,
        cpu_percent,
        load: cur.load,
        mem_total_kb: cur.mem_total_kb,
        mem_used_kb: match (cur.mem_total_kb, cur.mem_available_kb) {
            (Some(t), Some(a)) => Some(t.saturating_sub(a)),
            _ => None,
        },
        swap_total_kb: cur.swap_total_kb,
        swap_used_kb: match (cur.swap_total_kb, cur.swap_free_kb) {
            (Some(t), Some(f)) => Some(t.saturating_sub(f)),
            _ => None,
        },
        disk_total_kb: cur.disk_total_kb,
        disk_used_kb: cur.disk_used_kb,
        net_rx_bps: rate(prev.and_then(|p| p.net_rx), cur.net_rx),
        net_tx_bps: rate(prev.and_then(|p| p.net_tx), cur.net_tx),
        uptime_secs: cur.uptime_secs,
        gpus: cur.gpus.clone(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const A: &str = "@@loadavg
0.52 0.40 0.31 1/123 4567
@@stat
cpu  1000 0 500 8000 500 0 0 0 0 0
@@mem
MemTotal:        2000000 kB
MemFree:          100000 kB
MemAvailable:     500000 kB
SwapTotal:       1000000 kB
SwapFree:         900000 kB
@@df
/dev/vda1         20000000 6000000  14000000      30% /
@@net
Inter-|   Receive                                                |  Transmit
 face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed
    lo: 999999 10 0 0 0 0 0 0 999999 10 0 0 0 0 0 0
  eth0: 1000 10 0 0 0 0 0 0 2000 20 0 0 0 0 0 0
@@uptime
720.55 1400.00
@@nproc
2
@@os
Ubuntu 24.04.1 LTS
@@kernel
6.8.0-53-generic
@@gpu
NVIDIA A10, 37, 1024, 23028, 41
@@end
";

    #[test]
    fn first_sample_has_no_rates() {
        let s = parse_sample(A);
        let m = derive(None, &s, 0.0);
        assert_eq!(m.cpu_percent, None);
        assert_eq!(m.net_rx_bps, None);
        assert_eq!(m.mem_used_kb, Some(1_500_000));
        assert_eq!(m.swap_used_kb, Some(100_000));
        assert_eq!(m.disk_used_kb, Some(6_000_000));
        assert_eq!(m.cpu_count, Some(2));
        assert_eq!(m.os.as_deref(), Some("Ubuntu 24.04.1 LTS"));
        assert_eq!(m.uptime_secs, Some(720));
        assert_eq!(m.load, Some([0.52, 0.40, 0.31]));
        assert_eq!(m.gpus.len(), 1);
        assert_eq!(m.gpus[0].memory_total_mb, Some(23028));
    }

    #[test]
    fn rates_from_two_samples() {
        let a = parse_sample(A);
        let b_text = A
            .replace("cpu  1000 0 500 8000 500", "cpu  1600 0 700 8600 600")
            .replace("eth0: 1000 10", "eth0: 3000 10")
            .replace("0 2000 20", "0 6000 20");
        let b = parse_sample(&b_text);
        let m = derive(Some(&a), &b, 2.0);
        // delta total = 1500, delta idle = 700 -> 53.3% busy
        let cpu = m.cpu_percent.unwrap();
        assert!((cpu - 53.33).abs() < 0.1, "{cpu}");
        assert_eq!(m.net_rx_bps, Some(1000.0));
        assert_eq!(m.net_tx_bps, Some(2000.0));
    }

    #[test]
    fn tolerates_non_linux_output() {
        let s = parse_sample("@@loadavg\n@@stat\n@@os\nFreeBSD\n@@end\n");
        let m = derive(None, &s, 1.0);
        assert_eq!(m.os.as_deref(), Some("FreeBSD"));
        assert_eq!(m.mem_total_kb, None);
        assert!(m.gpus.is_empty());
    }

    #[test]
    fn disk_from_wrapped_df_or_statfs() {
        let wrapped =
            "@@df\n/dev/mapper/very-long-volume-name\n  41152736 12345678 26693132  32% /\n@@end\n";
        let m = derive(None, &parse_sample(wrapped), 0.0);
        assert_eq!(m.disk_total_kb, Some(41_152_736));
        assert_eq!(m.disk_used_kb, Some(12_345_678));

        let statfs = "@@df\n@@statfs\n4096 1000000 250000\n@@end\n";
        let m = derive(None, &parse_sample(statfs), 0.0);
        assert_eq!(m.disk_total_kb, Some(4_000_000));
        assert_eq!(m.disk_used_kb, Some(3_000_000));
    }

    #[test]
    fn command_has_no_unbalanced_single_quotes() {
        assert!(!COLLECT_SCRIPT.contains('\''));
    }
}
