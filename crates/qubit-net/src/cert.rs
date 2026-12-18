//! X.509 certificate details for the TLS inspector.

use serde::Serialize;
use sha2::{Digest, Sha256};
use std::time::{SystemTime, UNIX_EPOCH};
use x509_cert::der::{Decode, Encode};
use x509_cert::ext::pkix::name::GeneralName;
use x509_cert::ext::pkix::{BasicConstraints, SubjectAltName};
use x509_cert::Certificate;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CertInfo {
    pub subject: String,
    pub issuer: String,
    pub serial: String,
    /// RFC 3339, UTC.
    pub not_before: String,
    pub not_after: String,
    /// Whole days until expiry; negative once expired.
    pub days_left: i64,
    pub expired: bool,
    pub not_yet_valid: bool,
    pub sans: Vec<String>,
    pub signature_algorithm: String,
    pub public_key: String,
    pub sha256: String,
    pub is_ca: bool,
    pub self_signed: bool,
}

/// Civil date from days since 1970-01-01 (Howard Hinnant's algorithm).
fn civil(days: i64) -> (i64, u32, u32) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    let y = yoe + era * 400 + if m <= 2 { 1 } else { 0 };
    (y, m, d)
}

/// Seconds since the Unix epoch as RFC 3339 UTC.
pub fn rfc3339(secs: i64) -> String {
    let (y, m, d) = civil(secs.div_euclid(86_400));
    let t = secs.rem_euclid(86_400);
    format!(
        "{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}Z",
        t / 3600,
        t / 60 % 60,
        t % 60
    )
}

fn oid_name(oid: &str) -> &str {
    match oid {
        "1.2.840.113549.1.1.1" => "RSA",
        "1.2.840.10045.2.1" => "EC",
        "1.3.101.112" => "Ed25519",
        "1.3.101.113" => "Ed448",
        "1.2.840.113549.1.1.5" => "SHA-1 with RSA",
        "1.2.840.113549.1.1.11" => "SHA-256 with RSA",
        "1.2.840.113549.1.1.12" => "SHA-384 with RSA",
        "1.2.840.113549.1.1.13" => "SHA-512 with RSA",
        "1.2.840.113549.1.1.10" => "RSA-PSS",
        "1.2.840.10045.4.3.2" => "ECDSA with SHA-256",
        "1.2.840.10045.4.3.3" => "ECDSA with SHA-384",
        "1.2.840.10045.4.3.4" => "ECDSA with SHA-512",
        "1.2.840.10045.3.1.7" => "P-256",
        "1.3.132.0.34" => "P-384",
        "1.3.132.0.35" => "P-521",
        other => other,
    }
}

/// Reads a DER length at `i`, returning (length, bytes used).
fn der_len(b: &[u8], i: usize) -> Option<(usize, usize)> {
    let first = *b.get(i)?;
    if first < 0x80 {
        return Some((first as usize, 1));
    }
    let n = (first & 0x7f) as usize;
    if n == 0 || n > 4 {
        return None;
    }
    let mut len = 0usize;
    for k in 0..n {
        len = (len << 8) | *b.get(i + 1 + k)? as usize;
    }
    Some((len, 1 + n))
}

/// Modulus size of a DER RSAPublicKey (SEQUENCE { INTEGER n, INTEGER e }).
fn rsa_bits(key: &[u8]) -> Option<usize> {
    if key.first()? != &0x30 {
        return None;
    }
    let (_, used) = der_len(key, 1)?;
    let i = 1 + used;
    if key.get(i)? != &0x02 {
        return None;
    }
    let (len, used) = der_len(key, i + 1)?;
    let start = i + 1 + used;
    let modulus = key.get(start..start + len)?;
    let first = modulus.iter().position(|b| *b != 0)?;
    let lead = modulus[first].leading_zeros() as usize;
    Some((modulus.len() - first) * 8 - lead)
}

