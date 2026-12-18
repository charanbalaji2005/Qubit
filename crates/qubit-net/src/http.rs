//! HTTP(S) probing and TLS inspection with a per-phase timing breakdown.
//!
//! The TLS handshake records the server's chain and the verdict of the
//! standard WebPKI verifier (Mozilla roots), then continues even when that
//! verdict is negative, so an expired or mismatched certificate can still be
//! inspected. Such a connection is always reported as untrusted, and only a
//! credential-free HEAD or GET is ever sent over it.

use crate::cert::{parse_cert, CertInfo};
use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::client::WebPkiServerVerifier;
use rustls::pki_types::{CertificateDer, ServerName, UnixTime};
use rustls::{DigitallySignedStruct, SignatureScheme};
use serde::Serialize;
use std::net::SocketAddr;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use tokio::net::TcpStream;
use tokio::time::timeout;

pub const USER_AGENT: &str = "Qubit-NetworkStudio/1";
const MAX_HEAD: usize = 64 * 1024;

#[derive(Debug, Clone, PartialEq)]
pub struct Target {
    pub https: bool,
    pub host: String,
    pub port: u16,
    pub path: String,
}

impl Target {
    fn host_header(&self) -> String {
        let h = if self.host.contains(':') {
            format!("[{}]", self.host)
        } else {
            self.host.clone()
        };
        if (self.https && self.port == 443) || (!self.https && self.port == 80) {
            h
        } else {
            format!("{h}:{}", self.port)
        }
    }
    pub fn url(&self) -> String {
        format!(
            "{}://{}{}",
            if self.https { "https" } else { "http" },
            self.host_header(),
            self.path
        )
    }
}

/// Parses a URL or a bare host (`example.com`, `example.com:8443`), which
/// is taken as https.
pub fn parse_target(input: &str) -> Result<Target, String> {
    let input = input.trim();
    if input.is_empty() {
        return Err("enter a URL or host name".into());
    }
    let with_scheme = if input.contains("://") {
        input.to_string()
    } else {
        format!("https://{input}")
    };
    let u = url::Url::parse(&with_scheme).map_err(|e| format!("not a valid URL: {e}"))?;
    let https = match u.scheme() {
        "https" => true,
        "http" => false,
        s => return Err(format!("only http and https are supported, not {s}")),
    };
    if !u.username().is_empty() || u.password().is_some() {
        return Err(
            "remove the user name and password from the URL; probes never send credentials".into(),
        );
    }
    let host = match u.host() {
        Some(url::Host::Domain(d)) => d.to_string(),
        Some(url::Host::Ipv4(a)) => a.to_string(),
        Some(url::Host::Ipv6(a)) => a.to_string(),
        None => return Err("the URL has no host".into()),
    };
    let port = u
        .port_or_known_default()
        .unwrap_or(if https { 443 } else { 80 });
    let mut path = u.path().to_string();
    if let Some(q) = u.query() {
        path.push('?');
        path.push_str(q);
    }
    Ok(Target {
        https,
        host,
        port,
        path,
    })
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Timings {
    pub dns_ms: f64,
    pub connect_ms: f64,
    pub tls_ms: Option<f64>,
    /// From sending the request to the first response byte.
    pub ttfb_ms: Option<f64>,
    pub total_ms: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TlsInfo {
    pub version: String,
    pub cipher: String,
    /// The chain validates against the Mozilla root store for this host name.
    pub trusted: bool,
    pub trust_error: Option<String>,
    pub chain: Vec<CertInfo>,
}

fn ms(d: Duration) -> f64 {
    (d.as_secs_f64() * 10_000.0).round() / 10.0
}

// ------------------------------------------------------------------ TLS --

/// The DER chain the server sent and the WebPKI verdict on it.
type Seen = (Vec<Vec<u8>>, Result<(), String>);

#[derive(Debug)]
struct Recorder {
    inner: Arc<WebPkiServerVerifier>,
    seen: Mutex<Option<Seen>>,
}

fn trust_message(e: &rustls::Error) -> String {
    use rustls::CertificateError as C;
    match e {
        rustls::Error::InvalidCertificate(c) => match c {
            C::Expired | C::ExpiredContext { .. } => "the certificate has expired".into(),
            C::NotValidYet | C::NotValidYetContext { .. } => "the certificate is not valid yet".into(),
            C::NotValidForName | C::NotValidForNameContext { .. } => "the certificate is not valid for this host name".into(),
            C::UnknownIssuer => "the certificate was not issued by a trusted authority (self-signed, private CA, or missing intermediate)".into(),
            C::Revoked => "the certificate has been revoked".into(),
            C::BadSignature => "the certificate signature is invalid".into(),
            other => format!("invalid certificate: {other:?}"),
        },
        other => other.to_string(),
    }
}

impl ServerCertVerifier for Recorder {
    fn verify_server_cert(
        &self,
        end_entity: &CertificateDer<'_>,
        intermediates: &[CertificateDer<'_>],
        server_name: &ServerName<'_>,
        ocsp: &[u8],
        now: UnixTime,
    ) -> Result<ServerCertVerified, rustls::Error> {
        let verdict = self
            .inner
            .verify_server_cert(end_entity, intermediates, server_name, ocsp, now)
            .map(|_| ())
            .map_err(|e| trust_message(&e));
        let chain = std::iter::once(end_entity)
            .chain(intermediates)
            .map(|c| c.to_vec())
            .collect();
        *self.seen.lock().unwrap_or_else(|p| p.into_inner()) = Some((chain, verdict));
        Ok(ServerCertVerified::assertion())
    }

    // Handshake signatures are always checked for real: a server that cannot
    // prove it holds the certificate's key fails the handshake.
    fn verify_tls12_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        self.inner.verify_tls12_signature(message, cert, dss)
    }
    fn verify_tls13_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        self.inner.verify_tls13_signature(message, cert, dss)
    }
    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.inner.supported_verify_schemes()
    }
}

