// Tool windows opened from the toolbar: network servers run from this
// computer, the SSH tunnel manager, and About.
import clsx from "clsx";
import { open as pickFolder } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import { BookOpen, Bug, ExternalLink, FolderOpen, Globe, History, Pencil, Play, Plus, Settings2, Square, Star, Trash2, Waypoints, X } from "lucide-react";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { api, errorMessage, type ServerConfig, type ServerStatus, type TunnelSpec, type TunnelView } from "../lib/api";
import { WEBSITE_URL } from "../lib/banner";
import { bytes } from "../lib/format";
import { useApp } from "../store/app";
import { useAppInfo } from "./Chrome";
import { LiveDot } from "./icons";
import { Button, Check, Field, Input, Modal, Select } from "./ui";

const isWindows = typeof navigator !== "undefined" && /Windows/i.test(navigator.userAgent);

// ---------------------------------------------------------------------------
// Servers management
// ---------------------------------------------------------------------------

const serversApi = { list: api.servers, start: api.startServer, stop: api.stopServer };

const SERVERS: { id: string; name: string; proto: string; port: number; about: string }[] = [
  { id: "http", name: "HTTP server", proto: "TCP", port: 8080, about: "Shares a folder over HTTP with a file listing. Read-only: GET and HEAD only." },
  { id: "tftp", name: "TFTP server", proto: "UDP", port: isWindows ? 69 : 6969, about: "Read-only TFTP for network boot images and device firmware. Write requests are refused." },
];

const CONFIG_KEY = (id: string) => `qubit.server.${id}`;

function loadConfig(id: string): ServerConfig {
  const def = SERVERS.find((s) => s.id === id)!;
  try {
    const saved = JSON.parse(localStorage.getItem(CONFIG_KEY(id)) ?? "null") as Partial<ServerConfig> | null;
    return { root: "", port: def.port, public: false, ...saved };
  } catch {
    return { root: "", port: def.port, public: false };
  }
}

function SquareButton({ label, onClick, disabled, children, active }: { label: string; onClick: () => void; disabled?: boolean; children: ReactNode; active?: boolean }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className={clsx(
        "flex h-[26px] w-[28px] items-center justify-center rounded-[2px] border bg-raised disabled:opacity-35",
        active ? "border-accent" : "border-border-strong hover:border-accent hover:bg-hover",
      )}
    >
      {children}
    </button>
  );
}

