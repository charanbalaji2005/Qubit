# Feature test notes — 2026-12-18

Full pass over the current working tree (0.2.0 + uncommitted DevOps,
Kubernetes, Plugins, Servers, Telemetry and XML work).

## What was run

| Check | Result |
| --- | --- |
| `tsc -b --noEmit` | clean |
| `eslint src` | clean |
| `vitest run` (6 files, 25 tests) | all pass (run with `--pool=threads --no-file-parallelism` under WSL: the default fork pool times out starting workers when Node runs from `/mnt/c`) |
| `cargo test --workspace` | all pass (qubit-desktop 15, qubit-runtime 18 + 4 ignored, and the other crates) |
| `cargo clippy --workspace --all-targets` | no code warnings outside `qubit-xml` (one `format!` nit there); manifest warnings for unused deps (`zeroize`, `tracing`, `qubit-xml` until wired in) |
| Frontend `invoke`/`call` names vs. `generate_handler!` | all 124 frontend commands are registered (`ssh_ping` is registered but unused) |
| TS argument keys and interface fields vs. Rust params and `serde(rename_all)` | all match (DevOps, Plugins, Servers, Telemetry, terminals) |

Plus a code review of each new feature area. Nothing was run against a live
Docker, Kubernetes cluster or GitHub repository; the items below marked
**needs a manual test** can only be confirmed that way.

## Fixed

| Area | Problem | Fix |
| --- | --- | --- |
| Containers → Compose | **Up** failed with "no configuration file provided": it ran `compose -p NAME up -d` with no compose file. | `compose_action("up")` looks up the project's `ConfigFiles` from `compose ls` and passes each as `-f` (`crates/qubit-runtime/src/devops.rs`). |
| Kubernetes → Port-forward | `kubectl port-forward` kept running (and holding the local port) after Qubit quit. | `RunEvent::Exit` hook calls `devops::stop_all_port_forwards()` (`src-tauri/src/lib.rs`, `src-tauri/src/devops.rs`). |
| Kubernetes → Port-forward | Status was read only on open/start/stop, so a forward whose pod died stayed green. | Polled every 5 s. |
| Kubernetes → list | Slow replies could land after newer ones (pods shown under the Nodes heading, old namespace after a context switch). Same in the details panel (Logs/Describe/YAML). | Request sequence numbers; only the newest reply is applied. |
| Kubernetes → namespace | Pressing Refresh reset the namespace you picked to the context's default. | Namespace resets only when the context changes. |
| DevOps → GitHub Actions | The selected run was a snapshot: after polling, its badge stayed "in progress", Re-run buttons never appeared and jobs never reloaded; fast clicks could show the previous run's jobs. | Store the selected run id, derive the run from the latest list, reload jobs when its status changes, ignore stale replies; the re-run reload timer is cleared on unmount. |
| DevOps → Tools | Azure CLI and Google Cloud CLI showed "Not found" on Windows (they are `.cmd` shims) and gcloud could exceed the 8 s limit. | Resolve tools through PATH/PATHEXT (`which`); 25 s limit for gcloud, az and ansible. |
| DevOps (all CLIs) | A missing `docker`/`kubectl` was reported as "did not respond in N s". | Reports "… is not installed or not on PATH". |
| Plugins → panels | After any plugin-list reload (opening the command palette, Reload, toggling a plugin) the open panel stopped receiving palette commands and theme changes until reloaded. | `ready` resets only when the iframe really reloads; the message listener reads the current plugin through a ref. |
| Plugins → Install | Installing a plugin whose id was already installed silently deleted the installed copy (and any local edits). | Asks "Replace plugin?" first. |
| Window layout | Quitting while the window was narrow saved the sidebar as hidden; the next launch at full width kept it hidden. | The "hidden because narrow" flag is persisted. |
| Servers → TFTP/HTTP | `paths_stay_inside_the_root` failed on Linux/macOS CI (`sub\a.txt`), and Windows-style request paths did not resolve there. | `\` is treated as `/` on every platform before the `..` checks. |
| Servers → TFTP | Each download read the whole file into memory (multi-GB boot images × clients). | Streams one 512-byte block at a time. |
| Telemetry | Failed connects, retries and host-key prompts were each counted as an opened session / tunnel / remote desktop. | Counted only after the open succeeds. |

## Not changed — known or needs a manual test

- **XML engine (`crates/qubit-xml`)**: the four review findings are fixed in that crate, each with a regression test: whitespace is skipped by UTF-8 length; `(`/`not(` nesting is capped at 64 and predicates at 256 conditions; XML to JSON refuses nesting deeper than 2000 levels (the formatter and checker are iterative); `count(...)` is only unwrapped when it is the whole, balanced expression. The crate is now wired into the app (Developer tools view, `xml_*` commands, `qubit.xml` plugin API). `cargo clippy -p qubit-xml --all-targets` is clean.
- **Podman**: image/stats columns and `compose ls` use Docker's JSON keys; Podman's differ in places and it has no `compose ls`. **Needs a manual test** with Podman.
- **Plugin panels on Windows (WebView2)**: the sandboxed iframe loads from `http://qubitplugin.localhost`; confirm a "panel" template plugin renders. **Needs a manual test.**
- **Servers → start race**: two very fast starts of the same server could leave an orphaned listener. The UI disables the button while starting, so it is unlikely.
- **Telemetry consent**: closing the first-run prompt (Esc / click outside) is saved as "Don't allow". Kept on purpose: dismissing an opt-in must not opt in.
- **Doc-test flake**: one `cargo test` run failed to build `qubit-runtime` doc-tests (`windows_sys` not passed to rustdoc); it passed on rerun — a stale build-cache issue, not code.
