//! Local terminal sessions backed by a real pseudo-terminal.
//!
//! Output is read on a dedicated OS thread (PTY reads are blocking) and pushed
//! into a *bounded* tokio channel, which gives natural backpressure: when the
//! UI falls behind, the reader blocks instead of buffering without limit.

mod shells;

pub use shells::{discover_shells, ShellInfo, ShellKind};

use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};
use qubit_core::{TermEvent, TermSize};
use std::io::{Read, Write};
use std::sync::{Arc, Mutex};
use tokio::sync::mpsc;

#[derive(Debug, thiserror::Error)]
pub enum PtyError {
    #[error("could not open a pseudo-terminal: {0}")]
    Open(String),
    #[error("could not start '{program}': {reason}")]
    Spawn { program: String, reason: String },
    #[error("terminal I/O failed: {0}")]
    Io(String),
}

/// What to run inside the PTY.
#[derive(Debug, Clone, Default)]
pub struct SpawnSpec {
    pub program: String,
    pub args: Vec<String>,
    pub cwd: Option<String>,
    pub env: Vec<(String, String)>,
}

pub struct PtySession {
    master: Mutex<Box<dyn MasterPty + Send>>,
    writer: Mutex<Box<dyn Write + Send>>,
    killer: Mutex<Box<dyn ChildKiller + Send + Sync>>,
    pid: Option<u32>,
}

/// Capacity of the output channel, in chunks (each chunk is <= 16 KiB).
pub const OUTPUT_CHANNEL_CAPACITY: usize = 256;