// ring, like the rest of the app: aws-lc-rs (post-quantum key exchange)
// needs a C toolchain at build time.
#[allow(deprecated)]
fn provider() -> Arc<rustls::crypto::CryptoProvider> {
    Arc::new(rustls::crypto::ring::default_provider())
}

fn recorder() -> Result<Arc<Recorder>, String> {
    let mut roots = rustls::RootCertStore::empty();
    roots.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
    let inner = WebPkiServerVerifier::builder_with_provider(Arc::new(roots), provider())
        .build()
        .map_err(|e| e.to_string())?;
    Ok(Arc::new(Recorder {
        inner,
        seen: Mutex::new(None),
    }))
}

trait Io: AsyncRead + AsyncWrite + Unpin + Send {}
impl<T: AsyncRead + AsyncWrite + Unpin + Send> Io for T {}

struct Connected {
    io: Box<dyn Io>,
    address: SocketAddr,
    tls: Option<TlsInfo>,
    timings: Timings,
}

async fn connect(t: &Target, limit: Duration, inspect: bool) -> Result<Connected, String> {
    let started = Instant::now();
    let addrs: Vec<SocketAddr> = timeout(limit, tokio::net::lookup_host((t.host.as_str(), t.port)))
        .await
        .map_err(|_| format!("DNS lookup of {} timed out", t.host))?
        .map_err(|e| format!("cannot resolve {}: {e}", t.host))?
        .collect();
    let dns = started.elapsed();
    if addrs.is_empty() {
        return Err(format!("{} has no addresses", t.host));
    }
    let mut last = String::new();
    let mut stream = None;
    for a in &addrs {
        match timeout(limit, TcpStream::connect(a)).await {
            Ok(Ok(s)) => {
                stream = Some((s, *a));
                break;
            }
            Ok(Err(e)) => last = format!("{a}: {e}"),
            Err(_) => last = format!("{a}: connection timed out"),
        }
    }
    let (tcp, address) = stream.ok_or_else(|| format!("cannot connect: {last}"))?;
    let _ = tcp.set_nodelay(true);
    let connected = started.elapsed();
    let mut timings = Timings {
        dns_ms: ms(dns),
        connect_ms: ms(connected - dns),
        ..Default::default()
    };
    if !t.https {
        timings.total_ms = ms(started.elapsed());
        return Ok(Connected {
            io: Box::new(tcp),
            address,
            tls: None,
            timings,
        });
    }

    let name = ServerName::try_from(t.host.clone())
        .map_err(|_| format!("{} is not a valid TLS server name", t.host))?;
    let rec = recorder()?;
    let mut cfg = rustls::ClientConfig::builder_with_provider(provider())
        .with_safe_default_protocol_versions()
        .map_err(|e| e.to_string())?
        .dangerous()
        .with_custom_certificate_verifier(rec.clone())
        .with_no_client_auth();
    cfg.alpn_protocols = vec![b"http/1.1".to_vec()];
    let tls = timeout(
        limit,
        tokio_rustls::TlsConnector::from(Arc::new(cfg)).connect(name, tcp),
    )
    .await
    .map_err(|_| "the TLS handshake timed out".to_string())?
    .map_err(|e| format!("TLS handshake failed: {e}"))?;
    timings.tls_ms = Some(ms(started.elapsed() - connected));
    let (chain, verdict) = rec
        .seen
        .lock()
        .unwrap_or_else(|p| p.into_inner())
        .take()
        .unwrap_or_else(|| (Vec::new(), Err("the server sent no certificate".into())));
    let conn = tls.get_ref().1;
    let now = SystemTime::now();
    let info = TlsInfo {
        version: conn
            .protocol_version()
            .map(|v| format!("{v:?}").replace("TLSv1_", "TLS 1."))
            .unwrap_or_default(),
        cipher: conn
            .negotiated_cipher_suite()
            .map(|c| format!("{:?}", c.suite()))
            .unwrap_or_default(),
        trusted: verdict.is_ok(),
        trust_error: verdict.err(),
        chain: if inspect {
            chain
                .iter()
                .filter_map(|d| parse_cert(d, now).ok())
                .collect()
        } else {
            Vec::new()
        },
    };
    timings.total_ms = ms(started.elapsed());
    Ok(Connected {
        io: Box::new(tls),
        address,
        tls: Some(info),
        timings,
    })
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TlsReport {
    pub host: String,
    pub port: u16,
    pub address: String,
    pub tls: TlsInfo,
    pub timings: Timings,
}

/// Connects and handshakes only; no request is sent.
pub async fn tls_inspect(input: &str, limit: Duration) -> Result<TlsReport, String> {
    let mut t = parse_target(input)?;
    t.https = true;
    let c = connect(&t, limit, true).await?;
    Ok(TlsReport {
        host: t.host,
        port: t.port,
        address: c.address.to_string(),
        tls: c.tls.expect("https"),
        timings: c.timings,
    })
}

// ----------------------------------------------------------------- HTTP --

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HttpHop {
    pub url: String,
    pub address: String,
    pub http_version: String,
    pub status: u16,
    pub reason: String,
    pub headers: Vec<(String, String)>,
    pub location: Option<String>,
    pub timings: Timings,
    pub tls: Option<TlsInfo>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HttpProbe {
    pub hops: Vec<HttpHop>,
    /// Set when a later hop failed; earlier hops are still reported.
    pub error: Option<String>,
}

struct Response {
    hop: HttpHop,
    body: Vec<u8>,
}

type Head = (String, u16, String, Vec<(String, String)>);

/// Status line and headers: (version, status, reason, headers).
fn parse_head(head: &str) -> Result<Head, String> {
    let mut lines = head.split("\r\n");
    let status = lines.next().unwrap_or("");
    let mut parts = status.splitn(3, ' ');
    let version = parts.next().unwrap_or("");
    if !version.starts_with("HTTP/") {
        return Err(format!(
            "the server did not answer with HTTP (got {:?})",
            status.chars().take(60).collect::<String>()
        ));
    }
    let code = parts
        .next()
        .and_then(|c| c.parse::<u16>().ok())
        .ok_or("the status line has no status code")?;
    let reason = parts.next().unwrap_or("").to_string();
    let headers = lines
        .filter(|l| !l.is_empty())
        .filter_map(|l| {
            l.split_once(':')
                .map(|(k, v)| (k.trim().to_string(), v.trim().to_string()))
        })
        .collect();
    Ok((version.to_string(), code, reason, headers))
}

/// Decodes a complete chunked body. Trailers are ignored.
pub fn dechunk(mut b: &[u8]) -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    loop {
        let nl = b
            .windows(2)
            .position(|w| w == b"\r\n")
            .ok_or("truncated chunked body")?;
        let size_line = std::str::from_utf8(&b[..nl]).map_err(|_| "bad chunk size")?;
        let size = usize::from_str_radix(size_line.split(';').next().unwrap_or("").trim(), 16)
            .map_err(|_| format!("bad chunk size {size_line:?}"))?;
        b = &b[nl + 2..];
        if size == 0 {
            return Ok(out);
        }
        if b.len() < size + 2 {
            return Err("truncated chunked body".into());
        }
        out.extend_from_slice(&b[..size]);
        b = &b[size + 2..];
    }
}

fn header<'a>(h: &'a [(String, String)], name: &str) -> Option<&'a str> {
    h.iter()
        .find(|(k, _)| k.eq_ignore_ascii_case(name))
        .map(|(_, v)| v.as_str())
}