pub fn parse_cert(der: &[u8], now: SystemTime) -> Result<CertInfo, String> {
    let cert =
        Certificate::from_der(der).map_err(|e| format!("cannot parse the certificate: {e}"))?;
    let tbs = &cert.tbs_certificate;
    let nb = tbs.validity.not_before.to_unix_duration().as_secs() as i64;
    let na = tbs.validity.not_after.to_unix_duration().as_secs() as i64;
    let now = now
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);

    let mut sans = Vec::new();
    let mut is_ca = false;
    for ext in tbs.extensions.iter().flatten() {
        match ext.extn_id.to_string().as_str() {
            "2.5.29.17" => {
                if let Ok(san) = SubjectAltName::from_der(ext.extn_value.as_bytes()) {
                    for n in san.0 {
                        match n {
                            GeneralName::DnsName(s) => sans.push(s.to_string()),
                            GeneralName::IpAddress(o) => {
                                let b = o.as_bytes();
                                let ip = match b.len() {
                                    4 => <[u8; 4]>::try_from(b)
                                        .ok()
                                        .map(|a| std::net::IpAddr::from(a).to_string()),
                                    16 => <[u8; 16]>::try_from(b)
                                        .ok()
                                        .map(|a| std::net::IpAddr::from(a).to_string()),
                                    _ => None,
                                };
                                sans.extend(ip.map(|ip| format!("IP {ip}")));
                            }
                            GeneralName::Rfc822Name(s) => sans.push(format!("email {s}")),
                            GeneralName::UniformResourceIdentifier(s) => {
                                sans.push(format!("URI {s}"))
                            }
                            _ => {}
                        }
                    }
                }
            }
            "2.5.29.19" => {
                if let Ok(bc) = BasicConstraints::from_der(ext.extn_value.as_bytes()) {
                    is_ca = bc.ca;
                }
            }
            _ => {}
        }
    }

    let spki = &tbs.subject_public_key_info;
    let alg = spki.algorithm.oid.to_string();
    let key_bytes = spki.subject_public_key.raw_bytes();
    let public_key = match alg.as_str() {
        "1.2.840.113549.1.1.1" => match rsa_bits(key_bytes) {
            Some(bits) => format!("RSA {bits} bits"),
            None => "RSA".into(),
        },
        "1.2.840.10045.2.1" => {
            let curve = spki
                .algorithm
                .parameters
                .as_ref()
                .and_then(|p| p.decode_as::<x509_cert::der::asn1::ObjectIdentifier>().ok())
                .map(|o| oid_name(&o.to_string()).to_string())
                .unwrap_or_else(|| "unknown curve".into());
            format!("EC {curve}")
        }
        other => oid_name(other).to_string(),
    };

    let subject = tbs.subject.to_string();
    let issuer = tbs.issuer.to_string();
    let serial = tbs
        .serial_number
        .as_bytes()
        .iter()
        .map(|b| format!("{b:02X}"))
        .collect::<Vec<_>>()
        .join(":");
    let full = cert.to_der().unwrap_or_else(|_| der.to_vec());
    Ok(CertInfo {
        self_signed: subject == issuer,
        subject,
        issuer,
        serial,
        not_before: rfc3339(nb),
        not_after: rfc3339(na),
        days_left: (na - now).div_euclid(86_400),
        expired: now > na,
        not_yet_valid: now < nb,
        sans,
        signature_algorithm: oid_name(&cert.signature_algorithm.oid.to_string()).to_string(),
        public_key,
        sha256: hex::encode_upper(Sha256::digest(&full)),
        is_ca,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dates() {
        assert_eq!(rfc3339(0), "1970-01-01T00:00:00Z");
        assert_eq!(rfc3339(951_782_400), "2000-02-29T00:00:00Z");
        assert_eq!(rfc3339(1_798_761_599), "2026-12-31T23:59:59Z");
        assert_eq!(rfc3339(-1), "1969-12-31T23:59:59Z");
    }

    #[test]
    fn rsa_modulus_size() {
        // SEQUENCE { INTEGER 0x00 0xC1 ..(256 bytes total).., INTEGER 65537 }
        let mut modulus = vec![0x00, 0xC1];
        modulus.extend(std::iter::repeat_n(0xAB, 255));
        let mut int = vec![0x02, 0x82, 0x01, 0x01];
        int.extend(&modulus);
        int.extend([0x02, 0x03, 0x01, 0x00, 0x01]);
        let mut seq = vec![0x30, 0x82, (int.len() >> 8) as u8, int.len() as u8];
        seq.extend(int);
        assert_eq!(rsa_bits(&seq), Some(2048));
        assert_eq!(rsa_bits(&[0x31]), None);
    }

    #[test]
    fn parses_a_root_certificate() {
        // ISRG Root X1 (Let's Encrypt), copied from the system CA bundle.
        let pem = include_str!("../testdata/isrg-root-x1.pem");
        let b64: String = pem.lines().filter(|l| !l.starts_with("-----")).collect();
        let der = base64_decode(&b64);
        let now = UNIX_EPOCH + std::time::Duration::from_secs(1_766_016_000); // 2025-12-18
        let c = parse_cert(&der, now).unwrap();
        assert!(c.subject.contains("CN=ISRG Root X1"), "{}", c.subject);
        assert!(c.self_signed && c.is_ca && !c.expired);
        assert_eq!(c.public_key, "RSA 4096 bits");
        assert_eq!(c.signature_algorithm, "SHA-256 with RSA");
        assert_eq!(c.not_before, "2015-06-04T11:04:38Z");
        assert_eq!(c.not_after, "2035-06-04T11:04:38Z");
        assert_eq!(
            c.sha256,
            "96BCEC06264976F37460779ACF28C5A7CFE8A3C0AAE11A8FFCEE05C0BDDF08C6"
        );
    }

    fn base64_decode(s: &str) -> Vec<u8> {
        const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        let mut out = Vec::new();
        let (mut acc, mut bits) = (0u32, 0);
        for c in s.bytes().filter(|c| *c != b'=') {
            acc = (acc << 6) | T.iter().position(|t| *t == c).unwrap() as u32;
            bits += 6;
            if bits >= 8 {
                bits -= 8;
                out.push((acc >> bits) as u8);
            }
        }
        out
    }
}
