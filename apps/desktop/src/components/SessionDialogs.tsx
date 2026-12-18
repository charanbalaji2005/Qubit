// "Session settings" dialog (pick a session type, fill its basic settings) and
// the RDP/VNC launcher.
import clsx from "clsx";
import { invoke } from "@tauri-apps/api/core";
import { Box, Cable, FolderSync, FolderLock, Globe, Layers, Monitor, MonitorSmartphone, Radio, Server, SquareTerminal, Terminal, Unplug, X, type LucideIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { api, errorMessage, newProfile } from "../lib/api";
import { useRuntime } from "../lib/runtime";
import { useApp } from "../store/app";
import { AppIcon, PALETTE } from "./icons";
import { Button, Check, Field, Input, Modal, Section } from "./ui";

export interface RemoteBookmark {
  protocol: "rdp" | "vnc";
  host: string;
  port: number;
  username?: string;
  at: number;
}

export async function loadRemoteBookmarks(): Promise<RemoteBookmark[]> {
  const s = await api.settings().catch(() => ({}) as Record<string, unknown>);
  return Array.isArray(s["remote.recent"]) ? (s["remote.recent"] as RemoteBookmark[]) : [];
}

export async function launchRemote(b: Omit<RemoteBookmark, "at">) {
  const { toast } = useApp.getState();
  try {
    if(b.protocol==="vnc"){
      window.dispatchEvent(new CustomEvent("qubit:vnc",{detail:b}));
    }else{
      const r = await api.remoteDesktop(b.protocol, b.host, b.port, b.username);
      toast("success", `Opened ${b.host} in ${r.client}`);
    }
    const list = (await loadRemoteBookmarks()).filter((x) => !(x.protocol === b.protocol && x.host === b.host && x.port === b.port));
    await api.setSetting("remote.recent", [{ ...b, at: Date.now() / 1000 }, ...list].slice(0, 20));
    window.dispatchEvent(new Event("qubit:remote-changed"));
    return true;
  } catch (e) {
    toast("error", errorMessage(e));
    return false;
  }
}

function RemoteFields({ protocol, host, port, user, setHost, setPort, setUser, autoFocus }: {
  protocol: "rdp" | "vnc"; host: string; port: string; user: string;
  setHost: (v: string) => void; setPort: (v: string) => void; setUser: (v: string) => void; autoFocus?: boolean;
}) {
  const def = protocol === "rdp" ? 3389 : 5900;
  return (
    <div className="grid grid-cols-6 gap-x-3 gap-y-2.5">
      <Field label="Remote host *" className="col-span-4"><Input autoFocus={autoFocus} value={host} placeholder="10.0.0.20 or desktop.example.com" onChange={(e) => setHost(e.target.value)} /></Field>
      <Field label="Port" className="col-span-2"><Input type="number" value={port} placeholder={String(def)} onChange={(e) => setPort(e.target.value)} /></Field>
      <Field label="Username (optional)" className="col-span-4" hint={protocol==="vnc"?"VNC opens in Qubit. Use a trusted network or SSH tunnel.":"RDP uses your system client."}>
        <Input value={user} onChange={(e) => setUser(e.target.value)} />
      </Field>
    </div>
  );
}

export function RemoteDesktopDialog() {
  const d = useApp((s) => s.remoteDialog);
  const setRemoteDialog = useApp((s) => s.setRemoteDialog);
  const [protocol, setProtocol] = useState<"rdp" | "vnc">("rdp");
  const [host, setHost] = useState("");
  const [port, setPort] = useState("");
  const [user, setUser] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (d) {
      setProtocol(d.protocol);
      setHost(d.host ?? "");
      setPort("");
      setUser("");
    }
  }, [d]);
  if (!d) return null;
  const go = async () => {
    if (!host.trim()) return;
    setBusy(true);
    const ok = await launchRemote({ protocol, host: host.trim(), port: Number(port) || (protocol === "rdp" ? 3389 : 5900), username: user.trim() || undefined });
    setBusy(false);
    if (ok) setRemoteDialog(null);
  };
  return (
    <Modal
      open
      onOpenChange={(o) => !o && setRemoteDialog(null)}
      title={`Remote desktop — ${protocol.toUpperCase()}`}
      icon={<AppIcon id="remote" size={14} />}
      width={500}
      footer={
        <>
          <Button onClick={() => setRemoteDialog(null)}>Cancel</Button>
          <Button variant="primary" loading={busy} disabled={!host.trim()} onClick={go}>OK</Button>
        </>
      }
    >
      <form onSubmit={(e) => { e.preventDefault(); go(); }}>
        <div className="mb-3 flex gap-4 text-[12px]">
          {(["rdp", "vnc"] as const).map((p) => (
            <label key={p} className="flex items-center gap-1.5 text-fg-2">
              <input type="radio" name="proto" checked={protocol === p} onChange={() => setProtocol(p)} />
              {p === "rdp" ? "RDP (Windows desktops)" : "VNC (Linux / macOS desktops)"}
            </label>
          ))}
        </div>
        <Section title={`Basic ${protocol.toUpperCase()} settings`}>
          <RemoteFields protocol={protocol} host={host} port={port} user={user} setHost={setHost} setPort={setPort} setUser={setUser} autoFocus />
        </Section>
        <p className="mt-3 text-[11.5px] text-muted">
          To reach a private desktop, create an SSH tunnel to port {protocol === "rdp" ? 3389 : 5900} under Tunneling and connect to 127.0.0.1.
        </p>
        <button type="submit" className="hidden" />
      </form>
    </Modal>
  );
}

