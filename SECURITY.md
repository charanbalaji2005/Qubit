# Security policy

Please report vulnerabilities privately through GitHub Security Advisories on this repository rather than in public issues. Include a description, affected version and reproduction steps. We aim to acknowledge reports within 3 working days.

## Design summary

- Secrets are stored only in the operating system's credential vault.
- SSH host keys are verified on every connection; changed keys block the connection.
- Tunnels bind to loopback unless the user chooses otherwise, and a warning is shown.
- Local Linux containers run without `--privileged`, with `no-new-privileges`, and without host mounts by default.
- The webview has least-privilege Tauri capabilities and a strict Content Security Policy; all process spawning happens in Rust from validated inputs.
- Dependencies are audited in CI (`cargo audit`, `pnpm audit`); releases ship SBOMs and SHA-256 checksums.
