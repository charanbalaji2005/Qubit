import clsx from "clsx";
import { useEffect, useRef, useState } from "react";
import { MetricsPoller, StatusBar, TitleBar, Toasts } from "./components/Chrome";
import { CommandPalette } from "./components/CommandPalette";
import { ConnectionDialog } from "./components/ConnectionDialog";
import { PromptHost } from "./components/PromptHost";
import { RightPanel } from "./components/RightPanel";
import { Sidebar } from "./components/Sidebar";
import { NewSessionDialog, RemoteDesktopDialog } from "./components/SessionDialogs";
import { Workspace } from "./components/Workspace";
import { newProfile } from "./lib/api";
import { startTerminalSync } from "./lib/terminals";
import { useApp } from "./store/app";
import { LinuxView } from "./views/LinuxView";
import { ServersView } from "./views/ServersView";
import { SettingsView } from "./views/SettingsView";
import { ToolsView } from "./views/ToolsView";
import { CloudView } from "./views/CloudView";
import { ContainersView } from "./views/ContainersView";
import { LocalView } from "./views/LocalView";
import { RemoteView } from "./views/RemoteView";
import { SessionsView } from "./views/SessionsView";

function SideHandle({ onDrag }: { onDrag: (dx: number) => void }) {
  const last = useRef(0);
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      className="group relative w-2 shrink-0 cursor-col-resize"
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
    >
      <div className="absolute inset-y-6 left-[3px] w-0.5 rounded-full bg-transparent transition-colors group-hover:bg-ink/15" />
    </div>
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
        s.openTab({ type: "local" });
      } else if (e.shiftKey && e.code === "KeyW") {
        handled();
        const tab = s.tabs.find((t) => t.id === s.activeTab);
        if (tab) s.closePane(tab.activePane);
      } else if (e.shiftKey && e.code === "KeyD") {
        handled();
        s.splitActive("row");
      } else if (e.shiftKey && e.code === "KeyE") {
        handled();
        s.splitActive("col");
      } else if (e.shiftKey && e.code === "KeyN") {
        handled();
        s.setNewSession(true);
      } else if (e.shiftKey && e.code === "KeyS") {
        handled();
        s.editConnection(newProfile());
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

export default function App() {
  const view = useApp((s) => s.view);
  const settings = useApp((s) => s.settings);
  const editing = useApp((s) => s.editing);
  const [left, setLeft] = useState(250);
  const [right, setRight] = useState(410);
  useShortcuts();

  useEffect(() => {
    startTerminalSync();
    useApp.getState().loadInitial();
  }, []);

  const terminal = view === "terminal";
  const focusMode = useApp((s) => s.focusMode);
  const showLeft = settings.sidebar && !(terminal && focusMode);
  const showRight = terminal && settings.rightPanel && !focusMode;
  return (
    <div className={clsx("flex h-full flex-col", settings.lowResource && "low-resource")}>
      <TitleBar />
      <main className="flex min-h-0 flex-1 px-3 pb-3 pt-1">
        {showLeft && (
          <>
            <div className="flex min-h-0 shrink-0 flex-col" style={{ width: left }}>
              <Sidebar />
            </div>
            <SideHandle onDrag={(dx) => setLeft((w) => Math.min(380, Math.max(210, w + dx)))} />
          </>
        )}
        <div className={clsx("flex min-h-0 min-w-0 flex-1", !terminal && "hidden")}>
          <Workspace />
        </div>
        {!terminal && (
          <div className="glass min-h-0 min-w-0 flex-1 overflow-hidden rounded-3xl">
            {view === "sessions" && <SessionsView />}
            {view === "local" && <LocalView />}
            {view === "remote" && <RemoteView />}
            {view === "servers" && <ServersView />}
            {view === "containers" && <ContainersView />}
            {view === "cloud" && <CloudView />}
            {view === "linux" && <LinuxView />}
            {view === "tunnels" && <ToolsView initial="tunnels" />}
            {view === "tools" && <ToolsView />}
            {view === "settings" && <SettingsView />}
          </div>
        )}
        {showRight && (
          <>
            <SideHandle onDrag={(dx) => setRight((w) => Math.min(560, Math.max(340, w - dx)))} />
            <div className="flex min-h-0 shrink-0" style={{ width: right }}>
              <RightPanel />
            </div>
          </>
        )}
      </main>
      <StatusBar />
      <MetricsPoller />
      <CommandPalette />
      {editing && <ConnectionDialog />}
      <PromptHost />
      <NewSessionDialog />
      <RemoteDesktopDialog />
      <Toasts />
    </div>
  );
}