const clients = {
  sftp: ["SFTP", 22, "Open the file browser using Qubit’s built-in SSH connection."],
  ftp: ["FTP", 21, "Built-in passive file transfer. FTP traffic and credentials are unencrypted."],
  telnet: ["Telnet", 23, "Built-in Telnet session. Traffic and credentials are unencrypted."],
  raw: ["Raw TCP", 23, "Open a direct text connection without Telnet negotiation or encryption."],
  rlogin: ["Rlogin", 513, "Unencrypted login. Servers requiring a privileged source port may reject this session."],
  serial: ["Serial", 9600, "Connect directly to COM3 on Windows or /dev/ttyUSB0 on Linux. 8 data bits, no parity, 1 stop bit."],
  mosh: ["Mosh", 22, "Requires mosh locally and mosh-server on the destination. Enter the SSH port."],
  x11: ["X11", 22, "OpenSSH with X11 forwarding. Start a local X server and configure DISPLAY before launching Qubit."],
} as const;
type ClientId = keyof typeof clients;
type KindId = "ssh" | "local" | "wsl" | "linux" | "rdp" | "vnc" | "browser" | ClientId;
interface Kind { id: KindId; label: string; icon: LucideIcon; color: string; disabled?: string }

export function NewSessionDialog() {
  const open = useApp((s) => s.newSessionOpen);
  const preset = useApp((s) => s.sessionPreset);
  const shells = useApp((s) => s.shells);
  const { setNewSession, openTab, editConnection, setView, toast } = useApp.getState();
  const runtime = useRuntime();
  const [kind, setKind] = useState<KindId>("ssh");
  const [host, setHost] = useState("");
  const [useUser, setUseUser] = useState(true);
  const [user, setUser] = useState("root");
  const [port, setPort] = useState("22");
  const [name, setName] = useState("");
  const [shellId, setShellId] = useState<string | null>(null);
  const [wsl, setWsl] = useState<string | null>(null);
  const [rPort, setRPort] = useState("");
  const [rUser, setRUser] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setKind(preset);
      setHost("");
      setName("");
      setPort("22");
      setRPort("");
      setRUser("");
    }
  }, [open, preset]);
  if (!open) return null;

  const isWin = runtime?.os === "windows";
  const clientIcons: Record<ClientId, LucideIcon> = { serial: Cable, mosh: Radio, x11: X, ftp: FolderSync, sftp: FolderLock, telnet: Terminal, rlogin: Unplug, raw: Cable };
  const kinds: Kind[] = [
    { id: "ssh", label: "SSH", icon: Server, color: PALETTE.green },
    { id: "local", label: "Shell", icon: SquareTerminal, color: PALETTE.slate },
    { id: "wsl", label: "WSL", icon: Layers, color: PALETTE.orange, disabled: isWin ? undefined : "WSL is only available on Windows" },
    { id: "linux", label: "Linux", icon: Box, color: PALETTE.cyan },
    { id: "rdp", label: "RDP", icon: MonitorSmartphone, color: PALETTE.sky },
    { id: "vnc", label: "VNC", icon: Monitor, color: PALETTE.violet },
    { id: "browser", label: "Browser", icon: Globe, color: PALETTE.green },
    ...(Object.keys(clients) as ClientId[]).map(id => ({
      id, label: clients[id][0], color: id === "sftp" ? PALETTE.green : id === "ftp" ? PALETTE.orange : id === "serial" ? PALETTE.violet : PALETTE.sky,
      icon: clientIcons[id],
    })),
  ];
  const client = Object.hasOwn(clients, kind) ? clients[kind as ClientId] : null;
  const fixed = kind === "rlogin";
  const login = ["mosh","rlogin","x11","sftp"].includes(kind);
  const close = () => setNewSession(false);
  const selectedShell = shellId ?? shells.find((s) => s.isDefault)?.id ?? shells[0]?.id ?? null;
  const distros = runtime?.wsl?.distros ?? [];
  const selectedWsl = wsl ?? distros.find((d) => d.isDefault)?.name ?? distros[0]?.name ?? null;

  const sshProfile = () => {
    const p = Number(port) || 22;
    const username = (useUser && user.trim()) || "root";
    return newProfile({ name: name.trim() || `${username}@${host.trim()}`, host: host.trim(), port: p, username, auth: "password" });
  };

  const ok = async () => {
    if (client) {
      const value = Number(rPort || client[1]);
      if (!host.trim() || !Number.isInteger(value) || value < (kind === "serial" ? 50 : 1) || value > (kind === "serial" ? 4000000 : 65535))
        return toast("error", "Check the destination and port or baud rate.");
      close();
      if(kind==="ftp"){
        window.dispatchEvent(new CustomEvent("qubit:ftp",{detail:{host:host.trim(),port:value}}));
        return;
      }
      if (kind === "sftp") {
        const username = rUser.trim() || "root";
        openTab({type:"ssh",profile:newProfile({name:"SFTP · "+host.trim(),host:host.trim(),username,port:value,auth:"password"})});
        useApp.getState().setSideTab("sftp");
        return;
      }
      openTab({ type: "client", protocol: kind, host: host.trim(), port: value, user: login ? rUser.trim() : "" });
      return;
    }
    switch (kind) {
      case "browser": {
        try {
          const url = new URL(host.includes("://") ? host.trim() : "https://" + host.trim());
          if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) throw new Error();
          await invoke("web_session",{address:url.href});
          close();
        } catch { toast("error", "Enter an HTTP or HTTPS address without embedded credentials."); }
        return;
      }
      case "ssh":
        if (!host.trim()) return toast("error", "Enter the remote host");
        close();
        {
          // Save the session (reusing an existing entry for the same target) so its name sticks.
          const p = sshProfile();
          const { connections, refreshConnections } = useApp.getState();
          const existing = connections.find((c) => c.host === p.host && c.port === p.port && c.username === p.username);
          try {
            const saved = await api.saveConnection(existing ? { ...existing, name: name.trim() || existing.name } : p);
            openTab({ type: "ssh", profile: saved });
            void refreshConnections();
          } catch (e) {
            toast("error", `Session not saved: ${errorMessage(e)}`);
            openTab({ type: "ssh", profile: p });
          }
        }
        return;
      case "local":
        close();
        openTab({ type: "local", shellId: selectedShell ?? undefined });
        return;
      case "wsl":
        if (!selectedWsl) {
          close();
          setView("linux");
          return;
        }
        close();
        openTab({ type: "wsl", name: selectedWsl, install: false });
        return;
      case "linux":
        close();
        setView("linux");
        return;
      case "rdp":
      case "vnc": {
        if (!host.trim()) return toast("error", "Enter the remote host");
        setBusy(true);
        const done = await launchRemote({ protocol: kind, host: host.trim(), port: Number(rPort) || (kind === "rdp" ? 3389 : 5900), username: rUser.trim() || undefined });
        setBusy(false);
        if (done) close();
        return;
      }
    }
  };

  const okDisabled = (kind === "ssh" || kind === "rdp" || kind === "vnc") && !host.trim();

  return (
    <Modal
      open
      onOpenChange={(o) => !o && close()}
      title="Session settings"
      icon={<AppIcon id="session" size={14} />}
      width={968}
      footer={
        <>
          {kind === "ssh" && (
            <Button
              className="mr-auto"
              title="Open the full editor: key or agent authentication, jump host, folder, environment"
              onClick={() => {
                close();
                editConnection(host.trim() ? { ...sshProfile(), name: name.trim() } : newProfile());
              }}
            >
              Advanced SSH settings…
            </Button>
          )}
          <Button onClick={close}>Cancel</Button>
          <Button variant="primary" loading={busy} disabled={okDisabled} onClick={ok}>OK</Button>
        </>
      }
    >
      <div className="mb-3 grid grid-cols-5 gap-0.5 border-b border-border pb-3 min-[980px]:grid-cols-15">
        {kinds.map((k) => {
          const Icon = k.icon;
          const on = kind === k.id;
          return (
            <button
              key={k.id}
              onClick={() => { if (!k.disabled) { setKind(k.id); setRPort(""); setRUser(""); if (kind === "serial" || k.id === "serial") setHost(""); } }}
              disabled={!!k.disabled}
              title={k.disabled ?? `${k.label} session`}
              className={clsx(
                "flex h-[60px] min-w-0 flex-col items-center justify-center gap-1.5 rounded-[3px] border text-[11.5px]",
                on ? "border-accent bg-select text-fg" : "border-transparent text-fg-2 hover:border-border-strong hover:bg-raised",
                k.disabled && "opacity-35",
              )}
            >
              <Icon size={26} color={k.color} strokeWidth={1.6} />
              {k.label}
            </button>
          );
        })}
      </div>

      <form onSubmit={(e) => { e.preventDefault(); ok(); }}>
        {kind === "ssh" && (
          <Section title="Basic SSH settings">
            <div className="flex flex-wrap items-end gap-x-4 gap-y-2.5">
              <Field label="Remote host *" className="w-[260px]">
                <Input autoFocus value={host} placeholder="203.0.113.10 or vps.example.com" onChange={(e) => setHost(e.target.value)} />
              </Field>
              <div className="flex items-end gap-2">
                <Check checked={useUser} onChange={setUseUser} label="Specify username" className="mb-1" />
                <Input className="!w-[130px]" disabled={!useUser} value={user} onChange={(e) => setUser(e.target.value)} />
              </div>
              <Field label="Port" className="w-[70px]">
                <Input type="number" min={1} max={65535} value={port} onChange={(e) => setPort(e.target.value)} />
              </Field>
              <Field label="Session name" className="w-[200px]">
                <Input value={name} placeholder={host.trim() ? `${(useUser && user.trim()) || "root"}@${host.trim()}` : "web-prod-1"} onChange={(e) => setName(e.target.value)} />
              </Field>
            </div>
            <p className="mt-2.5 text-[11.5px] text-muted">
              OK saves the session and connects right away, asking for the password in the terminal. Use <b className="font-semibold text-fg-2">Advanced SSH settings</b> to save the session with a private key, agent, jump host or folder.
            </p>
          </Section>
        )}

        {kind === "browser" && (
          <Section title="Open in a Qubit web window">
            <Field label="Web address"><Input autoFocus placeholder="https://example.com" value={host} onChange={e => setHost(e.target.value)} /></Field>
          </Section>
        )}
        {client && (
          <Section title={client[0] + " session"}>
            <div className="flex gap-3">
              <Field className="flex-1" label={kind === "serial" ? "Device" : "Remote host"}>
                <Input autoFocus value={host} onChange={e => setHost(e.target.value)} placeholder={kind === "serial" ? (isWin ? "COM3" : "/dev/ttyUSB0") : "server.example.com"} />
              </Field>
              {login && <Field label="Username (optional)"><Input value={rUser} onChange={e => setRUser(e.target.value)} /></Field>}
              {!fixed && <Field label={kind === "serial" ? "Baud rate" : "Port"} className="w-28"><Input type="number" placeholder={String(client[1])} value={rPort} onChange={e => setRPort(e.target.value)} /></Field>}
            </div>
            <p className="mt-3 text-xs text-muted">{client[2]}</p>
          </Section>
        )}
        {kind === "local" && (
          <Section title="Local shell">
            <div className="max-h-[220px] overflow-y-auto rounded-[2px] border border-border bg-bg">
              {shells.map((s) => (
                <label key={s.id} onDoubleClick={() => { close(); openTab({ type: "local", shellId: s.id }); }} className={clsx("flex h-[24px] items-center gap-2 px-2", selectedShell === s.id ? "bg-select" : "hover:bg-raised")}>
                  <input type="radio" name="shell" checked={selectedShell === s.id} onChange={() => setShellId(s.id)} />
                  <SquareTerminal size={13} color={PALETTE.slate} />
                  <span>{s.name}</span>
                  {s.isDefault && <span className="text-[11px] text-muted">(default)</span>}
                  <span className="ml-auto truncate font-mono text-[11px] text-faint">{s.program}</span>
                </label>
              ))}
              {shells.length === 0 && <div className="px-2 py-2 text-[12px] text-muted">No shells were detected.</div>}
            </div>
          </Section>
        )}

        {kind === "wsl" && (
          <Section title="WSL distribution">
            {distros.length ? (
              <div className="max-h-[220px] overflow-y-auto rounded-[2px] border border-border bg-bg">
                {distros.map((d) => (
                  <label key={d.name} onDoubleClick={() => { close(); openTab({ type: "wsl", name: d.name, install: false }); }} className={clsx("flex h-[24px] items-center gap-2 px-2", selectedWsl === d.name ? "bg-select" : "hover:bg-raised")}>
                    <input type="radio" name="wsl" checked={selectedWsl === d.name} onChange={() => setWsl(d.name)} />
                    <Layers size={13} color={PALETTE.orange} />
                    <span>{d.name}</span>
                    <span className="ml-auto text-[11px] text-muted">WSL {d.version} · {d.state}</span>
                  </label>
                ))}
              </div>
            ) : (
              <p className="text-[12px] text-muted">No WSL distributions are installed. OK opens Linux environments, where you can install one.</p>
            )}
          </Section>
        )}

        {kind === "linux" && (
          <Section title="Local Linux environment">
            <p className="text-[12px] text-fg-2">
              Run Ubuntu, Debian, Fedora, Arch, Alpine and more on this computer with Docker or Podman — unprivileged, with a persistent home folder. OK opens the distribution list.
            </p>
          </Section>
        )}

        {(kind === "rdp" || kind === "vnc") && (
          <Section title={`Basic ${kind.toUpperCase()} settings`}>
            <RemoteFields protocol={kind} host={host} port={rPort} user={rUser} setHost={setHost} setPort={setRPort} setUser={setRUser} autoFocus />
          </Section>
        )}
        <button type="submit" className="hidden" />
      </form>
    </Modal>
  );
}
