//! Opt-in usage statistics.
//!
//! Nothing is sent until the user agrees in the first-run prompt (or turns it
//! on in Settings). Then, on each launch and every few minutes while sessions
//! are being opened, the app reports to a Postgres database:
//!
//! * a random install id (not tied to the user or the computer),
//! * app version, OS name and version, CPU architecture,
//! * the public IP address (looked up at api.ipify.org),
//! * how many sessions of each kind were opened (`local`, `ssh`, `wsl`, …).
//!
//! Host names, user names, commands and files are never sent.
//!
//! The database URL is built in at compile time from `QUBIT_TELEMETRY_URL` or
//! the git-ignored `telemetry.local` file (see build.rs). It must be the URL of
//! the restricted `qubit_ingest` role, which can only call `qubit_report()`.
//! Without a URL the feature is off and the prompt never shows.

use crate::state::{lock, AppState};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::net::IpAddr;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Manager, State};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::sync::Notify;
use tokio_postgres::types::Type;

const BUILT_IN_URL: Option<&str> = option_env!("QUBIT_TELEMETRY_URL");

/// The configured endpoint; an empty value (e.g. an unset CI secret) means off.
fn url() -> Option<&'static str> {
    BUILT_IN_URL.map(str::trim).filter(|u| !u.is_empty())
}
const SETTING: &str = "telemetry";
const FIRST_DELAY: Duration = Duration::from_secs(5);
const FLUSH_EVERY: Duration = Duration::from_secs(5 * 60);
const RETRY_AFTER: Duration = Duration::from_secs(60);
const MAX_KINDS: usize = 64;

#[derive(Default)]
pub struct Telemetry {
    counts: Mutex<BTreeMap<String, i64>>,
    started: AtomicBool,
    wake: Notify,
}

#[derive(Serialize, Deserialize, Default, Clone)]
#[serde(rename_all = "camelCase")]
struct Saved {
    consent: Option<bool>,
    install_id: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TelemetryStatus {
    /// A database is configured in this build.
    available: bool,
    /// `None` until the user answers the prompt.
    consent: Option<bool>,
    install_id: Option<String>,
}

#[derive(Debug, Clone)]
pub struct Report {
    pub install_id: String,
    pub version: String,
    pub os: Option<String>,
    pub os_version: Option<String>,
    pub arch: String,
    pub ip: Option<String>,
    pub usage: BTreeMap<String, i64>,
    pub launch: bool,
}

fn load(state: &AppState) -> Saved {
    state
        .store
        .get_setting(SETTING)
        .ok()
        .flatten()
        .and_then(|v| serde_json::from_value(v).ok())
        .unwrap_or_default()
}

fn save(state: &AppState, s: &Saved) {
    if let Ok(v) = serde_json::to_value(s) {
        if let Err(e) = state.store.set_setting(SETTING, &v) {
            tracing::warn!("telemetry: cannot save setting: {e}");
        }
    }
}

fn status(state: &AppState) -> TelemetryStatus {
    let s = load(state);
    TelemetryStatus {
        available: url().is_some(),
        consent: s.consent,
        install_id: s.install_id,
    }
}

/// Usage keys are short and lowercase, e.g. `ssh` or `client:telnet`.
pub fn valid_kind(kind: &str) -> bool {
    (1..=40).contains(&kind.len())
        && kind
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b"_.:-".contains(&b))
}

// ring is already in the dependency tree (SSH); aws-lc-rs would add a C/CMake
// build and installer size. Post-quantum key exchange, the reason ring's
// provider is marked deprecated, is not needed for statistics reports.
#[allow(deprecated)]
fn tls_config() -> rustls::ClientConfig {
    let mut roots = rustls::RootCertStore::empty();
    roots.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
    rustls::ClientConfig::builder_with_provider(Arc::new(rustls::crypto::ring::default_provider()))
        .with_safe_default_protocol_versions()
        .expect("ring supports the default TLS versions")
        .with_root_certificates(roots)
        .with_no_client_auth()
}

