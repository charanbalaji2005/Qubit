<p align="center"><img src="apps/desktop/src-tauri/icons/128x128@2x.png" width="96" alt="Qubit"></p>
<h1 align="center">Qubit</h1>
<p align="center">A local-first terminal, SSH and DevOps workspace — a classic, dense desktop interface in the style of MobaXterm.</p>

![Qubit with a split SSH session, live server monitor and SFTP](docs/screenshots/workspace.png)

Qubit is a native desktop app built with **Rust + Tauri 2 + React/TypeScript**. Everything runs on your machine: no account, no subscription, no cloud backend.

| SSH + SFTP + live monitor | New session picker | Sessions tree |
|---|---|---|
| ![](docs/screenshots/ssh-sftp.png) | ![](docs/screenshots/new-session.png) | ![](docs/screenshots/sessions.png) |

The Linux `.deb` installer is **5.2 MB** — Tauri uses the system webview, and Linux images are pulled on demand instead of bundled.

## Download

**Website: <https://qubit-windows-download.onrender.com>**

Installers for **Windows** (x64, ARM64), **macOS** (Apple Silicon, Intel) and **Linux** (x64, ARM64) are attached to the [latest release](https://github.com/charanbalaji2005/Qubit/releases/latest):

| Platform | Files |
| --- | --- |
| Windows | `*-setup.exe` (NSIS) or `*.msi` |
| macOS | `*.dmg` (`aarch64` for Apple Silicon, `x64` for Intel) |
| Linux | `*.AppImage`, `*.deb` (Debian/Ubuntu) or `*.rpm` (Fedora/RHEL) |

Every release also has `SHA256SUMS.txt`. The builds are unsigned: on Windows choose **More info → Run anyway**, on macOS right-click the app and choose **Open** the first time.

### Classic desktop sessions

Use **Session** to open SSH, a local shell, WSL, Linux containers, RDP, VNC, a web address or a command-line client. Use **Terminal** to duplicate a session or export its current scrollback. Exported text can contain sensitive terminal output.

Remote sessions work without installing Linux. New WSL and container environments ask before setup. Choosing Skip leaves the environment uninstalled.

| Option | Local requirements |
| --- | --- |
| SSH and graphical SFTP | Built into Qubit |
| X11 | OpenSSH, an X server and SSH forwarding support. On Windows DISPLAY defaults to localhost:0.0 if unset. |
| Serial | Direct 8N1 device access. Use COM3 on Windows or /dev/ttyUSB0 on Linux. |
| Mosh | Local mosh and remote mosh-server |
| FTP | Built-in passive listing, upload and download. Files are limited to 16 MiB. |
| Rlogin, Telnet, Raw TCP | Built-in streams. Rlogin uses an unprivileged source port and may be rejected by legacy hosts. |
| VNC | Built-in viewer with a direct connection. No proxy is required. |
| Browser | Dedicated Qubit webview for HTTP and HTTPS. |
| RDP | System RDP client |

FTP, Rlogin, Telnet and raw TCP are unencrypted. Use SSH/SFTP for sensitive information. Use VNC on trusted networks or through an SSH tunnel. The viewer uses [noVNC 1.7.0](https://github.com/novnc/noVNC/tree/v1.7.0) with [license notices](apps/desktop/public/licenses/noVNC/LICENSE.txt).

Command-line tools must be on PATH. Qubit does not distribute MobaXterm, its plugins or its license.

PowerShell and cmd use Windows' built-in shells. For containers, start Docker Desktop in Linux mode or start Podman. Images download on first use. To test CentOS and Fedora with Docker on a clean machine, run `cargo test -p qubit-desktop docker_distro_pty -- --ignored` after pulling both catalog images.

The website in [`website/`](website) is a static site. The Render blueprint ([`render.yaml`](render.yaml)) builds it with `scripts/build-website.sh`, and its download buttons link to the files on the latest GitHub release. To host your own copy, [deploy it on Render](https://render.com/deploy?repo=https://github.com/charanbalaji2005/Qubit).

## What works today (milestone 1)

| Area | Features |
|---|---|
| **Terminals** | Real PTY shells (ConPTY on Windows, openpty on Unix) for PowerShell, cmd, Git Bash, WSL, bash, zsh, fish, nushell. Tabs, horizontal/vertical splits, drag-to-resize panes, find in scrollback, copy-on-select, right-click paste, clickable links, Unicode 11, GPU (WebGL) rendering with automatic fallback. |
| **SSH** | Pure-Rust SSH (russh): password, private key (OpenSSH/PEM/PuTTY, RSA/Ed25519/ECDSA, encrypted keys), SSH agent (incl. Windows OpenSSH agent), keyboard-interactive / MFA prompts, **ProxyJump** jump hosts, keepalives. Strict **host-key verification** with fingerprint review; changed keys block the connection. Honors your `~/.ssh/known_hosts` read-only. |
| **Split = same login** | Splitting an SSH pane opens a second shell on the *same authenticated connection* — no second password or OTP. |
| **SFTP** | File panel that follows the active SSH tab: browse, upload (button or drag & drop from your OS), download, rename, chmod, recursive delete, quick text editing with conflict check. Every transfer is **SHA-256 verified** against `sha256sum` on the server. Atomic downloads (no half-written files). |
| **MultiExec** | Broadcast keystrokes to every pane in a tab, with a banner listing targets and a red warning when a production server is included. Snippets run in one pane or all of them. |
| **Live monitoring** | Status bar and Monitor panel show real CPU, memory, swap, disk, network throughput, load, uptime, SSH round-trip time and NVIDIA GPUs (via `nvidia-smi`) — read from `/proc` on the server. Missing values show "—"; nothing is ever estimated. |
| **Connection doctor** | Step-by-step DNS → TCP → SSH-banner diagnosis with timings, so you know whether a failure is DNS, a firewall or the server. |
| **Tunnels** | Local (`-L`) and SOCKS5 dynamic (`-D`) forwarding with live byte counters. Binds to `127.0.0.1` by default; a warning appears if you expose one to the network. |
| **Local Linux** | Detects WSL 2, Docker and Podman. Launch Ubuntu, Debian, Fedora, Red Hat UBI, CentOS Stream, Rocky, Alma, Oracle, Arch, Alpine, openSUSE, Kali, Amazon Linux, Nix and Gentoo as unprivileged containers with a persistent home volume — or install WSL distributions. Free; nothing runs in the cloud. |
| **Network tools** | TCP ping, DNS (A/AAAA/MX/TXT/NS/SOA/SRV/CAA/CNAME) and reverse DNS, authorized port check, IPv4/IPv6 subnet calculator, local interfaces. |
| **Interface** | Dark desktop layout: menu bar, toolbar, side panel with Sessions / SFTP / Tools / Macros / Monitor tabs, numbered session tabs and a Home tab with quick connect and session recovery. Flat colour-coded icons; tab icons that follow the OS each server reports; session banner built from real system data; Session settings dialog (SSH, shell, WSL, Linux container, RDP, VNC); live remote-monitoring status bar; notifications; focus mode. |
| **Remote desktops** | VNC opens in Qubit. RDP opens in the system client. Both remember recent destinations. |
| **Containers** | Docker/Podman container list with start, stop, restart and an interactive shell tab. |
| **Organisation** | Saved connections with folders, tags, favorites, environment labels (production/staging/dev/research), `~/.ssh/config` import, copyable `ssh` commands (never containing secrets), command palette (<kbd>Ctrl</kbd>+<kbd>K</kbd>). |
| **Security** | Passwords and passphrases live only in the OS keychain (Windows Credential Manager, macOS Keychain, Secret Service). SQLite stores references, never secrets. Audit log of connections, transfers, deletions, tunnels and broadcasts. Least-privilege Tauri capabilities and a strict CSP. |

See [docs/ROADMAP.md](docs/ROADMAP.md) for the full feature matrix, including what is planned next (cloud provider APIs, RDP/VNC, Docker/Kubernetes GUIs…).

## Quick start (development)

Prerequisites: **Rust** (stable), **Node 22** and **pnpm 10**, plus the [Tauri 2 system prerequisites](https://v2.tauri.app/start/prerequisites/) for your OS (WebView2 on Windows; `libwebkit2gtk-4.1-dev` and friends on Linux; Xcode command-line tools on macOS).

```bash
pnpm install
pnpm dev            # starts Vite + the Tauri app with hot reload
```

Build installers for your platform:

```bash
pnpm build          # → target/release/bundle/{nsis,msi,deb,rpm,appimage,dmg}
```

## Tests

```bash
cargo test --workspace                       # unit tests (PTY, parsers, storage, net, runtime)
sudo -E cargo test -p qubit-ssh              # + end-to-end SSH/SFTP/tunnel tests against a real sshd
pnpm --filter qubit-desktop test             # frontend unit tests
pnpm --filter qubit-desktop lint && pnpm --filter qubit-desktop typecheck
```

The SSH integration test starts a throwaway OpenSSH server on a random loopback port and exercises host-key trust and change detection, key and passphrase auth, exec, PTY shells with resize, SFTP round trips with checksums, local and SOCKS forwarding, ProxyJump and remote metrics. It skips itself when `sshd` or root is unavailable; CI runs it.

## Repository layout

```
crates/
  qubit-core      shared models, ssh-command builder, ~/.ssh/config parser, metrics parser
  qubit-pty       local pseudo-terminals and shell discovery
  qubit-ssh       SSH client, host keys, SFTP, tunnels (russh)
  qubit-store     SQLite (versioned migrations) + OS keychain secrets
  qubit-net       ping, DNS, port check, subnet math, connection doctor
  qubit-runtime   WSL/Docker/Podman detection, distro catalog, Linux environments, local metrics
apps/desktop
  src/            React + TypeScript UI (xterm.js, Zustand, Radix, Tailwind)
  src-tauri/      Tauri 2 shell: IPC commands, state, capabilities
.github/workflows CI (fmt, clippy, tests, audits, 6-target builds) and signed releases
scripts/          installer size gate (700 MB budget)
docs/             architecture, roadmap, screenshots
```

More: [Architecture](docs/ARCHITECTURE.md) · [Roadmap & feature matrix](docs/ROADMAP.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)

## License

Apache-2.0 (see [LICENSE](LICENSE)). [Distribution icons](apps/desktop/public/distro-logos/README.md) come from Simple Icons. Names and logos belong to their respective owners. The penguin in the Qubit app icon is based on Tux by Larry Ewing, drawn with The GIMP.
