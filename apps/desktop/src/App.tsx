import clsx from "clsx";
import { VncHost } from "./components/Vnc";
import { FtpHost } from "./components/Ftp";
import { useEffect, useRef, useState } from "react";
import { HelpDialogs, MenuBar, MetricsPoller, StatusBar, TitleBar, Toasts, Toolbar } from "./components/Chrome";
import { CloseConfirmHost } from "./components/CloseConfirm";
import { CommandPalette } from "./components/CommandPalette";
import { ConnectionDialog } from "./components/ConnectionDialog";
import { PromptHost } from "./components/PromptHost";
import { SidePanel, SideRail } from "./components/Sidebar";
import { NewSessionDialog, RemoteDesktopDialog } from "./components/SessionDialogs";
import { TabStrip, Workspace } from "./components/Workspace";
import { commands } from "./lib/commands";
import { NARROW_WIDTH, useWindowWidth } from "./lib/runtime";
import { startTerminalSync } from "./lib/terminals";
import { useApp } from "./store/app";
import { CloudView } from "./views/CloudView";
import { ContainersView } from "./views/ContainersView";
import { DevOpsView } from "./views/DevOpsView";
import { DevToolsView } from "./views/DevToolsView";
import { KubernetesView } from "./views/KubernetesView";
import { PluginsView } from "./views/PluginsView";
import { LinuxView } from "./views/LinuxView";
import { LocalView } from "./views/LocalView";
import { RemoteView } from "./views/RemoteView";
import { ServersView } from "./views/ServersView";
import { SessionsView } from "./views/SessionsView";
import { SettingsDialog } from "./views/SettingsView";
import { AboutDialog, ServersManager, TunnelManager } from "./components/Managers";
import { TelemetryConsent } from "./components/TelemetryConsent";
import { ToolsView } from "./views/ToolsView";

const SIDE_KEY = "qubit.sideWidth";
const HIDDEN_FOR_WIDTH_KEY = "qubit.sidebarHiddenForWidth";

function SideHandle({ onDrag }: { onDrag: (dx: number) => void }) {
  const last = useRef(0);
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      className="w-[4px] shrink-0 cursor-col-resize border-r border-border bg-panel hover:bg-accent"
      onPointerDown={(e) => {
        last.current = e.clientX;
        const move = (ev: PointerEvent) => {
          onDrag(ev.clientX - last.current);
          last.current = ev.clientX;
        };
        const up = () => {
          window.removeEventListener("pointermove", move);
          window.removeEventListener("pointerup", up);
          document.body.style.cursor = "";
        };
        document.body.style.cursor = "col-resize";
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", up);
      }}
    />
  );
}

function useShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = useApp.getState();
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;
      const handled = () => {
        e.preventDefault();
        e.stopPropagation();
      };
      if (!e.shiftKey && e.code === "KeyK") {
        handled();
        s.setPalette(!s.paletteOpen);
      } else if (e.shiftKey && e.code === "KeyT") {
        handled();
        commands.newLocalTerminal();
      } else if (e.shiftKey && e.code === "KeyW") {
        handled();
        commands.closeActivePane();
      } else if (e.shiftKey && e.code === "KeyD") {
        handled();
        commands.splitRight();
      } else if (e.shiftKey && e.code === "KeyE") {
        handled();
        commands.splitDown();
      } else if (e.shiftKey && e.code === "KeyN") {
        handled();
        commands.newSession();
      } else if (e.shiftKey && e.code === "KeyS") {
        handled();
        commands.newSshConnection();
      } else if (!e.shiftKey && (e.code === "Equal" || e.code === "NumpadAdd")) {
        handled();
        commands.fontBigger();
      } else if (!e.shiftKey && (e.code === "Minus" || e.code === "NumpadSubtract")) {
        handled();
        commands.fontSmaller();
      } else if (!e.shiftKey && (e.code === "Digit0" || e.code === "Numpad0")) {
        handled();
        commands.fontReset();
      } else if (e.code === "Tab" && s.tabs.length > 1) {
        handled();
        const i = s.tabs.findIndex((t) => t.id === s.activeTab);
        const n = (i + (e.shiftKey ? -1 : 1) + s.tabs.length) % s.tabs.length;
        s.setActiveTab(s.tabs[n].id);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
}

