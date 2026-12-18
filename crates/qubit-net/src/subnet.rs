use ipnet::IpNet;
use serde::Serialize;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SubnetInfo {
    pub cidr: String,
    pub version: u8,
    pub network: String,
    pub netmask: String,
    pub wildcard: Option<String>,
    pub broadcast: Option<String>,
    pub first_host: String,
    pub last_host: String,
    pub prefix_len: u8,
    /// Total addresses as a decimal string (IPv6 counts exceed u64).
    pub total_addresses: String,
    pub usable_hosts: String,
    pub is_private: bool,
}

/// Accepts "10.0.0.7/22", "10.0.0.7 255.255.252.0" or "2001:db8::/48".
pub fn subnet_info(input: &str) -> Result<SubnetInfo, String> {
    let input = input.trim();
    let net: IpNet = if let Some((ip, mask)) = input.split_once(char::is_whitespace) {
        let ip: std::net::Ipv4Addr = ip
            .trim()
            .parse()
            .map_err(|_| "invalid IPv4 address".to_string())?;
        let mask: std::net::Ipv4Addr = mask
            .trim()
            .parse()
            .map_err(|_| "invalid netmask".to_string())?;
        let m = u32::from(mask);
        if m.leading_ones() + m.trailing_zeros() != 32 {
            return Err("netmask bits must be contiguous".into());
        }
        IpNet::V4(ipnet::Ipv4Net::new(ip, m.leading_ones() as u8).map_err(|e| e.to_string())?)
    } else if input.contains('/') {
        input
            .parse()
            .map_err(|_| format!("'{input}' is not valid CIDR notation"))?
    } else {
        let ip: std::net::IpAddr = input
            .parse()
            .map_err(|_| format!("'{input}' is not an IP address or CIDR"))?;
        IpNet::from(ip)
    };
    Ok(match net {
        IpNet::V4(n) => {
            let p = n.prefix_len();
            let total: u64 = 1u64 << (32 - p as u32);
            let (first, last, usable) = match p {
                32 => (n.network(), n.network(), 1),
                31 => (n.network(), n.broadcast(), 2), // RFC 3021 point-to-point
                _ => (
                    std::net::Ipv4Addr::from(u32::from(n.network()) + 1),
                    std::net::Ipv4Addr::from(u32::from(n.broadcast()) - 1),
                    total - 2,
                ),
            };
            SubnetInfo {
                cidr: format!("{}/{}", n.network(), p),
                version: 4,
                network: n.network().to_string(),
                netmask: n.netmask().to_string(),
                wildcard: Some(n.hostmask().to_string()),
                broadcast: if p >= 31 {
                    None
                } else {
                    Some(n.broadcast().to_string())
                },
                first_host: first.to_string(),
                last_host: last.to_string(),
                prefix_len: p,
                total_addresses: total.to_string(),
                usable_hosts: usable.to_string(),
                is_private: n.network().is_private()
                    || n.network().is_loopback()
                    || n.network().is_link_local(),
            }
        }
        IpNet::V6(n) => {
            let p = n.prefix_len();
            let bits = 128 - p as u32;
            let total = if bits == 128 {
                "340282366920938463463374607431768211456".to_string()
            } else {
                (1u128 << bits).to_string()
            };
            let seg0 = n.network().segments()[0];
            SubnetInfo {
                cidr: format!("{}/{}", n.network(), p),
                version: 6,
                network: n.network().to_string(),
                netmask: n.netmask().to_string(),
                wildcard: None,
                broadcast: None,
                first_host: n.network().to_string(),
                last_host: n.broadcast().to_string(),
                prefix_len: p,
                usable_hosts: total.clone(),
                total_addresses: total,
                is_private: (seg0 & 0xfe00) == 0xfc00
                    || (seg0 & 0xffc0) == 0xfe80
                    || n.network().is_loopback(),
            }
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn v4() {
        let s = subnet_info("192.168.10.77/22").unwrap();
        assert_eq!(s.network, "192.168.8.0");
        assert_eq!(s.broadcast.as_deref(), Some("192.168.11.255"));
        assert_eq!(s.first_host, "192.168.8.1");
        assert_eq!(s.last_host, "192.168.11.254");
        assert_eq!(s.usable_hosts, "1022");
        assert_eq!(s.netmask, "255.255.252.0");
        assert_eq!(s.wildcard.as_deref(), Some("0.0.3.255"));
        assert!(s.is_private);
        assert_eq!(
            subnet_info("10.0.0.1 255.255.255.0").unwrap().cidr,
            "10.0.0.0/24"
        );
        assert!(subnet_info("10.0.0.1 255.0.255.0").is_err());
        assert_eq!(subnet_info("10.0.0.0/31").unwrap().usable_hosts, "2");
        assert_eq!(subnet_info("8.8.8.8").unwrap().usable_hosts, "1");
        assert!(!subnet_info("8.8.8.0/24").unwrap().is_private);
    }

    #[test]
    fn v6() {
        let s = subnet_info("2001:db8:abcd::1/48").unwrap();
        assert_eq!(s.network, "2001:db8:abcd::");
        assert_eq!(s.total_addresses, (1u128 << 80).to_string());
        assert!(subnet_info("fd00::/8").unwrap().is_private);
        assert_eq!(
            subnet_info("::/0").unwrap().total_addresses,
            "340282366920938463463374607431768211456"
        );
    }
}
