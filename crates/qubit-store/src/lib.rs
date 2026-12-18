//! Local-first persistence.
//!
//! * SQLite (bundled) holds profiles, tunnels, snippets, settings and an audit
//!   trail. Versioned migrations run on open.
//! * Secrets (passwords, key passphrases) go to the OS credential vault via
//!   `keyring` — Windows Credential Manager, macOS Keychain, Secret Service on
//!   Linux. The database only stores a `has_secret` flag, never the secret.

mod secrets;

pub use secrets::{SecretKind, Secrets};

use qubit_core::{AuthMethod, ConnectionProfile, EnvLabel};
use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::sync::Mutex;

#[derive(Debug, thiserror::Error)]
pub enum StoreError {
    #[error("database error: {0}")]
    Db(#[from] rusqlite::Error),
    #[error("{0}")]
    Invalid(String),
    #[error("not found")]
    NotFound,
    #[error("secure credential storage is unavailable: {0}")]
    Keyring(String),
    #[error("{0}")]
    Io(#[from] std::io::Error),
}

pub type Result<T> = std::result::Result<T, StoreError>;

const MIGRATIONS: &[&str] = &[
    // v1
    r#"
    CREATE TABLE connections (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        host TEXT NOT NULL,
        port INTEGER NOT NULL DEFAULT 22,
        username TEXT NOT NULL,
        auth TEXT NOT NULL,
        key_path TEXT,
        jump_id TEXT REFERENCES connections(id) ON DELETE SET NULL,
        folder TEXT,
        env TEXT NOT NULL DEFAULT 'none',
        tags TEXT NOT NULL DEFAULT '[]',
        favorite INTEGER NOT NULL DEFAULT 0,
        keepalive_secs INTEGER NOT NULL DEFAULT 30,
        has_secret INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        last_used_at INTEGER
    );
    CREATE TABLE tunnels (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        connection_id TEXT NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
        kind TEXT NOT NULL,
        bind_host TEXT NOT NULL DEFAULT '127.0.0.1',
        bind_port INTEGER NOT NULL,
        dest_host TEXT,
        dest_port INTEGER,
        auto_start INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE snippets (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        command TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
    );
    CREATE TABLE audit_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        at INTEGER NOT NULL,
        kind TEXT NOT NULL,
        target TEXT NOT NULL,
        detail TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX audit_at ON audit_events(at DESC);
    "#,
];

pub fn now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TunnelSpec {
    pub id: String,
    pub name: String,
    pub connection_id: String,
    /// "local" (ssh -L) or "dynamic" (ssh -D, SOCKS5)
    pub kind: String,
    pub bind_host: String,
    pub bind_port: u16,
    pub dest_host: Option<String>,
    pub dest_port: Option<u16>,
    pub auto_start: bool,
}

impl TunnelSpec {
    pub fn validate(&self) -> std::result::Result<(), String> {
        match self.kind.as_str() {
            "local" => {
                if self.dest_host.as_deref().unwrap_or("").trim().is_empty()
                    || self.dest_port.unwrap_or(0) == 0
                {
                    return Err("A local forward needs a destination host and port".into());
                }
            }
            "dynamic" => {}
            other => return Err(format!("unknown tunnel kind '{other}'")),
        }
        if self.bind_host.parse::<std::net::IpAddr>().is_err() && self.bind_host != "localhost" {
            return Err("Bind address must be an IP address".into());
        }
        Ok(())
    }

    /// True when the listener would be reachable from other machines.
    pub fn is_public_bind(&self) -> bool {
        match self.bind_host.parse::<std::net::IpAddr>() {
            Ok(ip) => !ip.is_loopback(),
            Err(_) => self.bind_host != "localhost",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Snippet {
    pub id: String,
    pub name: String,
    pub command: String,
    pub description: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AuditEvent {
    pub id: i64,
    pub at: i64,
    pub kind: String,
    pub target: String,
    pub detail: String,
}

pub struct Store {
    conn: Mutex<Connection>,
}

fn row_to_profile(r: &Row<'_>) -> rusqlite::Result<ConnectionProfile> {
    let tags: String = r.get("tags")?;
    Ok(ConnectionProfile {
        id: r.get("id")?,
        name: r.get("name")?,
        host: r.get("host")?,
        port: r.get::<_, i64>("port")? as u16,
        username: r.get("username")?,
        auth: AuthMethod::parse(&r.get::<_, String>("auth")?),
        key_path: r.get("key_path")?,
        jump_id: r.get("jump_id")?,
        folder: r.get("folder")?,
        env: EnvLabel::parse(&r.get::<_, String>("env")?),
        tags: serde_json::from_str(&tags).unwrap_or_default(),
        favorite: r.get::<_, i64>("favorite")? != 0,
        keepalive_secs: r.get::<_, i64>("keepalive_secs")? as u32,
        has_secret: r.get::<_, i64>("has_secret")? != 0,
        created_at: r.get("created_at")?,
        last_used_at: r.get("last_used_at")?,
    })
}

fn row_to_tunnel(r: &Row<'_>) -> rusqlite::Result<TunnelSpec> {
    Ok(TunnelSpec {
        id: r.get("id")?,
        name: r.get("name")?,
        connection_id: r.get("connection_id")?,
        kind: r.get("kind")?,
        bind_host: r.get("bind_host")?,
        bind_port: r.get::<_, i64>("bind_port")? as u16,
        dest_host: r.get("dest_host")?,
        dest_port: r.get::<_, Option<i64>>("dest_port")?.map(|p| p as u16),
        auto_start: r.get::<_, i64>("auto_start")? != 0,
    })
}

impl Store {
    pub fn open(path: &Path) -> Result<Self> {
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir)?;
        }
        Self::init(Connection::open(path)?)
    }

    pub fn open_in_memory() -> Result<Self> {
        Self::init(Connection::open_in_memory()?)
    }

    fn init(conn: Connection) -> Result<Self> {
        conn.pragma_update(None, "foreign_keys", "ON")?;
        conn.pragma_update(None, "journal_mode", "WAL").ok();
        let s = Self {
            conn: Mutex::new(conn),
        };
        s.migrate()?;
        Ok(s)
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Connection> {
        self.conn.lock().unwrap_or_else(|p| p.into_inner())
    }

    pub fn schema_version(&self) -> Result<i64> {
        Ok(self
            .lock()
            .query_row("PRAGMA user_version", [], |r| r.get(0))?)
    }

    fn migrate(&self) -> Result<()> {
        let mut c = self.lock();
        let current: i64 = c.query_row("PRAGMA user_version", [], |r| r.get(0))?;
        for (i, sql) in MIGRATIONS.iter().enumerate() {
            let v = i as i64 + 1;
            if v <= current {
                continue;
            }
            let tx = c.transaction()?;
            tx.execute_batch(sql)?;
            tx.pragma_update(None, "user_version", v)?;
            tx.commit()?;
            tracing::info!("database migrated to v{v}");
        }
        Ok(())
    }

    // ---- connections -------------------------------------------------------

    pub fn list_connections(&self) -> Result<Vec<ConnectionProfile>> {
        let c = self.lock();
        let mut st = c.prepare(
            "SELECT * FROM connections ORDER BY favorite DESC, lower(folder), lower(name)",
        )?;
        let rows = st
            .query_map([], row_to_profile)?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    }

    pub fn get_connection(&self, id: &str) -> Result<ConnectionProfile> {
        self.lock()
            .query_row(
                "SELECT * FROM connections WHERE id = ?1",
                [id],
                row_to_profile,
            )
            .optional()?
            .ok_or(StoreError::NotFound)
    }

    /// Insert or update. Assigns an id and timestamps for new profiles.
    pub fn save_connection(&self, mut p: ConnectionProfile) -> Result<ConnectionProfile> {
        if p.id.is_empty() {
            p.id = uuid::Uuid::new_v4().to_string();
            p.created_at = now();
        }
        p.validate().map_err(StoreError::Invalid)?;
        if let Some(j) = &p.jump_id {
            // prevent cycles: walk the jump chain
            let mut seen = vec![p.id.clone()];
            let mut cur = Some(j.clone());
            while let Some(id) = cur {
                if seen.contains(&id) {
                    return Err(StoreError::Invalid("Jump hosts form a loop".into()));
                }
                seen.push(id.clone());
                cur = self
                    .get_connection(&id)
                    .map_err(|_| StoreError::Invalid("Jump host not found".into()))?
                    .jump_id;
            }
        }
        self.lock().execute(
            "INSERT INTO connections (id,name,host,port,username,auth,key_path,jump_id,folder,env,tags,favorite,keepalive_secs,has_secret,created_at,last_used_at)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16)
             ON CONFLICT(id) DO UPDATE SET name=?2,host=?3,port=?4,username=?5,auth=?6,key_path=?7,jump_id=?8,folder=?9,env=?10,tags=?11,favorite=?12,keepalive_secs=?13,has_secret=?14",
            params![
                p.id, p.name.trim(), p.host.trim(), p.port as i64, p.username.trim(), p.auth.as_str(),
                p.key_path, p.jump_id, p.folder.as_deref().map(str::trim).filter(|f| !f.is_empty()),
                p.env.as_str(), serde_json::to_string(&p.tags).unwrap_or_else(|_| "[]".into()),
                p.favorite as i64, p.keepalive_secs as i64, p.has_secret as i64, p.created_at, p.last_used_at
            ],
        )?;
        self.get_connection(&p.id)
    }

    pub fn set_has_secret(&self, id: &str, has: bool) -> Result<()> {
        self.lock().execute(
            "UPDATE connections SET has_secret=?2 WHERE id=?1",
            params![id, has as i64],
        )?;
        Ok(())
    }

    pub fn touch_connection(&self, id: &str) -> Result<()> {
        self.lock().execute(
            "UPDATE connections SET last_used_at=?2 WHERE id=?1",
            params![id, now()],
        )?;
        Ok(())
    }

    pub fn delete_connection(&self, id: &str) -> Result<()> {
        let n = self
            .lock()
            .execute("DELETE FROM connections WHERE id=?1", [id])?;
        if n == 0 {
            return Err(StoreError::NotFound);
        }
        Ok(())
    }

    // ---- tunnels -------------------------------------------------------------

    pub fn list_tunnels(&self) -> Result<Vec<TunnelSpec>> {
        let c = self.lock();
        let mut st = c.prepare("SELECT * FROM tunnels ORDER BY lower(name)")?;
        let rows = st
            .query_map([], row_to_tunnel)?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    }

    pub fn get_tunnel(&self, id: &str) -> Result<TunnelSpec> {
        self.lock()
            .query_row("SELECT * FROM tunnels WHERE id=?1", [id], row_to_tunnel)
            .optional()?
            .ok_or(StoreError::NotFound)
    }

    pub fn save_tunnel(&self, mut t: TunnelSpec) -> Result<TunnelSpec> {
        if t.id.is_empty() {
            t.id = uuid::Uuid::new_v4().to_string();
        }
        t.validate().map_err(StoreError::Invalid)?;
        self.lock().execute(
            "INSERT INTO tunnels (id,name,connection_id,kind,bind_host,bind_port,dest_host,dest_port,auto_start)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9)
             ON CONFLICT(id) DO UPDATE SET name=?2,connection_id=?3,kind=?4,bind_host=?5,bind_port=?6,dest_host=?7,dest_port=?8,auto_start=?9",
            params![t.id, t.name, t.connection_id, t.kind, t.bind_host, t.bind_port as i64, t.dest_host, t.dest_port.map(|p| p as i64), t.auto_start as i64],
        )?;
        Ok(t)
    }

    pub fn delete_tunnel(&self, id: &str) -> Result<()> {
        self.lock()
            .execute("DELETE FROM tunnels WHERE id=?1", [id])?;
        Ok(())
    }

    // ---- snippets ------------------------------------------------------------

    pub fn list_snippets(&self) -> Result<Vec<Snippet>> {
        let c = self.lock();
        let mut st =
            c.prepare("SELECT id,name,command,description FROM snippets ORDER BY lower(name)")?;
        let rows = st
            .query_map([], |r| {
                Ok(Snippet {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    command: r.get(2)?,
                    description: r.get(3)?,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    }

    pub fn save_snippet(&self, mut s: Snippet) -> Result<Snippet> {
        if s.name.trim().is_empty() || s.command.trim().is_empty() {
            return Err(StoreError::Invalid(
                "A snippet needs a name and a command".into(),
            ));
        }
        if s.id.is_empty() {
            s.id = uuid::Uuid::new_v4().to_string();
        }
        self.lock().execute(
            "INSERT INTO snippets (id,name,command,description) VALUES (?1,?2,?3,?4)
             ON CONFLICT(id) DO UPDATE SET name=?2,command=?3,description=?4",
            params![s.id, s.name, s.command, s.description],
        )?;
        Ok(s)
    }

    pub fn delete_snippet(&self, id: &str) -> Result<()> {
        self.lock()
            .execute("DELETE FROM snippets WHERE id=?1", [id])?;
        Ok(())
    }

    // ---- settings ------------------------------------------------------------

    pub fn get_setting(&self, key: &str) -> Result<Option<serde_json::Value>> {
        let v: Option<String> = self
            .lock()
            .query_row("SELECT value FROM settings WHERE key=?1", [key], |r| {
                r.get(0)
            })
            .optional()?;
        Ok(v.and_then(|s| serde_json::from_str(&s).ok()))
    }

    pub fn set_setting(&self, key: &str, value: &serde_json::Value) -> Result<()> {
        self.lock().execute(
            "INSERT INTO settings (key,value) VALUES (?1,?2) ON CONFLICT(key) DO UPDATE SET value=?2",
            params![key, value.to_string()],
        )?;
        Ok(())
    }

    pub fn all_settings(&self) -> Result<serde_json::Map<String, serde_json::Value>> {
        let c = self.lock();
        let mut st = c.prepare("SELECT key, value FROM settings")?;
        let mut map = serde_json::Map::new();
        for row in st.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))? {
            let (k, v) = row?;
            if let Ok(v) = serde_json::from_str(&v) {
                map.insert(k, v);
            }
        }
        Ok(map)
    }

    // ---- audit ---------------------------------------------------------------

    pub fn audit(&self, kind: &str, target: &str, detail: &str) {
        let r = self.lock().execute(
            "INSERT INTO audit_events (at,kind,target,detail) VALUES (?1,?2,?3,?4)",
            params![now(), kind, target, detail],
        );
        if let Err(e) = r {
            tracing::warn!("audit write failed: {e}");
        }
    }

    pub fn audit_log(&self, limit: u32) -> Result<Vec<AuditEvent>> {
        let c = self.lock();
        let mut st = c.prepare(
            "SELECT id,at,kind,target,detail FROM audit_events ORDER BY id DESC LIMIT ?1",
        )?;
        let rows = st
            .query_map([limit], |r| {
                Ok(AuditEvent {
                    id: r.get(0)?,
                    at: r.get(1)?,
                    kind: r.get(2)?,
                    target: r.get(3)?,
                    detail: r.get(4)?,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn profile(name: &str) -> ConnectionProfile {
        ConnectionProfile {
            id: String::new(),
            name: name.into(),
            host: "203.0.113.7".into(),
            port: 22,
            username: "ubuntu".into(),
            auth: AuthMethod::PrivateKey,
            key_path: Some("~/.ssh/id_ed25519".into()),
            jump_id: None,
            folder: Some("Cloud VPS".into()),
            env: EnvLabel::Production,
            tags: vec!["web".into()],
            favorite: false,
            keepalive_secs: 30,
            has_secret: false,
            created_at: 0,
            last_used_at: None,
        }
    }

    #[test]
    fn migrations_are_idempotent_on_disk() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("q.db");
        {
            let s = Store::open(&path).unwrap();
            assert_eq!(s.schema_version().unwrap(), MIGRATIONS.len() as i64);
            s.save_connection(profile("a")).unwrap();
        }
        let s = Store::open(&path).unwrap();
        assert_eq!(s.list_connections().unwrap().len(), 1);
    }

    #[test]
    fn connection_crud_and_jump_loop_detection() {
        let s = Store::open_in_memory().unwrap();
        let a = s.save_connection(profile("bastion")).unwrap();
        assert!(!a.id.is_empty());
        let mut b = profile("db");
        b.jump_id = Some(a.id.clone());
        let b = s.save_connection(b).unwrap();
        let mut a2 = a.clone();
        a2.jump_id = Some(b.id.clone());
        assert!(matches!(s.save_connection(a2), Err(StoreError::Invalid(_))));
        s.touch_connection(&b.id).unwrap();
        assert!(s.get_connection(&b.id).unwrap().last_used_at.is_some());
        s.delete_connection(&a.id).unwrap();
        // ON DELETE SET NULL
        assert_eq!(s.get_connection(&b.id).unwrap().jump_id, None);
        assert_eq!(
            s.get_connection(&b.id).unwrap().tags,
            vec!["web".to_string()]
        );
    }

    #[test]
    fn invalid_profiles_are_rejected() {
        let s = Store::open_in_memory().unwrap();
        let mut p = profile("x");
        p.host = "bad host".into();
        assert!(s.save_connection(p).is_err());
    }

    #[test]
    fn schema_has_no_secret_columns() {
        let s = Store::open_in_memory().unwrap();
        let c = s.lock();
        let mut st = c
            .prepare("SELECT name FROM pragma_table_info('connections')")
            .unwrap();
        let cols: Vec<String> = st
            .query_map([], |r| r.get(0))
            .unwrap()
            .map(|r| r.unwrap())
            .collect();
        for c in &cols {
            assert!(
                !c.contains("password") && !c.contains("passphrase") && !c.contains("secret_value"),
                "{c}"
            );
        }
    }

    #[test]
    fn tunnels_snippets_settings_audit() {
        let s = Store::open_in_memory().unwrap();
        let c = s.save_connection(profile("a")).unwrap();
        let t = s
            .save_tunnel(TunnelSpec {
                id: String::new(),
                name: "postgres".into(),
                connection_id: c.id.clone(),
                kind: "local".into(),
                bind_host: "127.0.0.1".into(),
                bind_port: 15432,
                dest_host: Some("10.0.0.4".into()),
                dest_port: Some(5432),
                auto_start: false,
            })
            .unwrap();
        assert!(!t.is_public_bind());
        let mut bad = t.clone();
        bad.dest_port = None;
        assert!(s.save_tunnel(bad).is_err());
        assert_eq!(s.list_tunnels().unwrap().len(), 1);
        s.delete_connection(&c.id).unwrap();
        assert_eq!(s.list_tunnels().unwrap().len(), 0, "cascade");

        s.save_snippet(Snippet {
            id: String::new(),
            name: "disk".into(),
            command: "df -h".into(),
            description: String::new(),
        })
        .unwrap();
        assert_eq!(s.list_snippets().unwrap().len(), 1);

        s.set_setting("theme", &serde_json::json!("light")).unwrap();
        assert_eq!(
            s.get_setting("theme").unwrap(),
            Some(serde_json::json!("light"))
        );
        assert_eq!(s.all_settings().unwrap().len(), 1);

        s.audit("connect", "web", "ok");
        assert_eq!(s.audit_log(10).unwrap()[0].kind, "connect");
    }
}
