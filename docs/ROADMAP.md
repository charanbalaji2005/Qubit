# Roadmap and feature matrix

Qubit follows the NexusTerm product spec, delivered in milestones. A feature is only marked **Implemented** when code exists and its tests pass; "Verified here" means it was exercised end-to-end while building milestone 1 (Linux, against a real OpenSSH server).

Legend: ✅ yes · 🟡 partial · ⬜ not yet · — not applicable

## Milestone 1 — Terminal + SSH core (this release)

| Feature | Implemented | Unit tested | Integration tested | Verified here | Notes |
|---|---|---|---|---|---|
| Local PTY shells (bash/zsh/fish/nu/sh) | ✅ | ✅ | — | ✅ | |
| PowerShell / cmd / Git Bash via ConPTY | ✅ | 🟡 | ⬜ | ⬜ | Built in CI for Windows; needs a manual pass on Windows 10/11 |
| WSL distributions (open / install) | ✅ | ✅ (parser) | ⬜ | ⬜ | Windows only |
| Tabs, splits, resizable panes | ✅ | ✅ (layout) | — | ✅ | |
| Terminal search, links, copy/paste, Unicode 11, WebGL | ✅ | — | — | ✅ | |
| SSH password / key / encrypted key | ✅ | — | ✅ | ✅ | |
| SSH agent (Unix socket, Windows OpenSSH pipe) | ✅ | — | ⬜ | ⬜ | Pageant not yet |
| Keyboard-interactive / MFA prompts | ✅ | — | ⬜ | ⬜ | Needs a PAM/OTP test server in CI |
| Host-key verification, change blocking | ✅ | ✅ | ✅ | ✅ | |
| ProxyJump | ✅ | — | ✅ | ⬜ | |
| Shared connection for split panes | ✅ | — | — | ✅ | |
| SFTP browse / upload / download / rename / chmod / delete | ✅ | — | ✅ | ✅ | |
| Drag-and-drop upload, SHA-256 verification | ✅ | — | ✅ (hash) | 🟡 | |
| Quick text editor with conflict check | ✅ | — | — | ⬜ | Monaco planned for M3 |
| Local `-L` and SOCKS `-D` tunnels | ✅ | ✅ (SOCKS) | ✅ | ⬜ | Remote `-R` planned |
| Remote metrics (CPU, mem, disk, net, load, GPU) | ✅ | ✅ | ✅ | ✅ | GPU via `nvidia-smi` |
| Local metrics | ✅ | ✅ | — | ✅ | |
| Connection doctor | ✅ | ✅ | — | ✅ | |
| TCP ping, DNS, reverse DNS, port check, subnet calc, interfaces | ✅ | ✅ | — | ✅ | |
| MultiExec broadcast + snippets | ✅ | — | — | ⬜ | |
| `~/.ssh/config` import | ✅ | ✅ | — | ⬜ | |
| Docker/Podman Linux environments | ✅ | ✅ (args) | ⬜ | ⬜ | Registry access was unavailable in the build sandbox |
| OS keychain secrets | ✅ | — | ⬜ | ⬜ | Needs a desktop session (Secret Service/Keychain/Credential Manager) |
| SQLite migrations, audit log | ✅ | ✅ | — | ✅ | |
| RDP/VNC via the system client | ✅ | ✅ (client selection) | ⬜ | 🟡 | Error path verified; no client installed in the build VM |
| Container list / start / stop / shell | ✅ | ✅ | ⬜ | ⬜ | |
| Colored icon system, session banner, New Session picker, Sessions tree, notifications | ✅ | — | — | ✅ | |
| CI (fmt, clippy, tests, audits, 6-target builds), signed releases, SBOM, 700 MB size gate | ✅ | — | — | 🟡 | Workflows written; first run happens on your GitHub repo |

## Milestone 2 — Cloud & local infrastructure

- `CloudProvider` trait with a capability matrix; adapters for Hetzner, DigitalOcean, Vultr, Linode, AWS EC2/Lightsail, Azure, GCE, Oracle (Always Free aware), Scaleway, UpCloud, OVHcloud, Proxmox, OpenStack. Instance wizard with real machine types/images, cost estimates, **explicit confirmation before anything billable**, async provisioning states, auto-created SSH profiles.
- Separate workload integrations for Render, Railway, Fly.io; GPU clouds (RunPod, Vast.ai, Lambda).
- Docker/Podman GUI (containers, images, logs, compose), image pull progress in-app.
- First-run onboarding wizard (runtime check → distro selection → resources → install), download manager with checksum/digest verification.
- Serial terminals, remote port forwarding (`-R`), Pageant, PuTTY session import.

## Milestone 3 — DevOps & remote desktop

- Kubernetes console (kube-rs): contexts, workloads, logs, exec, port-forward, Helm.
- RDP (IronRDP) and VNC tabs; X11 forwarding.
- CI/CD dashboards (GitHub Actions, GitLab), Git panel.
- OpenTofu/Terraform plan visualisation with approval gates; Ansible runs.
- Monaco editor; database clients over SSH tunnels.
- AI assistant (Ollama / Groq / OpenAI-compatible) with secret redaction and approve-before-run.

## Milestone 4 — Platform

- WebAssembly plugin system (Wasmtime, signed manifests, capability permissions).
- Optional hosted terminals (Axum control plane, gVisor/Kata/microVM workers, quotas). Only with funded capacity — never advertised as unlimited or free without enforceable limits.
- Signed auto-updates with stable and beta channels.

## Measured on the milestone-1 build

Linux x86_64 release build (LTO, stripped), measured in a headless VM:

| Metric | Value |
|---|---|
| `.deb` installer | **5.2 MB** |
| App binary | 10.9 MB |
| Idle memory (app + WebKit web/network processes, software rendering) | ≈ 370 MB RSS total, of which the Qubit process is ≈ 140 MB |

Memory on a desktop with GPU compositing will differ; re-measure per platform before quoting figures. Windows and macOS installers are built by CI and are not measured yet.

## Installer size budget

The CI gate fails any installer over **700 MB**. Linux images are never bundled; they are pulled on demand by the container engine or WSL. Expect the desktop installer itself to be well under 50 MB because Tauri uses the system webview.
