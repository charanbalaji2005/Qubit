//! Traceroute through the system tool (`tracert` on Windows, `traceroute`
//! or `tracepath` elsewhere), which needs no raw-socket privileges, plus a
//! parser that turns its output lines into hops.

use serde::Serialize;
use std::net::IpAddr;

/// A host name or address that cannot be mistaken for an option.
pub fn valid_host(h: &str) -> bool {
    !h.is_empty()
        && h.len() <= 253
        && !h.starts_with('-')
        && h.chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | ':' | '_'))
}

/// Candidate (program, args) pairs, tried in order.
pub fn commands(
    host: &str,
    max_hops: u8,
    windows: bool,
) -> Result<Vec<(String, Vec<String>)>, String> {
    if !valid_host(host) {
        return Err(format!("{host:?} is not a valid host name or address"));
    }
    let hops = max_hops.clamp(1, 64).to_string();
    let host = host.to_string();
    Ok(if windows {
        vec![(
            "tracert".into(),
            vec![
                "-d".into(),
                "-w".into(),
                "1000".into(),
                "-h".into(),
                hops,
                host,
            ],
        )]
    } else {
        vec![
            (
                "traceroute".into(),
                vec![
                    "-n".into(),
                    "-q".into(),
                    "3".into(),
                    "-w".into(),
                    "2".into(),
                    "-m".into(),
                    hops.clone(),
                    host.clone(),
                ],
            ),
            (
                "tracepath".into(),
                vec!["-n".into(), "-m".into(), hops, host],
            ),
        ]
    })
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Hop {
    pub hop: u32,
    pub addresses: Vec<String>,
    /// Round-trip times as printed ("12.3", "<1"); "*" for no reply.
    pub rtts: Vec<String>,
}

/// Parses one hop line of tracert, traceroute or tracepath output.
pub fn parse_hop(line: &str) -> Option<Hop> {
    let line = line.trim();
    let (first, rest) = line.split_once(char::is_whitespace)?;
    let hop: u32 = first
        .trim_end_matches(':')
        .trim_end_matches('?')
        .parse()
        .ok()?;
    let tokens: Vec<&str> = rest.split_whitespace().collect();
    let mut addresses = Vec::new();
    let mut rtts = Vec::new();
    for (k, t) in tokens.iter().enumerate() {
        let clean = t.trim_matches(|c| matches!(c, '(' | ')' | '[' | ']' | ':'));
        if *t == "*" {
            rtts.push("*".into());
        } else if let Ok(ip) = clean.parse::<IpAddr>() {
            if !addresses.contains(&ip.to_string()) {
                addresses.push(ip.to_string());
            }
        } else if tokens.get(k + 1).is_some_and(|n| *n == "ms") || clean.ends_with("ms") {
            let v = clean.trim_end_matches("ms");
            if v.starts_with('<') || v.parse::<f64>().is_ok() {
                rtts.push(v.to_string());
            }
        }
    }
    Some(Hop {
        hop,
        addresses,
        rtts,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hosts() {
        assert!(valid_host("example.com") && valid_host("2001:db8::1") && valid_host("10.0.0.1"));
        assert!(!valid_host("-n") && !valid_host("a b") && !valid_host("a;b") && !valid_host(""));
        assert!(commands("-x", 30, true).is_err());
        let w = commands("example.com", 200, true).unwrap();
        assert_eq!(w[0].1, ["-d", "-w", "1000", "-h", "64", "example.com"]);
        assert_eq!(commands("h", 5, false).unwrap().len(), 2);
    }

    #[test]
    fn parses_each_tool() {
        assert_eq!(
            parse_hop("  1    <1 ms    <1 ms    <1 ms  192.168.1.1").unwrap(),
            Hop {
                hop: 1,
                addresses: vec!["192.168.1.1".into()],
                rtts: vec!["<1".into(), "<1".into(), "<1".into()]
            }
        );
        let t = parse_hop("  2     *        *        *     Request timed out.").unwrap();
        assert_eq!((t.hop, t.addresses.len(), t.rtts.len()), (2, 0, 3));
        assert_eq!(
            parse_hop(" 3  10.0.0.1  4.123 ms  10.0.0.2  5.5 ms *").unwrap(),
            Hop {
                hop: 3,
                addresses: vec!["10.0.0.1".into(), "10.0.0.2".into()],
                rtts: vec!["4.123".into(), "5.5".into(), "*".into()]
            }
        );
        let p = parse_hop(" 4:  172.16.0.1                                           11.042ms")
            .unwrap();
        assert_eq!(
            (p.hop, p.addresses[0].as_str(), p.rtts[0].as_str()),
            (4, "172.16.0.1", "11.042")
        );
        assert_eq!(
            parse_hop("  5    12 ms    11 ms    13 ms  [2001:db8::1]")
                .unwrap()
                .addresses,
            ["2001:db8::1"]
        );
        assert!(parse_hop("Tracing route to example.com [93.184.216.34]").is_none());
        assert!(parse_hop("").is_none());
    }
}
