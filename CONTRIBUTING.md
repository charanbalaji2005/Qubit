# Contributing to Qubit

## Setup

1. Install Rust (stable), Node 22, pnpm 10 and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/).
2. `pnpm install`
3. `pnpm dev`

## Before opening a pull request

```bash
cargo fmt --all
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
pnpm --filter qubit-desktop lint
pnpm --filter qubit-desktop typecheck
pnpm --filter qubit-desktop test
```

## Ground rules

- **No fake data.** Never fabricate connections, metrics, command output, prices or progress. Show "—" or an explanation instead.
- **No secrets at rest outside the OS keychain.** Not in SQLite, logs, exports or generated commands.
- **Confirm destructive or billable actions** and record privileged ones in the audit log.
- Protocol engines live in `crates/` and must not depend on the UI. Keep blocking work off async threads (`spawn_blocking`) and use bounded channels for streams.
- Avoid `unsafe`; if a platform FFI needs it, document and test it.
- New features update the matrix in `docs/ROADMAP.md`. A feature is "Implemented" only when its tests pass.

## Commit style

Conventional commits (`feat:`, `fix:`, `docs:`…). Releases are cut by pushing a `vX.Y.Z` tag (`vX.Y.Z-beta.N` for the beta channel).