async fn request(
    t: &Target,
    method: &str,
    accept: &str,
    max_body: usize,
    limit: Duration,
    inspect: bool,
) -> Result<Response, String> {
    let started = Instant::now();
    let mut c = connect(t, limit, inspect).await?;
    let req = format!(
        "{method} {} HTTP/1.1\r\nHost: {}\r\nUser-Agent: {USER_AGENT}\r\nAccept: {accept}\r\nAccept-Encoding: identity\r\nConnection: close\r\n\r\n",
        if t.path.is_empty() { "/" } else { &t.path },
        t.host_header()
    );
    let sent = Instant::now();
    timeout(limit, c.io.write_all(req.as_bytes()))
        .await
        .map_err(|_| "sending the request timed out")?
        .map_err(|e| e.to_string())?;
    let mut buf = Vec::with_capacity(8192);
    let mut chunk = [0u8; 8192];
    let mut first: Option<Instant> = None;
    let head_end = loop {
        let n = timeout(limit, c.io.read(&mut chunk))
            .await
            .map_err(|_| "the server did not answer in time")?
            .map_err(|e| e.to_string())?;
        if n == 0 {
            return Err("the server closed the connection without answering".into());
        }
        first.get_or_insert_with(Instant::now);
        buf.extend_from_slice(&chunk[..n]);
        if let Some(p) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            break p;
        }
        if buf.len() > MAX_HEAD {
            return Err("the response headers are larger than 64 KB".into());
        }
    };
    let head = String::from_utf8_lossy(&buf[..head_end]).into_owned();
    let (http_version, status, reason, headers) = parse_head(&head)?;
    let mut body = buf.split_off(head_end + 4);
    let has_body =
        method != "HEAD" && !(100..200).contains(&status) && status != 204 && status != 304;
    if has_body && max_body > 0 {
        let want = header(&headers, "content-length").and_then(|v| v.parse::<usize>().ok());
        while body.len() < want.unwrap_or(usize::MAX).min(max_body + 1) {
            match timeout(limit, c.io.read(&mut chunk)).await {
                Ok(Ok(0)) | Ok(Err(_)) => break, // close_notify-less EOF is common
                Ok(Ok(n)) => body.extend_from_slice(&chunk[..n]),
                Err(_) => return Err("reading the response body timed out".into()),
            }
        }
        if body.len() > max_body {
            return Err(format!(
                "the response is larger than {} KB",
                max_body / 1024
            ));
        }
        if header(&headers, "transfer-encoding")
            .is_some_and(|v| v.to_ascii_lowercase().contains("chunked"))
        {
            body = dechunk(&body)?;
        }
    } else {
        body.clear();
    }
    c.timings.ttfb_ms = first.map(|f| ms(f - sent));
    c.timings.total_ms = ms(started.elapsed());
    let location = header(&headers, "location").map(str::to_string);
    Ok(Response {
        hop: HttpHop {
            url: t.url(),
            address: c.address.to_string(),
            http_version,
            status,
            reason,
            headers,
            location,
            timings: c.timings,
            tls: c.tls,
        },
        body,
    })
}

