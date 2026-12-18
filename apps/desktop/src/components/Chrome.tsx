// Window chrome: title bar, menu bar, toolbar, status bar, notifications,
// toasts and the Help dialogs.
import clsx from "clsx";
import * as Menu from "@radix-ui/react-dropdown-menu";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  ArrowDown, ArrowUp, Bell, Check, CheckCircle2, ChevronDown, CircleHelp, Clock, Columns2, Cpu, Gauge, HardDrive, Info, Keyboard, MemoryStick,
  Minus, Network, Power, Rows2, Square, X, XCircle, type LucideIcon,
} from "lucide-react";
import { createContext, forwardRef, useContext, useEffect, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { create } from "zustand";
import { api, type AppInfo, type HostMetrics, type LocalMetrics } from "../lib/api";
import { commands } from "../lib/commands";
import { runPluginCommand, usePlugins } from "../lib/plugins";
import { COMPACT_WIDTH, useWindowWidth } from "../lib/runtime";
import { ago, bytes, duration, kb, pct, rate } from "../lib/format";
import { paneIds } from "../lib/layout";
import { useActivePane, useApp, type PaneState } from "../store/app";
import { AppIcon, DistroBadge, distroFromOs, Glyph, LiveDot, PALETTE } from "./icons";
import { Button, menuContent, menuIcon, menuItem, menuLabel, menuSep, menuShortcut, Modal } from "./ui";

const isMac = typeof navigator !== "undefined" && navigator.userAgent.includes("Mac");
const MOD = isMac ? "⌘" : "Ctrl";

export function useAppInfo() {
  const [info, setInfo] = useState<AppInfo | null>(null);
  useEffect(() => {
    api.appInfo().then(setInfo).catch(() => {});
  }, []);
  return info;
}

// ---------------------------------------------------------------------------
// Title bar
// ---------------------------------------------------------------------------

export function TitleBar() {
  const pane = useActivePane();
  const view = useApp((s) => s.view);
  const win = getCurrentWindow();
  const ctl = "flex h-full w-[46px] items-center justify-center text-fg-2 hover:bg-hover hover:text-fg";
  const subtitle = view === "terminal" && pane ? pane.title : null;
  return (
    <header
      data-tauri-drag-region
      onDoubleClick={() => win.toggleMaximize()}
      className={clsx("flex h-[30px] shrink-0 items-center bg-titlebar", isMac ? "pl-[78px]" : "pl-2.5")}
    >
      <img src="/logo.png" alt="" className="pointer-events-none mr-2 h-4 w-4" />
      <span data-tauri-drag-region className="truncate text-[12px] text-fg-2">
        Qubit{subtitle ? <span className="text-muted"> — {subtitle}</span> : null}
      </span>
      <div data-tauri-drag-region className="h-full flex-1" />
      {!isMac && (
        <div className="flex h-full" onDoubleClick={(e) => e.stopPropagation()}>
          <button aria-label="Minimize" className={ctl} onClick={() => win.minimize()}><Minus size={15} strokeWidth={1.5} /></button>
          <button aria-label="Maximize" className={ctl} onClick={() => win.toggleMaximize()}><Square size={12} strokeWidth={1.5} /></button>
          <button aria-label="Close" className={clsx(ctl, "hover:!bg-[#c42b1c] hover:!text-white")} onClick={() => win.close()}><X size={16} strokeWidth={1.5} /></button>
        </div>
      )}
    </header>
  );
}

// ---------------------------------------------------------------------------
// Menu bar
// ---------------------------------------------------------------------------

type Entry =
  | { kind?: "item"; label: string; run: () => void; shortcut?: string; icon?: ReactNode; disabled?: boolean; checked?: boolean; danger?: boolean }
  | { kind: "sep" }
  | { kind: "label"; label: string };

function MenuEntries({ entries }: { entries: Entry[] }) {
  return (
    <>
      {entries.map((e, i) => {
        if (e.kind === "sep") return <Menu.Separator key={i} className={menuSep} />;
        if (e.kind === "label") return <Menu.Label key={i} className={menuLabel}>{e.label}</Menu.Label>;
        return (
          <Menu.Item key={i} disabled={e.disabled} className={clsx(menuItem, e.danger && "text-bad")} onSelect={e.run}>
            <span className={menuIcon}>{e.checked ? <Check size={13} /> : e.icon}</span>
            <span className="truncate">{e.label}</span>
            {e.shortcut && <span className={menuShortcut}>{e.shortcut}</span>}
          </Menu.Item>
        );
      })}
    </>
  );
}

export function MenuBar() {
  const [open, setOpen] = useState<string | null>(null);
  const settings = useApp((s) => s.settings);
  const focusMode = useApp((s) => s.focusMode);
  const connections = useApp((s) => s.connections);
  const pane = useActivePane();
  const tab = useApp((s) => s.tabs.find((t) => t.id === s.activeTab));
  const canRecover = useApp((s) => s.lastSessions.length > 0);
  const st = useApp.getState();
  const noPane = !pane;
  const isSsh = pane?.spec.type === "ssh";
  const plugins = usePlugins((s) => s.list?.plugins);
  useEffect(() => {
    if (!usePlugins.getState().list) usePlugins.getState().load();
  }, []);
  const pluginEntries: Entry[] = (plugins ?? [])
    .filter((p) => p.enabled && p.manifest && (p.manifest.commands.length > 0 || p.manifest.panel))
    .flatMap((p) => [
      { kind: "sep" } as Entry,
      { kind: "label", label: p.manifest!.name } as Entry,
      ...(p.manifest!.panel ? [{ label: "Open panel", run: () => { usePlugins.getState().open(p.id); st.setView("plugins"); } } as Entry] : []),
      ...p.manifest!.commands.map((c) => ({ label: c.title, run: () => runPluginCommand(p, c) }) as Entry),
    ]);

  const menus: { id: string; label: string; entries: Entry[] }[] = [
    {
      id: "terminal",
      label: "Terminal",
      entries: [
        { label: "New local terminal", shortcut: `${MOD}+Shift+T`, icon: <AppIcon id="local" size={13} />, run: commands.newLocalTerminal },
        { label: "New session…", shortcut: `${MOD}+Shift+N`, icon: <AppIcon id="session" size={13} />, run: commands.newSession },
        { kind: "sep" },
        { label: "Copy screen or selection", disabled: noPane, run: commands.copyScreen },
        { label: "Find in terminal…", shortcut: `${MOD}+Shift+F`, disabled: noPane, run: commands.findInTerminal },
        { label: "Clear scrollback", disabled: noPane, run: commands.clearScrollback },
        { label: "Save terminal output…", disabled: noPane, run: commands.saveScrollback },
        { label: "Duplicate session", disabled: noPane, run: commands.duplicate },
        { label: isSsh ? "Reconnect" : "Restart session", disabled: noPane, run: commands.reconnect },
        { kind: "sep" },
        { label: "Close pane", shortcut: `${MOD}+Shift+W`, disabled: noPane, run: commands.closeActivePane },
        { kind: "sep" },
        { label: "Exit", icon: <Power size={13} className="text-bad" />, run: commands.exit },
      ],
    },
    {
      id: "sessions",
      label: "Sessions",
      entries: [
        { label: "New session…", shortcut: `${MOD}+Shift+N`, icon: <AppIcon id="session" size={13} />, run: commands.newSession },
        { label: "New SSH connection…", shortcut: `${MOD}+Shift+S`, icon: <AppIcon id="servers" size={13} />, run: commands.newSshConnection },
        { label: "Manage servers", run: () => st.setView("servers") },
        { label: "Sessions overview", run: () => st.setView("sessions") },
        { label: "Recover previous sessions", disabled: !canRecover, run: st.recoverSessions },
        ...(connections.length ? [{ kind: "sep" } as Entry, { kind: "label", label: "Saved sessions" } as Entry] : []),
        ...connections.slice(0, 12).map((c): Entry => ({ label: c.name, icon: <AppIcon id="servers" size={13} />, run: () => st.openTab({ type: "ssh", profile: c }) })),
      ],
    },
    {
      id: "view",
      label: "View",
      entries: [
        { label: "Home", icon: <AppIcon id="home" size={13} />, run: commands.goHome },
        { label: "Command palette…", shortcut: `${MOD}+K`, run: commands.openPalette },
        { kind: "sep" },
        { label: "Show side panel", checked: settings.sidebar, run: commands.toggleSidebar },
        { label: "Show toolbar", checked: settings.toolbar, run: commands.toggleToolbar },
        { label: "Focus mode", checked: focusMode, run: commands.toggleFocusMode },
        { kind: "sep" },
        { label: "Dark terminal", checked: settings.terminalTheme === "dark", run: commands.toggleTerminalTheme },
        { label: "Increase font size", shortcut: `${MOD}+=`, run: commands.fontBigger },
        { label: "Decrease font size", shortcut: `${MOD}+-`, run: commands.fontSmaller },
        { label: "Reset font size", shortcut: `${MOD}+0`, run: commands.fontReset },
      ],
    },
    {
      id: "split",
      label: "Split",
      entries: [
        { label: "Split right", shortcut: `${MOD}+Shift+D`, icon: <Columns2 size={13} />, disabled: !tab, run: commands.splitRight },
        { label: "Split down", shortcut: `${MOD}+Shift+E`, icon: <Rows2 size={13} />, disabled: !tab, run: commands.splitDown },
        { kind: "sep" },
        { label: "MultiExec (type in all panes)", checked: !!tab?.broadcast, disabled: !tab, run: commands.toggleMultiExec },
      ],
    },
    {
      id: "tools",
      label: "Tools",
      entries: [
        { label: "Network tools", icon: <AppIcon id="network" size={13} />, run: () => st.setView("tools") },
        { label: "Servers management…", icon: <AppIcon id="servers" size={13} />, run: () => st.setManager("servers") },
        { label: "SSH tunnel manager…", icon: <AppIcon id="tunnels" size={13} />, run: () => st.setManager("tunnels") },
        { label: "SSH tunnels page", run: () => st.setView("tunnels") },
        { label: "Linux environments", icon: <AppIcon id="linux" size={13} />, run: () => st.setView("linux") },
        { label: "Containers", icon: <AppIcon id="containers" size={13} />, run: () => st.setView("containers") },
        { label: "Kubernetes", icon: <AppIcon id="kubernetes" size={13} />, run: () => st.setView("kubernetes") },
        { label: "DevOps pipelines and toolchain", icon: <AppIcon id="devops" size={13} />, run: () => st.setView("devops") },
        { label: "Developer tools (XML, JSON, encoders)", icon: <AppIcon id="devtools" size={13} />, run: () => st.setView("devtools") },
        { label: "Local terminals", icon: <AppIcon id="local" size={13} />, run: () => st.setView("local") },
        { kind: "sep" },
        { label: "Remote desktop (RDP)…", icon: <AppIcon id="remote" size={13} />, run: () => st.setRemoteDialog({ protocol: "rdp" }) },
        { label: "Remote desktop (VNC)…", run: () => st.setRemoteDialog({ protocol: "vnc" }) },
        { label: "Remote desktops", run: () => st.setView("remote") },
        { label: "Cloud providers", icon: <AppIcon id="cloud" size={13} />, run: () => st.setView("cloud") },
      ],
    },
    {
      id: "settings",
      label: "Settings",
      entries: [
        { label: "Configuration…", icon: <AppIcon id="settings" size={13} />, run: commands.openSettings },
        { kind: "sep" },
        { label: "Low-resource mode", checked: settings.lowResource, run: () => st.setSettings({ lowResource: !settings.lowResource }) },
        { label: "Session banner", checked: settings.banner, run: () => st.setSettings({ banner: !settings.banner }) },
        { label: "Open SFTP browser on SSH login", checked: settings.followSftp, run: () => st.setSettings({ followSftp: !settings.followSftp }) },
      ],
    },
    {
      id: "macros",
      label: "Macros",
      entries: [
        { label: "Show macros panel", icon: <AppIcon id="macros" size={13} />, run: () => st.setSideTab("macros") },
        { label: "Manage macros", run: () => st.setView("macros") },
        { kind: "sep" },
        { label: "MultiExec (type in all panes)", checked: !!tab?.broadcast, disabled: !tab, run: commands.toggleMultiExec },
      ],
    },
    {
      id: "plugins",
      label: "Plugins",
      entries: [
        { label: "Manage plugins", icon: <AppIcon id="plugins" size={13} />, run: () => st.setView("plugins") },
        { label: "Reload plugins", run: () => usePlugins.getState().load() },
        ...pluginEntries,
      ],
    },
    {
      id: "help",
      label: "Help",
      entries: [
        { label: "Keyboard shortcuts", icon: <Keyboard size={13} />, run: () => st.setHelpDialog("shortcuts") },
        { kind: "sep" },
        { label: "About Qubit", icon: <Info size={13} />, run: () => st.setHelpDialog("about") },
      ],
    },
  ];

  return (
    <nav className="flex h-[22px] shrink-0 items-stretch border-b border-border bg-chrome px-1 text-[12px]">
      {menus.map((m) => (
        <Menu.Root key={m.id} modal={false} open={open === m.id} onOpenChange={(o) => setOpen((cur) => (o ? m.id : cur === m.id ? null : cur))}>
          <Menu.Trigger
            className="px-2 text-fg-2 outline-none hover:bg-hover data-[state=open]:bg-hover data-[state=open]:text-fg"
            onPointerEnter={() => open && open !== m.id && setOpen(m.id)}
          >
            {m.label}
          </Menu.Trigger>
          <Menu.Portal>
            <Menu.Content align="start" sideOffset={0} className={clsx(menuContent, "min-w-[240px]")}>
              <MenuEntries entries={m.entries} />
            </Menu.Content>
          </Menu.Portal>
        </Menu.Root>
      ))}
    </nav>
  );
}

// ---------------------------------------------------------------------------
// Toolbar
// ---------------------------------------------------------------------------

type ToolButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> & { icon: ReactNode; label: string; active?: boolean; dropdown?: boolean; compact?: boolean };

/** Icon-only toolbar (small windows). */
const CompactToolbar = createContext(false);

const ToolButton = forwardRef<HTMLButtonElement, ToolButtonProps>(function ToolButton({ icon, label, active, title, dropdown, compact: compactProp, className, ...rest }, ref) {
  const compact = useContext(CompactToolbar) || compactProp;
  return (
    <button
      ref={ref}
      type="button"
      title={title ?? label}
      {...rest}
      className={clsx(
        "flex shrink-0 flex-col items-center justify-center gap-1 rounded-[3px] border text-[11px] text-fg-2 outline-none",
        compact ? "h-[32px] min-w-[32px] px-1" : "h-[50px] min-w-[54px] px-1.5",
        active ? "border-accent/60 bg-select/60 text-fg" : "border-transparent hover:border-border-strong hover:bg-raised hover:text-fg",
        "disabled:opacity-40 disabled:hover:border-transparent disabled:hover:bg-transparent data-[state=open]:border-border-strong data-[state=open]:bg-raised",
        className,
      )}
    >
      {icon}
      {!compact && (
        <span className="flex items-center gap-0.5 leading-none">
          {label}
          {dropdown && <ChevronDown size={9} className="text-muted" />}
        </span>
      )}
    </button>
  );
});

function ToolMenu({ icon, label, entries, compact }: { icon: ReactNode; label: string; entries: Entry[]; compact?: boolean }) {
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger asChild>
        <ToolButton icon={icon} label={label} dropdown compact={compact} />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content align="start" sideOffset={2} className={menuContent}>
          <MenuEntries entries={entries} />
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}

export function Toolbar() {
  const view = useApp((s) => s.view);
  const settings = useApp((s) => s.settings);
  const focusMode = useApp((s) => s.focusMode);
  const tab = useApp((s) => s.tabs.find((t) => t.id === s.activeTab));
  const panesInTab = tab ? paneIds(tab.layout).length : 0;
  const st = useApp.getState();
  // Snapped or small windows: icons only, so every button stays reachable.
  const compact = useWindowWidth() < COMPACT_WIDTH;
  const size = compact ? 18 : 24;
  const I = (id: string) => <AppIcon id={id} size={size} strokeWidth={1.6} />;
  const sep = <span className={clsx("mx-1 w-px shrink-0 self-center bg-border", compact ? "h-6" : "h-9")} />;

  return (
    <CompactToolbar.Provider value={compact}>
    <div className={clsx("scroll-thin flex shrink-0 items-center gap-0.5 overflow-x-auto border-b border-border bg-chrome px-1.5", compact ? "h-[38px]" : "h-[56px]")}>
      <ToolButton icon={I("session")} label="Session" title={`New session (${MOD}+Shift+N)`} onClick={commands.newSession} />
      <ToolButton icon={I("servers")} label="Servers" title="Servers management: share a folder over HTTP or TFTP" onClick={() => st.setManager("servers")} />
      <ToolButton icon={I("tools")} label="Tools" active={view === "tools"} onClick={() => st.setView("tools")} />
      <ToolButton icon={I("sessions")} label="Sessions" active={view === "sessions"} onClick={() => st.setView("sessions")} />
      <ToolMenu
        compact={compact}
        icon={I("display")}
        label="View"
        entries={[
          { label: "Home", run: commands.goHome },
          { label: "Show side panel", checked: settings.sidebar, run: commands.toggleSidebar },
          { label: "Focus mode", checked: focusMode, run: commands.toggleFocusMode },
          { label: "Dark terminal", checked: settings.terminalTheme === "dark", run: commands.toggleTerminalTheme },
          { kind: "sep" },
          { label: "Increase font size", run: commands.fontBigger },
          { label: "Decrease font size", run: commands.fontSmaller },
        ]}
      />
      {sep}
      <ToolMenu
        compact={compact}
        icon={I("split")}
        label="Split"
        entries={[
          { label: "Split right", shortcut: `${MOD}+Shift+D`, icon: <Columns2 size={13} />, disabled: !tab, run: commands.splitRight },
          { label: "Split down", shortcut: `${MOD}+Shift+E`, icon: <Rows2 size={13} />, disabled: !tab, run: commands.splitDown },
        ]}
      />
      <ToolButton
        icon={I("multiexec")}
        label="MultiExec"
        title="Type in every pane of this tab at once"
        active={!!tab?.broadcast}
        disabled={panesInTab < 2}
        onClick={commands.toggleMultiExec}
      />
      <ToolButton icon={I("tunnels")} label="Tunneling" title="SSH tunnel manager" onClick={() => st.setManager("tunnels")} />
      <ToolButton icon={I("macros")} label="Macros" active={view === "macros"} onClick={() => st.setView("macros")} />
      <ToolButton icon={I("local")} label="Shells" onClick={() => st.setNewSession(true,"local")} />
      <ToolButton icon={I("linux")} label="Linux" active={view === "linux"} onClick={() => st.setView("linux")} />
      <ToolButton icon={I("containers")} label="Containers" active={view === "containers"} onClick={() => st.setView("containers")} />
      <ToolButton icon={I("kubernetes")} label="Kubernetes" active={view === "kubernetes"} onClick={() => st.setView("kubernetes")} />
      <ToolButton icon={I("devops")} label="DevOps" active={view === "devops"} onClick={() => st.setView("devops")} />
      <ToolButton icon={I("devtools")} label="Dev tools" active={view === "devtools"} onClick={() => st.setView("devtools")} />
      <ToolButton icon={I("plugins")} label="Plugins" active={view === "plugins"} onClick={() => st.setView("plugins")} />
      <ToolButton icon={I("remote")} label="Remote" active={view === "remote"} onClick={() => st.setView("remote")} />
      {sep}
      <ToolButton icon={I("settings")} label="Settings" onClick={commands.openSettings} />
      <ToolMenu
        compact={compact}
        icon={<CircleHelp size={size} strokeWidth={1.6} color={PALETTE.blue} />}
        label="Help"
        entries={[
          { label: "Keyboard shortcuts", icon: <Keyboard size={13} />, run: () => st.setHelpDialog("shortcuts") },
          { label: "About Qubit", icon: <Info size={13} />, run: () => st.setHelpDialog("about") },
        ]}
      />
      <div className="min-w-2 flex-1" />
      <ToolButton icon={<X size={compact ? 19 : 25} strokeWidth={3} color={PALETTE.blue} />} label="X11" title="SSH with X11 forwarding to a local X server" onClick={() => st.setNewSession(true,"x11")} />
      <ToolButton icon={<Power size={size} strokeWidth={1.6} color={PALETTE.red} />} label="Exit" onClick={commands.exit} />
    </div>
    </CompactToolbar.Provider>
  );
}

// ---------------------------------------------------------------------------
// Metrics
// ---------------------------------------------------------------------------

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
        } else {
          // Everything that is not a connected SSH session runs on this
          // computer (local shells, WSL, containers, X11/telnet/serial
          // clients), so show this computer rather than waiting forever.
          const m = await api.localMetrics();
          if (!stop) setMetrics({ kind: "local", m });
        }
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