/// This computer's public IP address, as seen by api.ipify.org.
pub async fn public_ip() -> Option<String> {
    const HOST: &str = "api.ipify.org";
    let fetch = async {
        let tcp = tokio::net::TcpStream::connect((HOST, 443)).await.ok()?;
        let name = rustls::pki_types::ServerName::try_from(HOST).ok()?;
        let mut tls = tokio_rustls::TlsConnector::from(Arc::new(tls_config()))
            .connect(name, tcp)
            .await
            .ok()?;
        tls.write_all(
            format!("GET / HTTP/1.1\r\nHost: {HOST}\r\nUser-Agent: qubit\r\nAccept: text/plain\r\nConnection: close\r\n\r\n").as_bytes(),
        )
        .await
        .ok()?;
        let mut buf = Vec::new();
        // Servers often close without a TLS close_notify; keep what arrived.
        let _ = tls.read_to_end(&mut buf).await;
        parse_ip_response(&String::from_utf8_lossy(&buf))
    };
    tokio::time::timeout(Duration::from_secs(8), fetch)
        .await
        .ok()
        .flatten()
}

fn parse_ip_response(text: &str) -> Option<String> {
    let (head, body) = text.split_once("\r\n\r\n")?;
    if !head.starts_with("HTTP/1.1 200") && !head.starts_with("HTTP/1.0 200") {
        return None;
    }
    body.lines()
        .map(str::trim)
        .find_map(|l| l.parse::<IpAddr>().ok())
        .map(|ip| ip.to_string())
}

/// Send one report. `url` is the ingest role's connection string.
pub async fn send(url: &str, r: &Report) -> Result<(), String> {
    let mut cfg: tokio_postgres::Config = url.parse().map_err(|e| format!("bad URL: {e}"))?;
    cfg.connect_timeout(Duration::from_secs(10));
    let tls = tokio_postgres_rustls::MakeRustlsConnect::new(tls_config());
    let (client, conn) = tokio::time::timeout(Duration::from_secs(15), cfg.connect(tls))
        .await
        .map_err(|_| "connect timed out".to_string())?
        .map_err(|e| e.to_string())?;
    let driver = tokio::spawn(conn);
    let usage = serde_json::to_string(&r.usage).unwrap_or_else(|_| "{}".into());
    let launch = r.launch.to_string();
    // Typed (unnamed) statements work through PgBouncer-style poolers.
    let result = client
        .query_typed(
            "SELECT qubit_report($1::text::uuid, $2, $3, $4, $5, $6, $7::text::jsonb, $8::text::boolean)",
            &[
                (&r.install_id, Type::TEXT),
                (&r.version, Type::TEXT),
                (&r.os, Type::TEXT),
                (&r.os_version, Type::TEXT),
                (&r.arch, Type::TEXT),
                (&r.ip, Type::TEXT),
                (&usage, Type::TEXT),
                (&launch, Type::TEXT),
            ],
        )
        .await
        .map(|_| ())
        .map_err(|e| e.to_string());
    drop(client);
    let _ = driver.await;
    result
}

async fn build_report(install_id: String, usage: BTreeMap<String, i64>, launch: bool) -> Report {
    let summary = tokio::task::spawn_blocking(qubit_runtime::system_summary)
        .await
        .ok();
    Report {
        install_id,
        version: env!("CARGO_PKG_VERSION").into(),
        os: summary.as_ref().and_then(|s| s.os.clone()),
        os_version: summary.and_then(|s| s.kernel),
        arch: std::env::consts::ARCH.into(),
        ip: public_ip().await,
        usage,
        launch,
    }
}

/// Start the background reporter (once). It does nothing until consent is given.
pub fn start(app: &AppHandle) {
    let Some(url) = url() else { return };
    let state = app.state::<AppState>();
    if state.telemetry.started.swap(true, Ordering::SeqCst) {
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(FIRST_DELAY).await;
        let mut launch_sent = false;
        loop {
            let state = app.state::<AppState>();
            let saved = load(&state);
            let mut wait = FLUSH_EVERY;
            if let (Some(true), Some(id)) = (saved.consent, saved.install_id) {
                let usage = std::mem::take(&mut *lock(&state.telemetry.counts));
                if !launch_sent || !usage.is_empty() {
                    let report = build_report(id, usage.clone(), !launch_sent).await;
                    match send(url, &report).await {
                        Ok(()) => launch_sent = true,
                        Err(e) => {
                            tracing::warn!("telemetry: report failed: {e}");
                            // Keep the counts for the next try.
                            let mut counts = lock(&state.telemetry.counts);
                            for (k, n) in usage {
                                *counts.entry(k).or_default() += n;
                            }
                            wait = RETRY_AFTER;
                        }
                    }
                }
            }
            tokio::select! {
                _ = tokio::time::sleep(wait) => {}
                _ = state.telemetry.wake.notified() => {}
            }
        }
    });
}

