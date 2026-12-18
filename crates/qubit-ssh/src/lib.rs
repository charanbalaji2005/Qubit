//! Qubit's SSH engine.
//!
//! * [`SshClient`] — connection with strict host-key verification, password,
//!   private-key, agent and keyboard-interactive (MFA) authentication, and
//!   ProxyJump through another [`SshClient`].
//! * [`ShellHandle`] — interactive PTY shell streamed as [`qubit_core::TermEvent`]s.
//! * [`SftpClient`] — file browsing and resumable-progress transfers.
//! * [`tunnel`] — local (`-L`) and dynamic SOCKS5 (`-D`) forwarding bound to
//!   loopback by default.

mod client;
mod error;
mod hostkeys;
mod sftp;
mod shell;
pub mod tunnel;

pub use client::{AuthSecret, ConnectOptions, ExecOutput, PromptRequest, Prompter, SshClient};
pub use error::{HostKeyInfo, SshError};
pub use hostkeys::{KnownHostEntry, KnownHosts};
pub use sftp::{RemoteEntry, RemoteKind, SftpClient, TransferProgress};
pub use shell::ShellHandle;
