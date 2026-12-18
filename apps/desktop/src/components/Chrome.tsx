// Title bar, status bar, notifications and toasts: the window "chrome".
import clsx from "clsx";
import * as Menu from "@radix-ui/react-dropdown-menu";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { ArrowDown, ArrowUp, Bell, CheckCircle2, Clock, Cpu, Gauge, HardDrive, Info, MemoryStick, Minus, Network, Search, Square, X, XCircle } from "lucide-react";
import { useEffect, useState } from "react";
import { create } from "zustand";
import { api, type HostMetrics, type LocalMetrics } from "../lib/api";
import { ago, bytes, duration, kb, pct, rate } from "../lib/format";
import { useActivePane, useApp, type PaneState, type View } from "../store/app";
import { DistroBadge, distroFromOs, LiveDot, NavIcon } from "./icons";

const NAV: { id: View; label: string; icon: string }[] = [
  { id: "terminal", label: "Terminal", icon: "terminal" },
  { id: "sessions", label: "Sessions", icon: "sessions" },
  { id: "servers", label: "Servers", icon: "servers" },
  { id: "cloud", label: "Cloud", icon: "cloud" },
  { id: "containers", label: "Containers", icon: "containers" },
  { id: "tools", label: "Tools", icon: "tools" },
  { id: "settings", label: "Settings", icon: "settings" },
];

export function useAppInfo() {
  const [info, setInfo] = useState<{ username: string | null; hostname: string | null; platform: string } | null>(null);
  useEffect(() => {
    api.appInfo().then((i) => setInfo({ username: i.username, hostname: i.hostname, platform: i.platform })).catch(() => {});
  }, []);
  return info;
}

function Avatar() {
  const info = useAppInfo();
  const name = info?.username ?? info?.hostname ?? "Qubit";
  const initials = name.replace(/[^a-zA-Z0-9]/g, "").slice(0, 2).toUpperCase() || "Q";
  return (
    <span
      title={`${name}@${info?.hostname ?? "this computer"}`}
      className="inline-flex h-8 w-8 items-center justify-center rounded-full text-[12px] font-semibold text-white ring-2 ring-white"
      style={{ background: "conic-gradient(from 210deg, #6366f1, #ec4899, #f59e0b, #10b981, #3b82f6, #6366f1)" }}
    >
      <span className="flex h-6.5 w-6.5 items-center justify-center rounded-full bg-ink">{initials}</span>
    </span>
  );
}