fn next_target(current: &Target, location: &str) -> Result<Target, String> {
    let base = url::Url::parse(&current.url()).map_err(|e| e.to_string())?;
    let next = base
        .join(location)
        .map_err(|e| format!("bad redirect {location:?}: {e}"))?;
    parse_target(next.as_str())
}

/// Sends HEAD or GET and reports each hop, following up to `max_redirects`.
pub async fn http_probe(
    input: &str,
    method: &str,
    max_redirects: usize,
    limit: Duration,
) -> Result<HttpProbe, String> {
    let method = match method.to_ascii_uppercase().as_str() {
        "GET" => "GET",
        _ => "HEAD",
    };
    let mut t = parse_target(input)?;
    let mut hops = Vec::new();
    loop {
        let r = match request(&t, method, "*/*", 0, limit, true).await {
            Ok(r) => r,
            Err(e) if hops.is_empty() => return Err(e),
            Err(e) => {
                return Ok(HttpProbe {
                    hops,
                    error: Some(e),
                })
            }
        };
        let loc = r
            .hop
            .location
            .clone()
            .filter(|_| (300..400).contains(&r.hop.status));
        hops.push(r.hop);
        match loc {
            Some(l) if hops.len() <= max_redirects => match next_target(&t, &l) {
                Ok(n) => t = n,
                Err(e) => {
                    return Ok(HttpProbe {
                        hops,
                        error: Some(e),
                    })
                }
            },
            Some(_) if max_redirects > 0 => {
                return Ok(HttpProbe {
                    hops,
                    error: Some(format!("stopped after {max_redirects} redirects")),
                })
            }
            _ => return Ok(HttpProbe { hops, error: None }),
        }
    }
}

