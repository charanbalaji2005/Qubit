// "New session" picker (MobaXterm-style) and the RDP/VNC launcher.
import clsx from "clsx";
import { Box, Cable, ChevronLeft, Globe, Layers, MonitorSmartphone, Radio, Server, Terminal, Zap, type LucideIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { api, errorMessage, newProfile } from "../lib/api";
import { useApp } from "../store/app";
import { IconTile, type Tone } from "./icons";
import { useRuntime } from "./RightPanel";
import { parseQuick } from "./Sidebar";
import { Button, Field, Input, Modal } from "./ui";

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
    const r = await api.remoteDesktop(b.protocol, b.host, b.port, b.username);
    toast("success", `Opened ${b.host} in ${r.client}`);
    const list = (await loadRemoteBookmarks()).filter((x) => !(x.protocol === b.protocol && x.host === b.host && x.port === b.port));
    await api.setSetting("remote.recent", [{ ...b, at: Date.now() / 1000 }, ...list].slice(0, 20));
    window.dispatchEvent(new Event("qubit:remote-changed"));
    return true;
  } catch (e) {
    toast("error", errorMessage(e));
    return false;
  }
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
  const def = protocol === "rdp" ? 3389 : 5900;
  const go = async () => {
    setBusy(true);
    const ok = await launchRemote({ protocol, host: host.trim(), port: Number(port) || def, username: user.trim() || undefined });
    setBusy(false);
    if (ok) setRemoteDialog(null);
  };
  return (
    <Modal
      open
      onOpenChange={(o) => !o && setRemoteDialog(null)}
      title={<span className="flex items-center gap-2.5"><IconTile icon={MonitorSmartphone} tone={protocol === "rdp" ? "blue" : "violet"} size={26} /> Remote desktop</span>}
      description="Opens the session in your system's remote desktop client (Remote Desktop Connection, Screen Sharing, FreeRDP, Remmina, TigerVNC…)."
      width={480}
      footer={
        <>
          <Button variant="ghost" onClick={() => setRemoteDialog(null)}>Cancel</Button>
          <Button variant="primary" loading={busy} disabled={!host.trim()} onClick={go}>Open {protocol.toUpperCase()}</Button>
        </>
      }
    >
      <div className="mb-3 grid grid-cols-2 gap-1 rounded-xl bg-black/[0.05] p-1">
        {(["rdp", "vnc"] as const).map((p) => (
          <button key={p} onClick={() => setProtocol(p)} className={clsx("h-8 rounded-lg text-[12.5px] font-semibold", protocol === p ? "bg-white shadow-sm" : "text-mute")}>
            {p === "rdp" ? "RDP (Windows)" : "VNC (Linux / macOS)"}
          </button>
        ))}
      </div>
      <form className="grid grid-cols-6 gap-3" onSubmit={(e) => { e.preventDefault(); go(); }}>
        <Field label="Host" className="col-span-4"><Input autoFocus value={host} placeholder="10.0.0.20 or desktop.example.com" onChange={(e) => setHost(e.target.value)} /></Field>
        <Field label="Port" className="col-span-2"><Input type="number" value={port} placeholder={String(def)} onChange={(e) => setPort(e.target.value)} /></Field>
        <Field label="Username (optional)" className="col-span-6" hint="The password is entered in the remote desktop client, never stored by Qubit.">
          <Input value={user} onChange={(e) => setUser(e.target.value)} />
        </Field>
        <button type="submit" className="hidden" />
      </form>
      <p className="mt-3 rounded-lg bg-black/[0.03] px-3 py-2 text-[11.5px] text-mute">
        Tip: to reach a desktop on a private network, create an SSH tunnel to port {def} in Tools → Tunnels and connect to 127.0.0.1.
      </p>
    </Modal>
  );
}

interface Kind {
  id: string;
  label: string;
  hint: string;
  icon: LucideIcon;
  tone: Tone;
  disabled?: string;
}