function Notifications() {
  const notices = useApp((s) => s.notices);
  const unread = useApp((s) => s.unread);
  const markRead = useApp((s) => s.markRead);
  return (
    <Menu.Root onOpenChange={(o) => o && markRead()}>
      <Menu.Trigger asChild>
        <button aria-label="Notifications" className="relative rounded-lg p-2 text-ink-2 hover:bg-black/[0.05]">
          <Bell size={18} className={clsx(unread > 0 && "q-bell")} />
          {unread > 0 && (
            <span className="absolute right-1.5 top-1.5 flex h-2.5 w-2.5">
              <span className="q-ping absolute inset-0 rounded-full bg-red-500" />
              <span className="relative h-2.5 w-2.5 rounded-full bg-red-500 ring-2 ring-white" />
            </span>
          )}
        </button>
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content align="end" sideOffset={8} className="anim-pop z-50 w-[360px] rounded-2xl border border-line bg-white p-2 shadow-pop">
          <div className="px-2 pb-2 pt-1 text-[13px] font-semibold">Notifications</div>
          {notices.length === 0 && <div className="px-2 pb-3 text-[12.5px] text-mute">Nothing yet. Connections, transfers and errors show up here.</div>}
          <div className="scroll-thin max-h-[360px] overflow-y-auto">
            {notices.map((n) => (
              <div key={n.id} className="flex items-start gap-2.5 rounded-lg px-2 py-2 hover:bg-black/[0.03]">
                {n.kind === "error" ? <XCircle size={16} className="mt-0.5 shrink-0 text-bad" /> : n.kind === "success" ? <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-ok" /> : <Info size={16} className="mt-0.5 shrink-0 text-info" />}
                <div className="min-w-0 flex-1">
                  <div className="text-[12.5px] leading-snug">{n.text}</div>
                  <div className="text-[11px] text-faint">{ago(n.at / 1000)}</div>
                </div>
              </div>
            ))}
          </div>
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}

export function TitleBar() {
  const view = useApp((s) => s.view);
  const { setView, setPalette } = useApp.getState();
  const win = getCurrentWindow();
  const isMac = navigator.userAgent.includes("Mac");
  const navActive = (id: View) => view === id || (id === "terminal" && (view === "local" || view === "linux" || view === "remote")) || (id === "tools" && view === "tunnels");
  return (
    <header data-tauri-drag-region className={clsx("flex h-14 shrink-0 items-center gap-3 px-3", isMac && "pl-[80px]")}>
      <button className="flex items-center gap-2.5 pl-1 pr-3" onClick={() => setView("terminal")} data-tauri-drag-region>
        <img src="/logo.png" alt="" className="h-8 w-8 rounded-[9px] shadow-sm" />
        <span className="text-[18px] font-bold tracking-tight">Qubit</span>
      </button>
      <nav className="flex items-center gap-1">
        {NAV.map((n) => {
          const active = navActive(n.id);
          return (
            <button
              key={n.id}
              onClick={() => setView(n.id)}
              className={clsx(
                "q-hover flex h-9 items-center gap-2 rounded-xl px-3 text-[13px] font-medium transition-all",
                active ? "bg-ink text-white shadow-[0_6px_16px_-8px_rgba(0,0,0,0.6)]" : "text-ink-2 hover:bg-black/[0.05]",
              )}
            >
              <NavIcon id={n.icon} size={22} />
              {n.label}
            </button>
          );
        })}
      </nav>
      <div className="flex-1 self-stretch" data-tauri-drag-region onDoubleClick={() => win.toggleMaximize()} />
      <button aria-label="Search (Ctrl+K)" title="Search or jump to… (Ctrl+K)" onClick={() => setPalette(true)} className="rounded-lg p-2 text-ink-2 hover:bg-black/[0.05]">
        <Search size={18} />
      </button>
      <Notifications />
      <Avatar />
      {!isMac && (
        <div className="ml-1 flex items-center border-l border-line pl-2">
          <button aria-label="Minimize" className="flex h-8 w-9 items-center justify-center rounded-md text-ink-2 hover:bg-black/[0.06]" onClick={() => win.minimize()}><Minus size={16} /></button>
          <button aria-label="Maximize" className="flex h-8 w-9 items-center justify-center rounded-md text-ink-2 hover:bg-black/[0.06]" onClick={() => win.toggleMaximize()}><Square size={13} /></button>
          <button aria-label="Close" className="flex h-8 w-9 items-center justify-center rounded-md text-ink-2 hover:bg-red-500 hover:text-white" onClick={() => win.close()}><X size={17} /></button>
        </div>
      )}
    </header>
  );
}

export type Metrics = { kind: "ssh"; m: HostMetrics } | { kind: "local"; m: LocalMetrics } | null;
export interface MetricPoint { t: number; cpu: number | null; mem: number | null; rx: number | null; tx: number | null }

interface MetricsStore {
  metrics: Metrics;
  error: string | null;
  history: MetricPoint[];
  set(m: Metrics): void;
  setError(e: string | null): void;
  reset(): void;
}

export const useMetrics = create<MetricsStore>((set) => ({
  metrics: null,
  error: null,
  history: [],
  set: (metrics) =>
    set((s) => {
      if (!metrics) return { metrics };
      const point: MetricPoint =
        metrics.kind === "ssh"
          ? { t: Date.now(), cpu: metrics.m.cpuPercent, mem: metrics.m.memTotalKb ? ((metrics.m.memUsedKb ?? 0) / metrics.m.memTotalKb) * 100 : null, rx: metrics.m.netRxBps, tx: metrics.m.netTxBps }
          : { t: Date.now(), cpu: metrics.m.cpuPercent, mem: metrics.m.memTotalBytes ? (metrics.m.memUsedBytes / metrics.m.memTotalBytes) * 100 : null, rx: metrics.m.netRxBps, tx: metrics.m.netTxBps };
      return { metrics, history: [...s.history.slice(-59), point] };
    }),
  setError: (error) => set({ error }),
  reset: () => set({ metrics: null, error: null, history: [] }),
}));

/** Polls real metrics for the active pane. Never fabricates: missing values render as “—”. */
export function MetricsPoller() {
  const pane = useActivePane();
  const interval = useApp((s) => s.settings.metricsInterval);
  const lowResource = useApp((s) => s.settings.lowResource);
  const sid = pane?.status === "open" ? pane.sessionId : null;
  const kind = pane?.spec.type;
  const paneId = pane?.id;

  useEffect(() => {
    let stop = false;
    let timer: number | undefined;
    const { set: setMetrics, setError, reset } = useMetrics.getState();
    reset();
    const tick = async () => {
      if (document.hidden) {
        timer = window.setTimeout(tick, interval * 1000);
        return;
      }
      try {
        if (kind === "ssh" && sid) {
          const m = await api.sshMetrics(sid);
          if (!stop) {
            setMetrics({ kind: "ssh", m });
            const p = paneId ? useApp.getState().panes[paneId] : null;
            if (p && m.os && p.os !== m.os) useApp.getState().updatePane(p.id, { os: m.os });
          }
        } else if (kind === "local" || kind === "wsl" || !kind) {
          const m = await api.localMetrics();
          if (!stop) setMetrics({ kind: "local", m });
        } else if (!stop) setMetrics(null);
        if (!stop) setError(null);
      } catch (e) {
        if (!stop) setError(String((e as { message?: string }).message ?? e));
      }
      if (!stop) timer = window.setTimeout(tick, Math.max(1, interval) * 1000 * (lowResource ? 3 : 1));
    };
    tick();
    return () => {
      stop = true;
      window.clearTimeout(timer);
    };
  }, [sid, kind, interval, lowResource, paneId]);

  return null;
}

/** Best icon id for a pane: its distro if known, else its kind. */
export function paneDistro(p: PaneState | null | undefined): string | null {
  if (!p) return null;
  if (p.spec.type === "linux") return p.spec.distroId;
  if (p.spec.type === "wsl") return distroFromOs(p.spec.name) ?? "linux";
  return distroFromOs(p.os);
}

function Stat({ icon, children, title }: { icon: React.ReactNode; children: React.ReactNode; title?: string }) {
  return (
    <span className="flex items-center gap-1.5 whitespace-nowrap" title={title}>
      <span className="text-ink-2">{icon}</span>
      {children}
    </span>
  );
}

export function StatusBar() {
  const pane = useActivePane();
  const metrics = useMetrics((s) => s.metrics);
  const sep = <span className="h-4 w-px bg-line-2" />;
  const waiting = pane?.status === "error" && ["needsPassword", "keyNeedsPassphrase", "hostKeyUnknown"].includes(pane.error?.code ?? "");
  const tone = !pane ? "idle" : pane.status === "open" ? "ok" : pane.status === "connecting" ? "busy" : waiting ? "warn" : pane.status === "error" ? "bad" : "idle";
  const label = !pane ? "No session" : pane.status === "open" ? "Connected" : pane.status === "connecting" ? "Connecting" : waiting ? "Waiting for you" : pane.status === "error" ? "Error" : "Closed";

  let cpu = "—", mem = "—", disk = "—", rx = "—", tx = "—", os: string | null = null, kernel: string | null = null, rtt: string | null = null, gpu: string | null = null, up: string | null = null;
  if (metrics?.kind === "ssh") {
    const m = metrics.m;
    cpu = pct(m.cpuPercent);
    mem = m.memTotalKb ? `${kb(m.memUsedKb)} / ${kb(m.memTotalKb)}` : "—";
    disk = m.diskTotalKb ? `${kb(m.diskUsedKb)} / ${kb(m.diskTotalKb)}` : "—";
    rx = rate(m.netRxBps);
    tx = rate(m.netTxBps);
    os = m.os;
    kernel = m.kernel;
    up = m.uptimeSecs != null ? duration(m.uptimeSecs) : null;
    rtt = m.rttMs != null ? `${Math.round(m.rttMs)} ms` : null;
    if (m.gpus.length) gpu = m.gpus.map((g) => pct(g.utilizationPercent)).join(" · ");
  } else if (metrics?.kind === "local") {
    const m = metrics.m;
    cpu = pct(m.cpuPercent);
    mem = `${bytes(m.memUsedBytes)} / ${bytes(m.memTotalBytes)}`;
    disk = m.diskTotalBytes ? `${bytes(m.diskUsedBytes)} / ${bytes(m.diskTotalBytes)}` : "—";
    rx = rate(m.netRxBps);
    tx = rate(m.netTxBps);
    os = m.os;
    up = duration(m.uptimeSecs);
  }

  return (
    <footer className="glass mx-3 mb-3 flex h-11 shrink-0 items-center gap-4 rounded-2xl px-4 text-[12.5px] text-ink">
      <span className="flex items-center gap-2 font-semibold">
        <LiveDot tone={tone} size={9} />
        <span className="max-w-[260px] truncate">{label}{pane ? `: ${pane.title}` : ""}</span>
      </span>
      {os && (
        <>
          {sep}
          <span className="flex max-w-[220px] items-center gap-2 truncate">
            <DistroBadge id={paneDistro(pane) ?? distroFromOs(os)} size={18} />
            <span className="truncate">{os}</span>
          </span>
        </>
      )}
      {kernel && (
        <>
          {sep}
          <Stat icon={<Network size={14} />} title="Kernel">{kernel}</Stat>
        </>
      )}
      {sep}
      <Stat icon={<Cpu size={14} />} title="CPU usage">CPU {cpu}</Stat>
      <Stat icon={<MemoryStick size={14} />} title="Memory used / total">RAM {mem}</Stat>
      <Stat icon={<HardDrive size={14} />} title="Disk used / total">Disk {disk}</Stat>
      {gpu && <Stat icon={<Gauge size={14} />} title="GPU utilization">GPU {gpu}</Stat>}
      <div className="flex-1" />
      {rtt && <Stat icon={<Network size={14} />} title="SSH round-trip time">{rtt}</Stat>}
      <Stat icon={<ArrowUp size={14} />} title="Upload">{tx}</Stat>
      <Stat icon={<ArrowDown size={14} />} title="Download">{rx}</Stat>
      {up && (
        <>
          {sep}
          <Stat icon={<Clock size={14} />} title="Uptime">{up}</Stat>
        </>
      )}
    </footer>
  );
}

export function Toasts() {
  const toasts = useApp((s) => s.toasts);
  return (
    <div className="pointer-events-none fixed bottom-16 right-4 z-[60] flex flex-col items-end gap-2">
      {toasts.map((t) => (
        <div
          key={t.id}
          onClick={() => useApp.getState().dismissToast(t.id)}
          className={clsx(
            "anim-pop pointer-events-auto flex max-w-[420px] items-start gap-2 rounded-xl border bg-white px-3.5 py-2.5 text-[12.5px] shadow-pop",
            t.kind === "error" ? "border-bad/25 text-red-800" : t.kind === "success" ? "border-ok/25 text-green-800" : "border-line text-ink",
          )}
        >
          {t.kind === "error" ? <XCircle size={15} className="mt-px shrink-0" /> : t.kind === "success" ? <CheckCircle2 size={15} className="mt-px shrink-0" /> : <Info size={15} className="mt-px shrink-0" />}
          {t.text}
        </div>
      ))}
    </div>
  );
}