impl PtySession {
    /// Spawn `spec` in a new PTY. Returns the session and the receiving end of
    /// its event stream (`Data` chunks followed by exactly one `Exit`).
    pub fn spawn(
        spec: &SpawnSpec,
        size: TermSize,
    ) -> Result<(Arc<PtySession>, mpsc::Receiver<TermEvent>), PtyError> {
        let pty = native_pty_system();
        let pair = pty
            .openpty(PtySize {
                rows: size.rows,
                cols: size.cols,
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| PtyError::Open(e.to_string()))?;

        let mut cmd = CommandBuilder::new(&spec.program);
        cmd.args(&spec.args);
        if let Some(cwd) = &spec.cwd {
            cmd.cwd(cwd);
        } else if let Some(home) = home_dir() {
            cmd.cwd(home);
        }
        cmd.env("TERM", "xterm-256color");
        cmd.env("COLORTERM", "truecolor");
        cmd.env("TERM_PROGRAM", "Qubit");
        for (k, v) in &spec.env {
            cmd.env(k, v);
        }

        let mut child = pair.slave.spawn_command(cmd).map_err(|e| PtyError::Spawn {
            program: spec.program.clone(),
            reason: e.to_string(),
        })?;
        // The slave must be dropped in the parent, otherwise EOF never arrives.
        drop(pair.slave);

        let pid = child.process_id();
        let killer = child.clone_killer();
        let mut reader = pair
            .master
            .try_clone_reader()
            .map_err(|e| PtyError::Io(e.to_string()))?;
        let writer = pair
            .master
            .take_writer()
            .map_err(|e| PtyError::Io(e.to_string()))?;

        let (tx, rx) = mpsc::channel(OUTPUT_CHANNEL_CAPACITY);

        let data_tx = tx.clone();
        let reader_thread = std::thread::Builder::new()
            .name(format!("qubit-pty-read-{}", pid.unwrap_or(0)))
            .spawn(move || {
                let mut buf = vec![0u8; 16 * 1024];
                loop {
                    match reader.read(&mut buf) {
                        Ok(0) => break,
                        Ok(n) => {
                            if data_tx
                                .blocking_send(TermEvent::Data(buf[..n].to_vec()))
                                .is_err()
                            {
                                break;
                            }
                        }
                        Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
                        Err(_) => break,
                    }
                }
            })
            .map_err(|e| PtyError::Io(e.to_string()))?;

        std::thread::Builder::new()
            .name(format!("qubit-pty-wait-{}", pid.unwrap_or(0)))
            .spawn(move || {
                let code = child.wait().ok().map(|s| s.exit_code() as i32);
                // Let the reader drain remaining output before reporting exit.
                // ConPTY keeps the read side open until the pseudoconsole is
                // closed, so on Windows give it a short grace period instead.
                #[cfg(not(windows))]
                let _ = reader_thread.join();
                #[cfg(windows)]
                {
                    drop(reader_thread);
                    std::thread::sleep(std::time::Duration::from_millis(150));
                }
                let _ = tx.blocking_send(TermEvent::Exit(code));
            })
            .map_err(|e| PtyError::Io(e.to_string()))?;

        Ok((
            Arc::new(PtySession {
                master: Mutex::new(pair.master),
                writer: Mutex::new(writer),
                killer: Mutex::new(killer),
                pid,
            }),
            rx,
        ))
    }

    pub fn pid(&self) -> Option<u32> {
        self.pid
    }

    pub fn write(&self, data: &[u8]) -> Result<(), PtyError> {
        let mut w = self
            .writer
            .lock()
            .map_err(|_| PtyError::Io("writer poisoned".into()))?;
        w.write_all(data)
            .and_then(|_| w.flush())
            .map_err(|e| PtyError::Io(e.to_string()))
    }

    pub fn resize(&self, size: TermSize) -> Result<(), PtyError> {
        let m = self
            .master
            .lock()
            .map_err(|_| PtyError::Io("pty poisoned".into()))?;
        m.resize(PtySize {
            rows: size.rows.max(1),
            cols: size.cols.max(1),
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| PtyError::Io(e.to_string()))
    }

    pub fn kill(&self) {
        if let Ok(mut k) = self.killer.lock() {
            let _ = k.kill();
        }
    }
}

impl Drop for PtySession {
    fn drop(&mut self) {
        self.kill();
    }
}

pub(crate) fn home_dir() -> Option<String> {
    std::env::var("HOME")
        .ok()
        .or_else(|| std::env::var("USERPROFILE").ok())
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::time::Duration;

    async fn collect(mut rx: mpsc::Receiver<TermEvent>) -> (String, Option<i32>) {
        let mut out = Vec::new();
        let mut code = None;
        while let Ok(Some(ev)) = tokio::time::timeout(Duration::from_secs(10), rx.recv()).await {
            match ev {
                TermEvent::Data(d) => out.extend(d),
                TermEvent::Exit(c) => {
                    code = c;
                    break;
                }
            }
        }
        (String::from_utf8_lossy(&out).into_owned(), code)
    }

    #[tokio::test]
    async fn runs_command_and_reports_exit_code() {
        let spec = SpawnSpec {
            program: "/bin/sh".into(),
            args: vec!["-c".into(), "printf 'hello-qubit'; exit 3".into()],
            ..Default::default()
        };
        let (_s, rx) = PtySession::spawn(&spec, TermSize::default()).unwrap();
        let (out, code) = collect(rx).await;
        assert!(out.contains("hello-qubit"), "{out:?}");
        assert_eq!(code, Some(3));
    }

    #[tokio::test]
    async fn interactive_input_and_resize() {
        let spec = SpawnSpec {
            program: "/bin/sh".into(),
            ..Default::default()
        };
        let (s, rx) = PtySession::spawn(&spec, TermSize { cols: 80, rows: 24 }).unwrap();
        s.resize(TermSize {
            cols: 100,
            rows: 40,
        })
        .unwrap();
        s.write(b"stty size; echo marker-$((6*7)); exit 0\n")
            .unwrap();
        let (out, code) = collect(rx).await;
        assert!(out.contains("40 100"), "{out:?}");
        assert!(out.contains("marker-42"), "{out:?}");
        assert_eq!(code, Some(0));
    }

    #[tokio::test]
    async fn spawn_failure_is_reported() {
        let spec = SpawnSpec {
            program: "/definitely/not/here".into(),
            ..Default::default()
        };
        assert!(PtySession::spawn(&spec, TermSize::default()).is_err());
    }
}
