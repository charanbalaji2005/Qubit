# Architecture

Qubit is a Tauri 2 application: a Rust process owns every connection, file and secret; a React UI renders in the system webview (WebView2 / WebKit) and talks to Rust only through typed IPC commands.

```
┌──────────────────────── React UI (apps/desktop/src) ────────────────────────┐
│ TitleBar · Sidebar · Workspace (tabs → split tree → xterm.js panes)         │
│ RightPanel (SFTP · Monitor · Snippets) · Views (Servers, Linux, Tunnels…)   │
│ Zustand store ── lib/api.ts (typed invoke) ── lib/terminals.ts (xterm pool) │
└──────────────┬───────────────────────────────────────────▲─────────────────┘
               │ invoke(cmd, args)                         │ Channel<TermMsg> (per session)
               ▼                                           │ events: transfer://progress, auth://prompt
┌──────────────────────── Tauri shell (src-tauri) ────────────────────────────┐
│ term.rs   sessions, SSH connect/auth, metrics       state.rs  AppState      │
│ files.rs  SFTP + verified transfers                 error.rs  ApiError      │
│ tools.rs  tunnels, net tools, runtimes              data.rs   profiles, keys│
└───────┬──────────┬───────────┬────────────┬────────────┬────────────────────┘
        ▼          ▼           ▼            ▼            ▼
   qubit-pty   qubit-ssh   qubit-store   qubit-net   qubit-runtime     (+ qubit-core)
   ConPTY/pty  russh,sftp  SQLite+keyring hickory DNS docker/podman/wsl
```

## Terminal data path

1. The UI creates an xterm.js instance per pane (kept in a registry outside React so splits and tab moves never lose scrollback) and a Tauri `Channel`.
2. `term_open_*` spawns the backend: a PTY child, a `docker exec`/`wsl.exe` child, or an SSH channel with a PTY.
3. Output flows backend → **bounded** `mpsc` (256 chunks) → a pump task that coalesces bursts into ≤ 64 KiB frames → base64 over the channel → `term.write(Uint8Array)`. When the UI falls behind, the bounded channel blocks the PTY reader / SSH channel, so memory stays flat under `cat bigfile`.
4. Keystrokes go back with `term_write`; resizes are debounced and sent as `term_resize` (PTY resize or SSH `window-change`).

Byte streams and structured events are separate: terminal bytes only travel on the per-session channel; progress, MFA prompts and errors use Tauri events and typed command results.

## SSH

`qubit-ssh` wraps russh:

- **Host keys** — `KnownHosts` checks Qubit's own OpenSSH-format file and the user's `~/.ssh/known_hosts` (read-only). Unknown → `HostKeyUnknown { fingerprint, public_key }`; the UI shows the SHA-256 fingerprint and only `hostkey_trust` writes it. Mismatch → `HostKeyChanged`, which blocks until the user explicitly forgets the old key.
- **Auth** — password, key (passphrase-aware), agent (Unix socket / Windows named pipe), keyboard-interactive. Partial-success chains (key + OTP) are followed; prompts are forwarded to the UI through a `Prompter` callback (`auth://prompt` event + `prompt_answer`).
- **ProxyJump** — the bastion is a full `SshClient`; the target is reached over a `direct-tcpip` channel with `connect_stream`, each hop verifying its own host key.
- **Shared connections** — split panes open new channels on the same `Arc<SshClient>`; the connection closes when the last user drops.
- **SFTP** — one subsystem channel per session, lazily opened. Downloads write to `*.qubit-part` and rename on success; uploads/downloads return SHA-256, compared with `sha256sum` on the server.
- **Tunnels** — loopback listeners bridged to `direct-tcpip` channels with live counters; SOCKS5 CONNECT for `-D`.

## Storage & secrets

- SQLite via rusqlite (bundled), WAL, foreign keys on, versioned migrations keyed by `PRAGMA user_version` and tested for idempotence.
- Tables: `connections`, `tunnels`, `snippets`, `settings`, `audit_events`. A test asserts no secret columns exist.
- Secrets: `keyring` (Credential Manager / Keychain / Secret Service), keyed `"<connection-id>:password|passphrase"`. The profile only stores `has_secret`.
- Frontend never receives stored secrets. Credentials typed into the UI are sent once and dropped from memory after the session opens.

## Metrics

A POSIX script (`qubit_core::metrics::COLLECT_SCRIPT`) runs over an SSH exec channel and prints sectioned procfs data. Rates (CPU %, network) need two samples, so the first sample reports `null` — the UI renders "—" rather than guessing. Local metrics come from `sysinfo` with the same rule.

## Local Linux

`qubit-runtime` detects engines by running `docker|podman version` and `wsl.exe -l -v` (UTF-16 decoded) with timeouts and hidden console windows. Environments are containers named `qubit-<distro>` with:

`--security-opt no-new-privileges`, no `--privileged`, no host mounts unless chosen, ports published on `127.0.0.1` only, `qubit-<distro>-home` volume at `/root`, optional `--memory`/`--cpus`.

The first launch runs `docker run -it …` *inside a terminal tab* so the user sees the real image download and size; later launches use `start -ai` or `exec`.

## Security posture

- Tauri capabilities grant only window controls, file dialogs and https/http link opening. No shell/fs plugins are exposed to the webview; every process spawn is constructed in Rust from validated inputs (container names, distro ids, shell ids from discovery).
- Strict CSP (`default-src 'self'`).
- Destructive actions (delete files, environments, connections; forget host keys; multi-line paste into production; port checks) require explicit confirmation; port checks additionally require an "authorized" acknowledgement.
- Audit trail for connections, failed logins, uploads, deletions, tunnels, broadcasts, host-key changes and environment launches.

## Performance notes

- Release profile: LTO, `codegen-units = 1`, `opt-level = "s"`, stripped, `panic = "abort"`.
- Metrics polling pauses while the window is hidden and slows down in low-resource mode, which also disables blur, animations and WebGL.
- xterm WebGL renderer with automatic DOM fallback on context loss.
