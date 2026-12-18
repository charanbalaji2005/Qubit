//! Wake-on-LAN magic packets.

use std::net::{Ipv4Addr, SocketAddrV4};

/// Accepts `aa:bb:cc:dd:ee:ff`, `aa-bb-cc-dd-ee-ff`, `aabb.ccdd.eeff` and
/// `aabbccddeeff`.
pub fn parse_mac(input: &str) -> Result<[u8; 6], String> {
    let hex: String = input
        .trim()
        .chars()
        .filter(|c| !matches!(c, ':' | '-' | '.'))
        .collect();
    if hex.len() != 12 || !hex.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err(format!(
            "{:?} is not a MAC address (expected 12 hex digits such as 00:11:22:33:44:55)",
            input.trim()
        ));
    }
    let mut mac = [0u8; 6];
    for (k, b) in mac.iter_mut().enumerate() {
        *b = u8::from_str_radix(&hex[k * 2..k * 2 + 2], 16).expect("hex checked");
    }
    Ok(mac)
}

/// Six 0xFF bytes followed by the MAC sixteen times.
pub fn magic_packet(mac: [u8; 6]) -> [u8; 102] {
    let mut p = [0xFFu8; 102];
    for k in 0..16 {
        p[6 + k * 6..12 + k * 6].copy_from_slice(&mac);
    }
    p
}

/// Broadcasts a magic packet. `broadcast` defaults to 255.255.255.255; use
/// a subnet broadcast (such as 192.168.1.255) to reach another segment.
pub async fn wake(mac: &str, broadcast: Option<&str>, port: u16) -> Result<String, String> {
    let mac = parse_mac(mac)?;
    let addr: Ipv4Addr = match broadcast.map(str::trim).filter(|b| !b.is_empty()) {
        Some(b) => b
            .parse()
            .map_err(|_| format!("{b:?} is not an IPv4 broadcast address"))?,
        None => Ipv4Addr::BROADCAST,
    };
    let sock = tokio::net::UdpSocket::bind("0.0.0.0:0")
        .await
        .map_err(|e| e.to_string())?;
    sock.set_broadcast(true).map_err(|e| e.to_string())?;
    let to = SocketAddrV4::new(addr, port);
    sock.send_to(&magic_packet(mac), to)
        .await
        .map_err(|e| format!("cannot send to {to}: {e}"))?;
    Ok(format!(
        "Sent a magic packet for {} to {to}",
        mac.iter()
            .map(|b| format!("{b:02x}"))
            .collect::<Vec<_>>()
            .join(":")
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn macs() {
        let want = [0x00, 0x1a, 0x2b, 0x3c, 0x4d, 0x5e];
        for s in [
            "00:1A:2B:3C:4D:5E",
            "00-1a-2b-3c-4d-5e",
            "001a.2b3c.4d5e",
            "001a2b3c4d5e",
        ] {
            assert_eq!(parse_mac(s).unwrap(), want, "{s}");
        }
        assert!(parse_mac("00:1a:2b:3c:4d").is_err());
        assert!(parse_mac("zz:1a:2b:3c:4d:5e").is_err());
    }

    #[test]
    fn packet() {
        let p = magic_packet([1, 2, 3, 4, 5, 6]);
        assert_eq!(&p[..6], &[0xFF; 6]);
        assert_eq!(&p[6..12], &[1, 2, 3, 4, 5, 6]);
        assert_eq!(&p[96..], &[1, 2, 3, 4, 5, 6]);
    }

    #[tokio::test]
    async fn sends_to_a_unicast_listener() {
        let rx = tokio::net::UdpSocket::bind("127.0.0.1:0").await.unwrap();
        let port = rx.local_addr().unwrap().port();
        wake("01:02:03:04:05:06", Some("127.0.0.1"), port)
            .await
            .unwrap();
        let mut buf = [0u8; 200];
        let n = rx.recv(&mut buf).await.unwrap();
        assert_eq!(&buf[..n], &magic_packet([1, 2, 3, 4, 5, 6])[..]);
    }
}