/** Human-readable values for the current metrics, shared by the status bar and the monitor panel. */
export function describeMetrics(metrics: Metrics) {
  const out = {
    cpu: null as number | null, memText: "—", memRatio: null as number | null, diskText: "—", diskRatio: null as number | null,
    up: "—", down: "—", os: null as string | null, kernel: null as string | null, uptime: null as string | null, rtt: null as string | null,
    gpus: [] as { name: string; util: number | null }[], load: null as string | null, swapText: null as string | null, cpuCount: null as number | null,
  };
  if (metrics?.kind === "ssh") {
    const m = metrics.m;
    out.cpu = m.cpuPercent;
    if (m.memTotalKb) { out.memText = `${kb(m.memUsedKb)} / ${kb(m.memTotalKb)}`; out.memRatio = (m.memUsedKb ?? 0) / m.memTotalKb; }
    if (m.diskTotalKb) { out.diskText = `${kb(m.diskUsedKb)} / ${kb(m.diskTotalKb)}`; out.diskRatio = (m.diskUsedKb ?? 0) / m.diskTotalKb; }
    out.up = rate(m.netTxBps);
    out.down = rate(m.netRxBps);
    out.os = m.os;
    out.kernel = m.kernel;
    out.uptime = m.uptimeSecs != null ? duration(m.uptimeSecs) : null;
    out.rtt = m.rttMs != null ? `${Math.round(m.rttMs)} ms` : null;
    out.gpus = m.gpus.map((g) => ({ name: g.name, util: g.utilizationPercent }));
    out.load = m.load ? m.load.map((v) => v.toFixed(2)).join("  ") : null;
    out.swapText = m.swapTotalKb ? `${kb(m.swapUsedKb)} / ${kb(m.swapTotalKb)}` : null;
    out.cpuCount = m.cpuCount;
  } else if (metrics?.kind === "local") {
    const m = metrics.m;
    out.cpu = m.cpuPercent;
    out.memText = `${bytes(m.memUsedBytes)} / ${bytes(m.memTotalBytes)}`;
    out.memRatio = m.memTotalBytes ? m.memUsedBytes / m.memTotalBytes : null;
    if (m.diskTotalBytes) { out.diskText = `${bytes(m.diskUsedBytes)} / ${bytes(m.diskTotalBytes)}`; out.diskRatio = m.diskUsedBytes / m.diskTotalBytes; }
    out.up = rate(m.netTxBps);
    out.down = rate(m.netRxBps);
    out.os = m.os;
    out.uptime = duration(m.uptimeSecs);
    out.cpuCount = m.cpuCount;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Status bar
// ---------------------------------------------------------------------------

function Stat({ icon, color, children, title, className }: { icon: LucideIcon; color: string; children: ReactNode; title?: string; className?: string }) {
  return (
    <span className={clsx("flex h-full items-center gap-1 whitespace-nowrap border-l border-border px-2", className)} title={title}>
      <Glyph icon={icon} color={color} size={12} />
      {children}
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
        <button aria-label="Notifications" title="Notifications" className="relative flex h-full items-center gap-1 border-l border-border px-2 text-fg-2 outline-none hover:bg-hover">
          <Bell size={12} />
          {unread > 0 && <span className="rounded-[2px] bg-accent px-1 text-[10px] leading-[14px] text-white">{unread > 99 ? "99+" : unread}</span>}
        </button>
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content align="end" side="top" sideOffset={4} className={clsx(menuContent, "w-[380px] p-0")}>
          <div className="border-b border-border px-3 py-1.5 text-[12px] font-semibold">Notifications</div>
          {notices.length === 0 && <div className="px-3 py-3 text-[12px] text-muted">No notifications. Connections, transfers and errors are listed here.</div>}
          <div className="scroll-thin max-h-[360px] overflow-y-auto py-1">
            {notices.map((n) => (
              <div key={n.id} className="flex items-start gap-2 px-3 py-1.5">
                {n.kind === "error" ? <XCircle size={14} className="mt-0.5 shrink-0 text-bad" /> : n.kind === "success" ? <CheckCircle2 size={14} className="mt-0.5 shrink-0 text-ok" /> : <Info size={14} className="mt-0.5 shrink-0 text-info" />}
                <div className="min-w-0 flex-1">
                  <div className="text-[12px] leading-snug">{n.text}</div>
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

export function StatusBar() {
  const pane = useActivePane();
  const metrics = useMetrics((s) => s.metrics);
  const waiting = pane?.status === "error" && ["needsPassword", "keyNeedsPassphrase", "hostKeyUnknown"].includes(pane.error?.code ?? "");
  const tone = !pane ? "idle" : pane.status === "open" ? "ok" : pane.status === "connecting" ? "busy" : waiting ? "warn" : pane.status === "error" ? "bad" : "idle";
  const label = !pane ? "Ready" : pane.status === "open" ? "Connected" : pane.status === "connecting" ? "Connecting…" : waiting ? "Waiting for input" : pane.status === "error" ? "Error" : "Closed";
  const d = describeMetrics(metrics);
  const scope = metrics?.kind === "ssh" ? "Remote" : "Local";

  return (
    <footer className="flex h-[22px] shrink-0 items-stretch overflow-hidden border-t border-border bg-chrome text-[11.5px] text-fg-2">
      <span className="flex min-w-0 items-center gap-1.5 px-2">
        <LiveDot tone={tone} size={7} />
        <span className="max-w-[280px] truncate">{label}{pane ? ` — ${pane.title}` : ""}</span>
      </span>
      {d.os && (
        <span className="flex min-w-0 max-w-[220px] items-center gap-1.5 border-l border-border px-2 max-[1100px]:hidden">
          <DistroBadge id={paneDistro(pane) ?? distroFromOs(d.os)} size={12} />
          <span className="truncate">{d.os}</span>
        </span>
      )}
      <Stat icon={Cpu} color={PALETTE.blue} title={`${scope} CPU usage`}>{pct(d.cpu)}</Stat>
      <Stat icon={MemoryStick} color={PALETTE.green} title={`${scope} memory used / total`}>{d.memText}</Stat>
      <Stat icon={HardDrive} color={PALETTE.yellow} title={`${scope} disk used / total`} className="max-[800px]:hidden">{d.diskText}</Stat>
      {d.gpus.length > 0 && <Stat icon={Gauge} color={PALETTE.violet} title="GPU utilization">{d.gpus.map((g) => pct(g.util)).join(" · ")}</Stat>}
      <Stat icon={ArrowUp} color={PALETTE.orange} title="Upload" className="max-[700px]:hidden">{d.up}</Stat>
      <Stat icon={ArrowDown} color={PALETTE.teal} title="Download" className="max-[700px]:hidden">{d.down}</Stat>
      {d.rtt && <Stat icon={Network} color={PALETTE.sky} title="SSH round-trip time">{d.rtt}</Stat>}
      {d.uptime && <Stat icon={Clock} color={PALETTE.slate} title="Uptime" className="max-[1000px]:hidden">{d.uptime}</Stat>}
      <div className="flex-1 border-l border-border" />
      <Notifications />
    </footer>
  );
}

export function Toasts() {
  const toasts = useApp((s) => s.toasts);
  return (
    <div className="pointer-events-none fixed bottom-8 right-3 z-[60] flex flex-col items-end gap-1.5">
      {toasts.map((t) => (
        <div
          key={t.id}
          onClick={() => useApp.getState().dismissToast(t.id)}
          className={clsx(
            "anim-pop pointer-events-auto flex max-w-[420px] items-start gap-2 rounded-[3px] border border-border-strong border-l-[3px] bg-panel px-3 py-2 text-[12px] shadow-pop",
            t.kind === "error" ? "border-l-bad" : t.kind === "success" ? "border-l-ok" : "border-l-info",
          )}
        >
          {t.kind === "error" ? <XCircle size={14} className="mt-px shrink-0 text-bad" /> : t.kind === "success" ? <CheckCircle2 size={14} className="mt-px shrink-0 text-ok" /> : <Info size={14} className="mt-px shrink-0 text-info" />}
          {t.text}
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Help dialogs
// ---------------------------------------------------------------------------

const SHORTCUTS: [string, string][] = [
  [`${MOD}+K`, "Command palette"],
  [`${MOD}+Shift+N`, "New session"],
  [`${MOD}+Shift+T`, "New local terminal"],
  [`${MOD}+Shift+S`, "New SSH connection"],
  [`${MOD}+Shift+W`, "Close pane"],
  [`${MOD}+Shift+D`, "Split right"],
  [`${MOD}+Shift+E`, "Split down"],
  [`${MOD}+Tab`, "Next tab"],
  [`${MOD}+Shift+Tab`, "Previous tab"],
  [`${MOD}+Shift+F`, "Find in terminal"],
  [`${MOD}+Shift+C`, "Copy selection"],
  [`${MOD}+Shift+V`, "Paste"],
  [`${MOD}+=  /  ${MOD}+-`, "Font size"],
  ["Right click", "Paste into terminal"],
  ["Middle click", "Close tab"],
];

export function HelpDialogs() {
  const d = useApp((s) => s.helpDialog);
  const close = () => useApp.getState().setHelpDialog(null);
  if (d === "shortcuts") {
    return (
      <Modal open onOpenChange={(o) => !o && close()} title="Keyboard shortcuts" icon={<Keyboard size={14} className="text-info" />} width={440} footer={<Button variant="primary" onClick={close}>OK</Button>}>
        <table className="w-full text-[12px]">
          <tbody>
            {SHORTCUTS.map(([k, v]) => (
              <tr key={k} className="border-b border-border last:border-0">
                <td className="py-1.5 pr-4 font-mono text-[11.5px] text-fg">{k}</td>
                <td className="py-1.5 text-fg-2">{v}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Modal>
    );
  }
  return null;
}