export function ServersManager() {
  const open = useApp((s) => s.manager === "servers");
  const { setManager, toast } = useApp.getState();
  const [list, setList] = useState<ServerStatus[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [draft, setDraft] = useState<ServerConfig | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => serversApi.list().then(setList).catch(() => {}), []);
  useEffect(() => {
    if (!open) return;
    load();
    const t = window.setInterval(load, 2000);
    return () => window.clearInterval(t);
  }, [open, load]);

  const select = (id: string) => {
    setSelected(id);
    // A running server shows the settings it was started with.
    setDraft(list.find((s) => s.id === id)?.config ?? loadConfig(id));
  };

  const browse = async () => {
    const dir = await pickFolder({ directory: true, title: "Folder to share" }).catch(() => null);
    if (typeof dir === "string" && draft) setDraft({ ...draft, root: dir });
    return typeof dir === "string" ? dir : null;
  };

  const start = async (id: string) => {
    let cfg = selected === id && draft ? draft : loadConfig(id);
    if (!cfg.root) {
      const dir = await pickFolder({ directory: true, title: "Folder to share" }).catch(() => null);
      if (typeof dir !== "string") return;
      cfg = { ...cfg, root: dir };
      if (selected === id) setDraft(cfg);
    }
    localStorage.setItem(CONFIG_KEY(id), JSON.stringify(cfg));
    setBusy(id);
    try {
      const s = await serversApi.start(id, cfg);
      toast("success", `${SERVERS.find((x) => x.id === id)?.name} listening on ${s.bound}`);
      load();
    } catch (e) {
      toast("error", errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const stop = async (id: string) => {
    await serversApi.stop(id).catch((e) => toast("error", errorMessage(e)));
    load();
  };

  const info = selected ? SERVERS.find((s) => s.id === selected) : null;
  const status = selected ? list.find((s) => s.id === selected) : null;

  return (
    <Modal
      open={open}
      onOpenChange={(o) => !o && setManager(null)}
      title="Servers management"
      icon={<Globe size={14} className="text-info" />}
      width={760}
      footer={<Button variant="primary" onClick={() => setManager(null)}>OK</Button>}
    >
      <div className="flex min-h-[300px] gap-4 max-[700px]:flex-col">
        <div className="shrink-0 space-y-2">
          {SERVERS.map((s) => {
            const st = list.find((x) => x.id === s.id);
            return (
              <div key={s.id} className={clsx("flex items-center gap-2 rounded-[2px] px-1.5 py-1", selected === s.id && "bg-select/60")}>
                <button type="button" className="flex w-[130px] items-center gap-1.5 text-left text-[12.5px]" onClick={() => select(s.id)}>
                  <LiveDot tone={st?.running ? "ok" : "idle"} size={7} />
                  {s.name}
                </button>
                <SquareButton label={`Start ${s.name}`} disabled={!!st?.running || busy === s.id} onClick={() => start(s.id)}>
                  <Play size={13} className="fill-[#38a7de] text-[#38a7de]" />
                </SquareButton>
                <SquareButton label={`Stop ${s.name}`} disabled={!st?.running} onClick={() => stop(s.id)}>
                  <Square size={11} className="fill-current text-fg-2" />
                </SquareButton>
                <SquareButton label={`${s.name} settings`} active={selected === s.id} onClick={() => select(s.id)}>
                  <Settings2 size={13} className="text-info" />
                </SquareButton>
              </div>
            );
          })}
          <p className="max-w-[230px] px-1.5 pt-2 text-[11px] leading-snug text-muted">
            FTP, SSH/SFTP, Telnet, NFS and VNC servers are not available yet.
          </p>
        </div>

        <div className="min-w-0 flex-1 rounded-[2px] border border-border-strong bg-bg p-4">
          {!info || !draft ? (
            <div className="flex h-full flex-col items-center justify-center gap-3 text-center text-[13px] text-fg-2">
              <img src="/logo.png" alt="" className="h-12 w-12" />
              <div>
                Welcome to Qubit network services
                <div className="mt-1 text-[12px] text-muted">Share a folder from this computer over HTTP or TFTP. Pick a server to configure it.</div>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div>
                <div className="text-[13px] font-semibold">{info.name}</div>
                <div className="text-[12px] text-muted">{info.about}</div>
              </div>
              <Field label="Shared folder">
                <div className="flex gap-1.5">
                  <Input value={draft.root} placeholder="Choose a folder…" onChange={(e) => setDraft({ ...draft, root: e.target.value })} disabled={status?.running} />
                  <Button icon={<FolderOpen size={13} />} onClick={browse} disabled={status?.running}>Browse…</Button>
                </div>
              </Field>
              <Field label={`Port (${info.proto})`}>
                <Input
                  type="number"
                  min={1}
                  max={65535}
                  className="w-28"
                  value={draft.port}
                  disabled={status?.running}
                  onChange={(e) => setDraft({ ...draft, port: Math.min(65535, Math.max(1, Number(e.target.value) || 1)) })}
                />
              </Field>
              <Check
                checked={draft.public}
                disabled={status?.running}
                onChange={(v) => setDraft({ ...draft, public: v })}
                label="Allow other computers on the network to connect (listen on all interfaces)"
              />
              {draft.public && <p className="text-[11.5px] text-warn">Anyone who can reach this computer can read every file in the shared folder.</p>}
              <div className="flex items-center gap-2 border-t border-border pt-3 text-[12px]">
                {status?.running ? (
                  <>
                    <LiveDot tone="ok" size={7} />
                    <span>Running on <span className="font-mono">{status.bound}</span> · {status.requests} request{status.requests === 1 ? "" : "s"}</span>
                    {info.id === "http" && status.bound && (
                      <Button size="sm" className="ml-auto" icon={<ExternalLink size={12} />} onClick={() => openUrl(`http://${status.bound!.replace("0.0.0.0", "127.0.0.1")}/`).catch(() => {})}>
                        Open in browser
                      </Button>
                    )}
                    <Button size="sm" variant="danger" className={info.id === "http" ? "" : "ml-auto"} onClick={() => stop(info.id)}>Stop</Button>
                  </>
                ) : (
                  <>
                    <LiveDot tone="idle" size={7} />
                    <span className="text-muted">Stopped</span>
                    <Button size="sm" variant="primary" className="ml-auto" loading={busy === info.id} icon={<Play size={12} />} onClick={() => start(info.id)}>Start</Button>
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// SSH tunnel manager
// ---------------------------------------------------------------------------

const blankTunnel = (connectionId: string): TunnelSpec => ({
  id: "",
  name: "",
  connectionId,
  kind: "local",
  bindHost: "127.0.0.1",
  bindPort: 8080,
  destHost: "127.0.0.1",
  destPort: 80,
  autoStart: false,
});

export function TunnelManager() {
  const open = useApp((s) => s.manager === "tunnels");
  const connections = useApp((s) => s.connections);
  const { setManager, toast } = useApp.getState();
  const [list, setList] = useState<TunnelView[]>([]);
  const [draft, setDraft] = useState<TunnelSpec | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [needPw, setNeedPw] = useState<{ id: string; label: string } | null>(null);
  const [pw, setPw] = useState("");

  const load = useCallback(() => api.tunnels().then(setList).catch(() => {}), []);
  useEffect(() => {
    if (!open) return;
    load();
    const t = window.setInterval(load, 2000);
    return () => window.clearInterval(t);
  }, [open, load]);

  const server = (t: TunnelSpec) => connections.find((c) => c.id === t.connectionId);

  const start = async (id: string, password?: string) => {
    setBusy(id);
    try {
      await api.startTunnel(id, password ? { password } : undefined);
      setNeedPw(null);
      setPw("");
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code === "needsPassword" || code === "auth") {
        const t = list.find((x) => x.id === id);
        setNeedPw({ id, label: (t && server(t)?.name) ?? "server" });
        if (code === "auth") toast("error", errorMessage(e));
      } else if (code === "hostKeyUnknown") {
        toast("error", "Connect to this server once in a terminal to verify its host key, then start the tunnel.");
      } else toast("error", errorMessage(e));
    } finally {
      setBusy(null);
      load();
    }
  };

  const stop = async (id: string) => {
    await api.stopTunnel(id).catch((e) => toast("error", errorMessage(e)));
    load();
  };

  const startAll = async () => {
    for (const t of list.filter((t) => !t.running)) await start(t.id);
  };
  const stopAll = async () => {
    for (const t of list.filter((t) => t.running)) await stop(t.id);
  };

  const save = async () => {
    if (!draft) return;
    try {
      await api.saveTunnel({ ...draft, name: draft.name.trim() || `${draft.kind === "dynamic" ? "SOCKS" : "Forward"} ${draft.bindPort}` });
      setDraft(null);
      load();
    } catch (e) {
      toast("error", errorMessage(e));
    }
  };

  const remove = async (t: TunnelView) => {
    await api.deleteTunnel(t.id).catch((e) => toast("error", errorMessage(e)));
    load();
  };

  const th = "border border-border-strong px-2 py-1.5 text-center text-[11.5px] font-normal text-fg-2";
  const td = "border border-border px-2 py-1 text-[12px]";

  return (
    <>
      <Modal
        open={open}
        onOpenChange={(o) => !o && setManager(null)}
        title="Qubit SSH tunnels"
        icon={<Waypoints size={14} className="text-info" />}
        width={1040}
        footer={
          <>
            <Button variant="primary" icon={<Plus size={13} />} disabled={!connections.length} onClick={() => setDraft(blankTunnel(connections[0]?.id ?? ""))}>New SSH tunnel</Button>
            <Button icon={<Play size={13} />} disabled={!list.some((t) => !t.running)} onClick={startAll}>Start all tunnels</Button>
            <Button icon={<Square size={11} />} disabled={!list.some((t) => t.running)} onClick={stopAll}>Stop all tunnels</Button>
            <span className="flex-1" />
            <Button icon={<X size={13} />} onClick={() => setManager(null)}>Exit</Button>
          </>
        }
      >
        <p className="mb-3 text-center text-[13px] text-fg-2">Graphical port forwarding: reach private services through your SSH servers.</p>
        <div className="scroll-thin min-h-[220px] overflow-x-auto border border-border-strong">
          <table className="w-full min-w-[820px] border-collapse">
            <thead>
              <tr>
                <th className={th}>Name</th>
                <th className={th}>Type</th>
                <th className={th}>Start/stop</th>
                <th className={th}>Forward port</th>
                <th className={th}>Destination server</th>
                <th className={th}>SSH server</th>
                <th className={th}>Traffic</th>
                <th className={th}>Settings</th>
              </tr>
            </thead>
            <tbody>
              {list.map((t) => {
                const c = server(t);
                return (
                  <tr key={t.id}>
                    <td className={td}>
                      <span className="flex items-center gap-1.5"><LiveDot tone={t.running ? "ok" : "idle"} size={6} />{t.name}</span>
                    </td>
                    <td className={clsx(td, "text-center")}>{t.kind === "dynamic" ? "SOCKS" : "Local"}</td>
                    <td className={clsx(td, "text-center")}>
                      <span className="inline-flex gap-1">
                        <SquareButton label="Start tunnel" disabled={t.running || busy === t.id} onClick={() => start(t.id)}><Play size={12} className="fill-[#38a7de] text-[#38a7de]" /></SquareButton>
                        <SquareButton label="Stop tunnel" disabled={!t.running} onClick={() => stop(t.id)}><Square size={10} className="fill-current text-fg-2" /></SquareButton>
                      </span>
                    </td>
                    <td className={clsx(td, "text-center font-mono")}>{t.bindHost === "127.0.0.1" ? "" : `${t.bindHost}:`}{t.bindPort}</td>
                    <td className={clsx(td, "font-mono")}>{t.kind === "dynamic" ? <span className="text-muted">any (SOCKS5)</span> : `${t.destHost}:${t.destPort}`}</td>
                    <td className={clsx(td, "font-mono")}>{c ? `${c.username}@${c.host}${c.port !== 22 ? `:${c.port}` : ""}` : <span className="text-bad">missing server</span>}</td>
                    <td className={clsx(td, "whitespace-nowrap text-[11.5px] text-muted")}>
                      {t.stats ? `↑ ${bytes(t.stats.bytesUp)} ↓ ${bytes(t.stats.bytesDown)} · ${t.stats.active} open` : "—"}
                    </td>
                    <td className={clsx(td, "text-center")}>
                      <span className="inline-flex gap-1">
                        <SquareButton label="Edit tunnel" disabled={t.running} onClick={() => setDraft(t)}><Pencil size={12} className="text-info" /></SquareButton>
                        <SquareButton label="Delete tunnel" disabled={t.running} onClick={() => remove(t)}><Trash2 size={12} className="text-bad" /></SquareButton>
                      </span>
                    </td>
                  </tr>
                );
              })}
              {list.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-3 py-10 text-center text-[12px] text-muted">
                    {connections.length ? "No tunnels yet. Click “New SSH tunnel” to forward a port through one of your servers." : "Save an SSH server first, then forward ports through it."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Modal>

      {draft && (
        <Modal
          open
          onOpenChange={(o) => !o && setDraft(null)}
          title={draft.id ? "Edit SSH tunnel" : "New SSH tunnel"}
          width={500}
          footer={
            <>
              <Button variant="ghost" onClick={() => setDraft(null)}>Cancel</Button>
              <Button variant="primary" disabled={!draft.connectionId || (draft.kind === "local" && (!draft.destHost || !draft.destPort))} onClick={save}>Save</Button>
            </>
          }
        >
          <div className="space-y-3">
            <Field label="Name"><Input autoFocus value={draft.name} placeholder="e.g. Production database" onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></Field>
            <Field label="Type">
              <Select value={draft.kind} onChange={(e) => setDraft({ ...draft, kind: e.target.value as TunnelSpec["kind"] })}>
                <option value="local">Local port forwarding (this computer → destination)</option>
                <option value="dynamic">Dynamic SOCKS5 proxy</option>
              </Select>
            </Field>
            <Field label="SSH server">
              <Select value={draft.connectionId} onChange={(e) => setDraft({ ...draft, connectionId: e.target.value })}>
                {connections.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.username}@{c.host})</option>)}
              </Select>
            </Field>
            <Field label="Forwarded port on this computer">
              <Input type="number" min={1} max={65535} className="w-28" value={draft.bindPort} onChange={(e) => setDraft({ ...draft, bindPort: Math.min(65535, Math.max(1, Number(e.target.value) || 1)) })} />
            </Field>
            {draft.kind === "local" && (
              <div className="flex gap-2">
                <Field label="Destination host (as seen from the server)" className="flex-1">
                  <Input value={draft.destHost ?? ""} onChange={(e) => setDraft({ ...draft, destHost: e.target.value })} />
                </Field>
                <Field label="Port">
                  <Input type="number" min={1} max={65535} className="w-24" value={draft.destPort ?? ""} onChange={(e) => setDraft({ ...draft, destPort: Number(e.target.value) || null })} />
                </Field>
              </div>
            )}
            <Check
              checked={draft.bindHost !== "127.0.0.1"}
              onChange={(v) => setDraft({ ...draft, bindHost: v ? "0.0.0.0" : "127.0.0.1" })}
              label="Let other computers on the network use this tunnel"
            />
            <Check checked={draft.autoStart} onChange={(v) => setDraft({ ...draft, autoStart: v })} label="Start when Qubit starts" />
          </div>
        </Modal>
      )}

      {needPw && (
        <Modal
          open
          onOpenChange={(o) => !o && setNeedPw(null)}
          title={`Password for ${needPw.label}`}
          width={380}
          footer={
            <>
              <Button variant="ghost" onClick={() => setNeedPw(null)}>Cancel</Button>
              <Button variant="primary" loading={busy === needPw.id} onClick={() => start(needPw.id, pw)}>Start tunnel</Button>
            </>
          }
        >
          <form onSubmit={(e) => { e.preventDefault(); start(needPw.id, pw); }}>
            <Input autoFocus type="password" value={pw} onChange={(e) => setPw(e.target.value)} placeholder="Password" />
          </form>
        </Modal>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// About
// ---------------------------------------------------------------------------

const CREDITS: [string, string, string][] = [
  ["xterm.js", "https://xtermjs.org/", "terminal emulator"],
  ["Tauri", "https://tauri.app/", "desktop shell"],
  ["russh", "https://github.com/Eugeny/russh", "SSH client and SFTP"],
  ["noVNC", "https://novnc.com/", "VNC viewer"],
  ["JetBrains Mono", "https://www.jetbrains.com/lp/mono/", "terminal font"],
];

function AboutLink({ icon, label, href }: { icon: ReactNode; label: string; href: string }) {
  return (
    <button type="button" className="flex items-center gap-1.5 rounded-[2px] px-2 py-1 text-[12.5px] text-fg-2 hover:bg-hover hover:text-fg" onClick={() => openUrl(href).catch(() => {})}>
      {icon}
      {label}
    </button>
  );
}

export function AboutDialog() {
  const open = useApp((s) => s.helpDialog === "about");
  const close = () => useApp.getState().setHelpDialog(null);
  const info = useAppInfo();
  const link = (href: string, text: string) => (
    <button type="button" className="text-info underline-offset-2 hover:underline" onClick={() => openUrl(href).catch(() => {})}>{text}</button>
  );
  return (
    <Modal
      open={open}
      onOpenChange={(o) => !o && close()}
      title="About"
      width={720}
      footer={<Button variant="primary" onClick={close}>Close</Button>}
    >
      <div className="flex items-center justify-center gap-5 py-4">
        <img src="/logo.png" alt="" className="h-24 w-24" />
        <div className="text-[40px] font-light leading-none text-fg">Qubit</div>
      </div>
      <div className="text-center text-[13px] font-semibold">
        Version {info?.version ?? "—"}
        <span className="ml-2 font-normal text-muted">{info ? `${info.platform} ${info.arch}` : ""}</span>
        <span className="ml-2 font-normal">({link(`${WEBSITE_URL}/blob/main/LICENSE`, "Apache-2.0 license")})</span>
      </div>
      <div className="mt-1.5 text-center text-[12.5px] text-fg-2">
        Created by <span className="font-semibold text-fg">Neelampalli Charan Balaji</span>
      </div>
      <div className="mx-auto mt-4 flex max-w-[520px] items-center justify-center gap-2 rounded-[3px] border border-warn/40 bg-warn/10 px-3 py-2 text-[12.5px] text-fg-2">
        <Star size={15} className="shrink-0 fill-current text-warn" />
        <span>Enjoying Qubit? Give it a star on GitHub. It helps others find the project and keeps it going.</span>
        <button type="button" className="shrink-0 rounded-[2px] border border-warn/50 px-2 py-0.5 font-semibold text-warn hover:bg-warn/15" onClick={() => openUrl(WEBSITE_URL).catch(() => {})}>
          Star on GitHub
        </button>
      </div>
      <div className="mt-5 grid grid-cols-2 gap-6 max-[640px]:grid-cols-1">
        <p className="text-[12.5px] leading-relaxed text-fg-2">
          Qubit is a terminal, SSH and network toolbox: local shells, SSH with SFTP, tunnels, WSL and Linux containers, remote desktops and network tools in one window.
          Saved passwords stay in your operating system's keychain.
          <span className="mt-2 block text-muted">Data folder: <span className="break-all font-mono text-[11px]">{info?.dataDir ?? "—"}</span></span>
        </p>
        <div>
          <div className="mb-1.5 text-center text-[13px] font-semibold">Built with</div>
          <ul className="space-y-1 text-[12.5px]">
            {CREDITS.map(([name, href, what]) => (
              <li key={name}>{link(href, name)} <span className="text-muted">for the {what}</span></li>
            ))}
          </ul>
        </div>
      </div>
      <div className="mt-6 flex flex-wrap justify-center gap-2 border-t border-border pt-3">
        <AboutLink icon={<Globe size={15} className="text-info" />} label="Homepage" href={WEBSITE_URL} />
        <AboutLink icon={<History size={15} className="text-ok" />} label="Changelog" href={`${WEBSITE_URL}/releases`} />
        <AboutLink icon={<Bug size={15} className="text-bad" />} label="Report an issue" href={`${WEBSITE_URL}/issues`} />
        <AboutLink icon={<BookOpen size={15} className="text-warn" />} label="Documentation" href={`${WEBSITE_URL}#readme`} />
      </div>
    </Modal>
  );
}