#[tauri::command]
pub fn telemetry_status(state: State<'_, AppState>) -> TelemetryStatus {
    status(&state)
}

#[tauri::command]
pub fn telemetry_set_consent(state: State<'_, AppState>, allow: bool) -> TelemetryStatus {
    let mut s = load(&state);
    s.consent = Some(allow);
    if allow && s.install_id.is_none() {
        s.install_id = Some(uuid::Uuid::new_v4().to_string());
    }
    if !allow {
        lock(&state.telemetry.counts).clear();
    }
    save(&state, &s);
    state.telemetry.wake.notify_one();
    status(&state)
}

/// Count one opened session of `kind`. Ignored unless the user opted in.
#[tauri::command]
pub fn telemetry_track(state: State<'_, AppState>, kind: String) {
    if url().is_none() || !valid_kind(&kind) || load(&state).consent != Some(true) {
        return;
    }
    let mut counts = lock(&state.telemetry.counts);
    if counts.len() < MAX_KINDS || counts.contains_key(&kind) {
        *counts.entry(kind).or_default() += 1;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn kinds_are_short_and_lowercase() {
        assert!(valid_kind("ssh"));
        assert!(valid_kind("client:telnet"));
        assert!(!valid_kind(""));
        assert!(!valid_kind("SSH"));
        assert!(!valid_kind("host name"));
        assert!(!valid_kind(&"a".repeat(41)));
    }

    #[test]
    fn reads_ip_from_http_response() {
        let ok = "HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\n\r\n203.0.113.7";
        assert_eq!(parse_ip_response(ok).as_deref(), Some("203.0.113.7"));
        let chunked =
            "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\nb\r\n203.0.113.7\r\n0\r\n\r\n";
        assert_eq!(parse_ip_response(chunked).as_deref(), Some("203.0.113.7"));
        assert_eq!(
            parse_ip_response("HTTP/1.1 500 Oops\r\n\r\n203.0.113.7"),
            None
        );
        assert_eq!(parse_ip_response("HTTP/1.1 200 OK\r\n\r\n<html>"), None);
    }

    // The tests below talk to the real database. Run them with
    //   QUBIT_TELEMETRY_ADMIN_URL=<owner URL> QUBIT_INGEST_PASSWORD=<32 hex>
    //   cargo test -p qubit-desktop telemetry -- --ignored --test-threads=1

    fn admin_url() -> String {
        std::env::var("QUBIT_TELEMETRY_ADMIN_URL").expect("set QUBIT_TELEMETRY_ADMIN_URL")
    }

    async fn admin() -> tokio_postgres::Client {
        let cfg: tokio_postgres::Config = admin_url().parse().unwrap();
        let (client, conn) = cfg
            .connect(tokio_postgres_rustls::MakeRustlsConnect::new(tls_config()))
            .await
            .expect("admin connect");
        tokio::spawn(conn);
        client
    }

    /// Ingest URL: the admin URL with the qubit_ingest role swapped in.
    fn ingest_url() -> String {
        if let Some(u) = url() {
            return u.to_string();
        }
        let pw = std::env::var("QUBIT_INGEST_PASSWORD").expect("set QUBIT_INGEST_PASSWORD");
        let admin = admin_url();
        let (scheme, rest) = admin.split_once("://").unwrap();
        let (_, host) = rest.split_once('@').unwrap();
        format!("{scheme}://qubit_ingest:{pw}@{host}")
    }

    /// Creates the tables, the report function and the `qubit_ingest` role.
    #[tokio::test]
    #[ignore = "needs the database owner URL"]
    async fn telemetry_setup() {
        let pw = std::env::var("QUBIT_INGEST_PASSWORD").expect("set QUBIT_INGEST_PASSWORD");
        assert!(
            pw.len() >= 32 && pw.bytes().all(|b| b.is_ascii_hexdigit()),
            "password must be hex"
        );
        let db = admin().await;
        db.batch_execute(include_str!("../telemetry.sql"))
            .await
            .expect("schema");
        db.batch_execute(&format!(
            "DO $$ BEGIN
               IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'qubit_ingest') THEN
                 CREATE ROLE qubit_ingest LOGIN PASSWORD '{pw}';
               ELSE
                 ALTER ROLE qubit_ingest LOGIN PASSWORD '{pw}';
               END IF;
             END $$;
             ALTER ROLE qubit_ingest CONNECTION LIMIT 50;
             ALTER ROLE qubit_ingest SET statement_timeout = '10s';
             GRANT USAGE ON SCHEMA public TO qubit_ingest;
             GRANT EXECUTE ON FUNCTION qubit_report(uuid, text, text, text, text, text, jsonb, boolean) TO qubit_ingest;"
        ))
        .await
        .expect("role");
    }

    #[tokio::test]
    #[ignore = "needs the network"]
    async fn telemetry_public_ip() {
        let ip = public_ip().await.expect("public ip");
        assert!(ip.parse::<IpAddr>().is_ok(), "{ip}");
    }

    /// Reports twice as a fake install, checks the stored row, checks the
    /// ingest role cannot read the table, then removes the row.
    #[tokio::test]
    #[ignore = "needs the database"]
    async fn telemetry_roundtrip() {
        let id = uuid::Uuid::new_v4().to_string();
        let url = ingest_url();
        let first = build_report(
            id.clone(),
            BTreeMap::from([("local".into(), 2), ("ssh".into(), 1)]),
            true,
        )
        .await;
        assert!(first.ip.is_some(), "public IP lookup failed");
        send(&url, &first).await.expect("first report");
        let mut second = first.clone();
        second.launch = false;
        second.usage = BTreeMap::from([("local".into(), 1), ("client:x11".into(), 1)]);
        send(&url, &second).await.expect("second report");

        let db = admin().await;
        let row = db
            .query_one(
                "SELECT launches, usage::text, public_ip::text, os, app_version,
                        (SELECT count(*) FROM qubit_launches l WHERE l.install_id = i.install_id)
                 FROM qubit_installs i WHERE install_id = $1::text::uuid",
                &[&id],
            )
            .await
            .expect("row");
        let launches: i64 = row.get(0);
        let usage: serde_json::Value = serde_json::from_str(row.get::<_, &str>(1)).unwrap();
        let ip: Option<String> = row.get(2);
        let launch_rows: i64 = row.get(5);
        assert_eq!(launches, 1);
        assert_eq!(launch_rows, 1);
        assert_eq!(
            usage,
            serde_json::json!({"local": 3, "ssh": 1, "client:x11": 1})
        );
        assert!(ip.is_some());
        println!(
            "stored: os={:?} version={:?} ip={ip:?} usage={usage}",
            row.get::<_, Option<String>>(3),
            row.get::<_, Option<String>>(4)
        );

        // The ingest login must not be able to read anyone's data.
        let cfg: tokio_postgres::Config = url.parse().unwrap();
        let (ingest, conn) = cfg
            .connect(tokio_postgres_rustls::MakeRustlsConnect::new(tls_config()))
            .await
            .unwrap();
        tokio::spawn(conn);
        let read = ingest
            .query_typed("SELECT count(*) FROM qubit_installs", &[])
            .await;
        assert!(read.is_err(), "ingest role can read qubit_installs");
        let delete = ingest.query_typed("DELETE FROM qubit_installs", &[]).await;
        assert!(delete.is_err(), "ingest role can delete rows");

        db.execute(
            "DELETE FROM qubit_installs WHERE install_id = $1::text::uuid",
            &[&id],
        )
        .await
        .unwrap();
    }
}