/// GET with redirects for JSON APIs (RDAP). Refuses untrusted TLS and
/// downgrades from https to http.
pub async fn get_json(
    input: &str,
    accept: &str,
    max_body: usize,
    limit: Duration,
) -> Result<(String, u16, serde_json::Value), String> {
    let mut t = parse_target(input)?;
    for _ in 0..6 {
        let r = request(&t, "GET", accept, max_body, limit, false).await?;
        if let Some(tls) = &r.hop.tls {
            if !tls.trusted {
                return Err(format!(
                    "{}: {}",
                    t.host,
                    tls.trust_error.clone().unwrap_or_default()
                ));
            }
        }
        if (300..400).contains(&r.hop.status) {
            let next = next_target(
                &t,
                r.hop
                    .location
                    .as_deref()
                    .ok_or("a redirect without a Location")?,
            )?;
            if t.https && !next.https {
                return Err("refusing a redirect from https to http".into());
            }
            t = next;
            continue;
        }
        let v = if r.body.is_empty() {
            serde_json::Value::Null
        } else {
            serde_json::from_slice(&r.body)
                .map_err(|e| format!("{} did not return JSON: {e}", t.host))?
        };
        return Ok((t.url(), r.hop.status, v));
    }
    Err("too many redirects".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::AsyncWriteExt;

    #[test]
    fn targets() {
        assert_eq!(
            parse_target("example.com").unwrap(),
            Target {
                https: true,
                host: "example.com".into(),
                port: 443,
                path: "/".into()
            }
        );
        let t = parse_target("http://[::1]:8080/a?b=1").unwrap();
        assert_eq!(
            (t.https, t.host.as_str(), t.port, t.path.as_str()),
            (false, "::1", 8080, "/a?b=1")
        );
        assert_eq!(t.url(), "http://[::1]:8080/a?b=1");
        assert_eq!(
            parse_target("Bücher.example").unwrap().host,
            "xn--bcher-kva.example"
        );
        assert!(parse_target("ftp://x").is_err());
        assert!(parse_target("https://user:pw@x").is_err());
        assert!(parse_target(" ").is_err());
        let n = next_target(&parse_target("https://a.example/x/y").unwrap(), "../z").unwrap();
        assert_eq!(n.url(), "https://a.example/z");
    }

    #[test]
    fn chunked() {
        assert_eq!(
            dechunk(b"4\r\nWiki\r\n5;ext=1\r\npedia\r\n0\r\n\r\n").unwrap(),
            b"Wikipedia"
        );
        assert!(dechunk(b"4\r\nWi").is_err());
        assert!(dechunk(b"zz\r\n").is_err());
    }

    #[test]
    fn heads() {
        let (v, c, r, h) =
            parse_head("HTTP/1.1 301 Moved Permanently\r\nLocation: /x\r\nX-A: b: c").unwrap();
        assert_eq!(
            (v.as_str(), c, r.as_str()),
            ("HTTP/1.1", 301, "Moved Permanently")
        );
        assert_eq!(header(&h, "location"), Some("/x"));
        assert_eq!(header(&h, "x-a"), Some("b: c"));
        assert!(parse_head("SSH-2.0-OpenSSH").is_err());
    }

    /// A real local HTTP server: redirect, then a chunked JSON body.
    #[tokio::test]
    async fn probe_and_get_against_local_server() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        tokio::spawn(async move {
            for _ in 0..4 {
                let (mut s, _) = listener.accept().await.unwrap();
                let mut buf = vec![0u8; 4096];
                let n = s.read(&mut buf).await.unwrap();
                let req = String::from_utf8_lossy(&buf[..n]).to_string();
                assert!(req.contains("User-Agent: Qubit-NetworkStudio/1"));
                let resp: &[u8] = if req.starts_with("GET /start") || req.starts_with("HEAD /start")
                {
                    b"HTTP/1.1 302 Found\r\nLocation: /data\r\nContent-Length: 0\r\n\r\n"
                } else {
                    b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nTransfer-Encoding: chunked\r\n\r\n7\r\n{\"a\":1}\r\n0\r\n\r\n"
                };
                s.write_all(resp).await.unwrap();
            }
        });
        let url = format!("http://127.0.0.1:{port}/start");
        let p = http_probe(&url, "HEAD", 5, Duration::from_secs(5))
            .await
            .unwrap();
        assert_eq!(
            p.hops.iter().map(|h| h.status).collect::<Vec<_>>(),
            [302, 200]
        );
        assert!(p.error.is_none());
        assert!(p.hops[1].url.ends_with("/data"));
        assert!(p.hops[0].timings.ttfb_ms.is_some());
        let (final_url, status, v) =
            get_json(&url, "application/json", 1 << 20, Duration::from_secs(5))
                .await
                .unwrap();
        assert_eq!((status, v["a"].as_i64()), (200, Some(1)));
        assert!(final_url.ends_with("/data"));
    }
}