export function NewSessionDialog() {
  const open = useApp((s) => s.newSessionOpen);
  const shells = useApp((s) => s.shells);
  const { setNewSession, openTab, editConnection, setView, setRemoteDialog, toast } = useApp.getState();
  const runtime = useRuntime();
  const [step, setStep] = useState<"pick" | "local" | "wsl">("pick");
  const [quick, setQuick] = useState("");
  useEffect(() => {
    if (open) {
      setStep("pick");
      setQuick("");
    }
  }, [open]);
  if (!open) return null;
  const isWin = runtime?.os === "windows";
  const kinds: Kind[] = [
    { id: "ssh", label: "SSH", hint: "Any VPS or server", icon: Server, tone: "emerald" },
    { id: "local", label: "Local shell", hint: "PowerShell, bash, zsh…", icon: Terminal, tone: "ink" },
    { id: "wsl", label: "WSL", hint: "Windows Subsystem for Linux", icon: Layers, tone: "orange", disabled: isWin ? undefined : "Windows only" },
    { id: "linux", label: "Linux container", hint: "Docker or Podman", icon: Box, tone: "cyan" },
    { id: "rdp", label: "RDP", hint: "Windows desktops", icon: MonitorSmartphone, tone: "blue" },
    { id: "vnc", label: "VNC", hint: "Linux / macOS desktops", icon: MonitorSmartphone, tone: "violet" },
    { id: "serial", label: "Serial", hint: "COM / tty devices", icon: Cable, tone: "slate", disabled: "Planned" },
    { id: "telnet", label: "Telnet", hint: "Legacy devices", icon: Globe, tone: "slate", disabled: "Planned" },
    { id: "mosh", label: "Mosh", hint: "Roaming shell", icon: Radio, tone: "slate", disabled: "Planned" },
  ];
  const close = () => setNewSession(false);
  const pick = (k: Kind) => {
    if (k.disabled) return;
    switch (k.id) {
      case "ssh":
        close();
        editConnection(newProfile());
        break;
      case "local":
        setStep("local");
        break;
      case "wsl":
        setStep("wsl");
        break;
      case "linux":
        close();
        setView("linux");
        break;
      case "rdp":
      case "vnc":
        close();
        setRemoteDialog({ protocol: k.id });
        break;
    }
  };
  const quickGo = () => {
    const p = parseQuick(quick);
    if (!p) return toast("error", "Use user@host or user@host:port");
    close();
    openTab({ type: "ssh", profile: newProfile({ name: `${p.username}@${p.host}`, ...p, auth: "password" }) });
  };
  return (
    <Modal
      open
      onOpenChange={(o) => !o && close()}
      title={
        step === "pick" ? "New session" : (
          <button className="flex items-center gap-1 text-[15px] font-semibold" onClick={() => setStep("pick")}><ChevronLeft size={16} /> {step === "local" ? "Local shell" : "WSL distribution"}</button>
        )
      }
      description={step === "pick" ? "Pick a session type, or type user@host to connect right away." : undefined}
      width={640}
    >
      {step === "pick" && (
        <>
          <form className="relative mb-4" onSubmit={(e) => { e.preventDefault(); quickGo(); }}>
            <Zap size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-pink-500" />
            <Input autoFocus value={quick} onChange={(e) => setQuick(e.target.value)} placeholder="Quick connect: user@host or user@host:port" className="!h-11 !rounded-xl pl-9 text-[14px]" />
          </form>
          <div className="grid grid-cols-3 gap-2.5">
            {kinds.map((k, i) => (
              <button
                key={k.id}
                onClick={() => pick(k)}
                disabled={!!k.disabled}
                style={{ animationDelay: `${i * 30}ms` }}
                className={clsx(
                  "q-hover q-fade-up flex items-center gap-3 rounded-2xl border border-line bg-white p-3 text-left transition-all",
                  k.disabled ? "cursor-not-allowed opacity-50" : "hover:-translate-y-0.5 hover:shadow-md",
                )}
              >
                <IconTile icon={k.icon} tone={k.tone} size={36} />
                <span className="min-w-0">
                  <span className="block text-[13.5px] font-semibold">{k.label}</span>
                  <span className="block truncate text-[11.5px] text-mute">{k.disabled ?? k.hint}</span>
                </span>
              </button>
            ))}
          </div>
        </>
      )}
      {step === "local" && (
        <div className="grid grid-cols-2 gap-2">
          {shells.map((s) => (
            <button key={s.id} onClick={() => { close(); openTab({ type: "local", shellId: s.id }); }} className="q-hover flex items-center gap-3 rounded-xl border border-line bg-white p-3 text-left hover:shadow-md">
              <IconTile icon={Terminal} tone={s.kind === "pwsh" || s.kind === "powerShell" ? "blue" : s.kind === "cmd" ? "slate" : s.kind === "zsh" ? "violet" : s.kind === "fish" ? "teal" : "ink"} size={32} />
              <span className="min-w-0">
                <span className="block text-[13px] font-semibold">{s.name}{s.isDefault && <span className="ml-1.5 text-[11px] font-normal text-faint">default</span>}</span>
                <span className="block truncate font-mono text-[11px] text-mute">{s.program}</span>
              </span>
            </button>
          ))}
        </div>
      )}
      {step === "wsl" && (
        <div className="grid grid-cols-2 gap-2">
          {runtime?.wsl?.distros.map((d) => (
            <button key={d.name} onClick={() => { close(); openTab({ type: "wsl", name: d.name, install: false }); }} className="q-hover flex items-center gap-3 rounded-xl border border-line bg-white p-3 text-left hover:shadow-md">
              <IconTile icon={Layers} tone="orange" size={32} />
              <span className="text-[13px] font-semibold">{d.name}<span className="ml-1.5 text-[11px] font-normal text-faint">WSL {d.version}</span></span>
            </button>
          ))}
          <button onClick={() => { close(); setView("linux"); }} className="rounded-xl border border-dashed border-line-2 p-3 text-left text-[12.5px] text-mute hover:bg-black/[0.02]">
            Install another distribution…
          </button>
        </div>
      )}
    </Modal>
  );
}