function PageView() {
  const view = useApp((s) => s.view);
  return (
    <div className="min-h-0 min-w-0 flex-1 overflow-hidden bg-bg">
      {view === "sessions" && <SessionsView />}
      {view === "local" && <LocalView />}
      {view === "remote" && <RemoteView />}
      {view === "servers" && <ServersView />}
      {view === "containers" && <ContainersView />}
      {view === "cloud" && <CloudView />}
      {view === "linux" && <LinuxView />}
      {view === "tunnels" && <ToolsView key="tunnels" initial="tunnels" />}
      {view === "tools" && <ToolsView key="tools" />}
      {view === "macros" && <ToolsView key="macros" initial="snippets" />}
      {view === "kubernetes" && <KubernetesView />}
      {view === "devops" && <DevOpsView />}
      {view === "plugins" && <PluginsView />}
      {view === "devtools" && <DevToolsView />}
    </div>
  );
}

export default function App() {
  const view = useApp((s) => s.view);
  const settings = useApp((s) => s.settings);
  useEffect(() => {
    document.documentElement.dataset.theme = settings.appearance;
  }, [settings.appearance]);
  const editing = useApp((s) => s.editing);
  const focusMode = useApp((s) => s.focusMode);
  const [side, setSide] = useState(() => Number(localStorage.getItem(SIDE_KEY)) || 270);
  const [loaded, setLoaded] = useState(false);
  const winW = useWindowWidth();
  const narrow = winW < NARROW_WIDTH;
  // Persisted: quitting while narrow saves `sidebar: false`, and the next
  // launch at full width must still bring the panel back.
  const hiddenForWidth = useRef(localStorage.getItem(HIDDEN_FOR_WIDTH_KEY) === "1");
  useShortcuts();

  useEffect(() => {
    startTerminalSync();
    useApp.getState().loadInitial().finally(() => setLoaded(true));
  }, []);

  // A snapped or small window keeps its width for the terminals: the docked
  // side panel is put away while narrow and comes back when there is room.
  useEffect(() => {
    if (!loaded) return;
    const s = useApp.getState();
    if (narrow && s.settings.sidebar) {
      hiddenForWidth.current = true;
      localStorage.setItem(HIDDEN_FOR_WIDTH_KEY, "1");
      s.setSettings({ sidebar: false });
    } else if (!narrow && hiddenForWidth.current) {
      hiddenForWidth.current = false;
      localStorage.removeItem(HIDDEN_FOR_WIDTH_KEY);
      if (!s.settings.sidebar) s.setSettings({ sidebar: true });
    }
  }, [narrow, loaded]);

  useEffect(() => {
    const t = window.setTimeout(() => localStorage.setItem(SIDE_KEY, String(side)), 300);
    return () => window.clearTimeout(t);
  }, [side]);

  const terminal = view === "terminal";
  const showSide = settings.sidebar && !focusMode;
  // Docked panel never takes more than 30% of the window.
  const sideWidth = Math.max(180, Math.min(side, Math.round(winW * 0.3)));

  return (
    <div className={clsx("flex h-full flex-col bg-bg", settings.lowResource && "low-resource")}>
      <TitleBar />
      {!focusMode && <MenuBar />}
      {!focusMode && settings.toolbar && <Toolbar />}
      <main className="relative flex min-h-0 flex-1">
        {!focusMode && <SideRail />}
        {showSide && narrow && (
          <>
            <div className="absolute inset-y-0 left-[30px] right-0 z-30 bg-black/30" onMouseDown={() => useApp.getState().setSettings({ sidebar: false })} />
            <div className="absolute inset-y-0 left-[30px] z-40 flex min-h-0 border-r border-border-strong shadow-pop" style={{ width: Math.min(300, winW - 60) }}>
              <SidePanel />
            </div>
          </>
        )}
        {showSide && !narrow && (
          <>
            <div className="flex min-h-0 shrink-0" style={{ width: sideWidth }}>
              <SidePanel />
            </div>
            <SideHandle onDrag={(dx) => setSide((w) => Math.min(520, Math.max(180, Math.min(w, sideWidth) + dx)))} />
          </>
        )}
        <section className="flex min-h-0 min-w-0 flex-1 flex-col">
          <TabStrip />
          <div className={clsx("flex min-h-0 min-w-0 flex-1", !terminal && "hidden")}>
            <Workspace />
          </div>
          {!terminal && <PageView />}
        </section>
      </main>
      <StatusBar />
      <MetricsPoller />
      <CommandPalette />
      {editing && <ConnectionDialog />}
      <PromptHost />
      <CloseConfirmHost />
      <NewSessionDialog />
      <RemoteDesktopDialog />
      <SettingsDialog />
      <HelpDialogs />
      <AboutDialog />
      <ServersManager />
      <TunnelManager />
      {loaded && <TelemetryConsent />}
      <Toasts />
      <VncHost />
      <FtpHost />
    </div>
  );
}
