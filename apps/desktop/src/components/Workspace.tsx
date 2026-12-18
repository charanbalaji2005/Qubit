import clsx from "clsx";
import * as Menu from "@radix-ui/react-dropdown-menu";
import { Box, Columns2, Container, Layers, Maximize2, Minimize2, Plus, Radio, Rows2, Server, SquareTerminal, Terminal, X } from "lucide-react";
import { Fragment, useRef } from "react";
import { newProfile } from "../lib/api";
import { paneIds, type LayoutNode } from "../lib/layout";
import { useApp, type PaneState, type Tab } from "../store/app";
import { TerminalPane } from "./TerminalPane";
import { paneDistro } from "./Chrome";
import { DistroBadge, IconTile, LiveDot } from "./icons";
import { IconButton } from "./ui";

export function paneIcon(p: PaneState | undefined, size = 14) {
  if (!p) return <SquareTerminal size={size} />;
  switch (p.spec.type) {
    case "ssh":
      return <Server size={size} />;
    case "linux":
    case "wsl":
      return <Layers size={size} />;
    case "container":
      return <Container size={size} />;
    default:
      return <SquareTerminal size={size} />;
  }
}

/** Colored icon for a terminal tab or pane. */
export function PaneIcon({ p, size = 22 }: { p: PaneState | undefined; size?: number }) {
  if (!p) return <IconTile icon={Terminal} tone="ink" size={size} />;
  const distro = paneDistro(p);
  if (p.status === "connecting") return <IconTile icon={p.spec.type === "ssh" ? Server : Terminal} tone="blue" size={size} animate="pulse" />;
  if (distro && distro !== "linux") return <DistroBadge id={distro} size={size} />;
  switch (p.spec.type) {
    case "ssh":
      return <IconTile icon={Server} tone={p.spec.profile.env === "production" ? "rose" : "emerald"} size={size} />;
    case "container":
      return <IconTile icon={Box} tone="cyan" size={size} />;
    case "linux":
    case "wsl":
      return <IconTile icon={Layers} tone="orange" size={size} />;
    default:
      return <IconTile icon={Terminal} tone="ink" size={size} />;
  }
}

function statusTone(p?: PaneState): "ok" | "busy" | "bad" | "idle" | "warn" {
  if (!p) return "idle";
  return p.status === "open" ? "ok" : p.status === "connecting" ? "busy" : p.status === "error" ? "bad" : "idle";
}

function Splitter({ dir, onDrag }: { dir: "row" | "col"; onDrag: (delta: number, total: number) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  return (
    <div
      ref={ref}
      role="separator"
      aria-orientation={dir === "row" ? "vertical" : "horizontal"}
      className={clsx("group relative z-10 shrink-0", dir === "row" ? "w-1.5 cursor-col-resize" : "h-1.5 cursor-row-resize")}
      onPointerDown={(e) => {
        const parent = ref.current?.parentElement;
        if (!parent) return;
        const total = dir === "row" ? parent.clientWidth : parent.clientHeight;
        let last = dir === "row" ? e.clientX : e.clientY;
        (e.target as HTMLElement).setPointerCapture(e.pointerId);
        const move = (ev: PointerEvent) => {
          const pos = dir === "row" ? ev.clientX : ev.clientY;
          onDrag(pos - last, total);
          last = pos;
        };
        const up = () => {
          window.removeEventListener("pointermove", move);
          window.removeEventListener("pointerup", up);
        };
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", up);
      }}
    >
      <div className={clsx("absolute rounded-full bg-ink/0 transition-colors group-hover:bg-ink/20", dir === "row" ? "inset-y-2 left-0.5 w-0.5" : "inset-x-2 top-0.5 h-0.5")} />
    </div>
  );
}

function Layout({ tab, node, path, multi }: { tab: Tab; node: LayoutNode; path: number[]; multi: boolean }) {
  if (node.type === "pane") {
    return <TerminalPane paneId={node.paneId} active={tab.activePane === node.paneId} multi={multi} />;
  }
  const resize = (i: number, delta: number, total: number) => {
    // Move the boundary between child i and i+1, keeping both >= 8%.
    const pct = (delta / Math.max(total, 1)) * 100;
    const sizes = [...node.sizes];
    const sum = sizes[i] + sizes[i + 1];
    sizes[i] = Math.min(Math.max(8, sizes[i] + pct), sum - 8);
    sizes[i + 1] = sum - sizes[i];
    useApp.getState().resizeSplit(tab.id, path, sizes);
  };
  return (
    <div className={clsx("flex h-full w-full min-h-0 min-w-0", node.dir === "row" ? "flex-row" : "flex-col")}>
      {node.children.map((c, i) => (
        <Fragment key={c.type === "pane" ? c.paneId : `s${i}`}>
          {i > 0 && <Splitter dir={node.dir} onDrag={(d, t) => resize(i - 1, d, t)} />}
          <div className="min-h-0 min-w-0" style={{ flexBasis: 0, flexGrow: node.sizes[i] }}>
            <Layout tab={tab} node={c} path={[...path, i]} multi={multi} />
          </div>
        </Fragment>
      ))}
    </div>
  );
}

export function NewTabMenu({ children }: { children: React.ReactNode }) {
  const shells = useApp((s) => s.shells);
  const connections = useApp((s) => s.connections);
  const { openTab, editConnection, setView } = useApp.getState();
  const item = "flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-[12.5px] outline-none data-[highlighted]:bg-black/[0.05]";
  return (
    <Menu.Root>
      <Menu.Trigger asChild>{children}</Menu.Trigger>
      <Menu.Portal>
        <Menu.Content align="start" sideOffset={6} className="anim-pop z-50 min-w-[240px] rounded-xl border border-line bg-white p-1 shadow-pop">
          <Menu.Label className="px-2 pb-1 pt-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-faint">Local shells</Menu.Label>
          {shells.map((s) => (
            <Menu.Item key={s.id} className={item} onSelect={() => openTab({ type: "local", shellId: s.id })}>
              <SquareTerminal size={14} className="text-mute" /> {s.name}
              {s.isDefault && <span className="ml-auto text-[10.5px] text-faint">default</span>}
            </Menu.Item>
          ))}
          {connections.length > 0 && (
            <>
              <Menu.Separator className="my-1 h-px bg-line" />
              <Menu.Label className="px-2 pb-1 pt-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-faint">SSH</Menu.Label>
              {connections.slice(0, 8).map((c) => (
                <Menu.Item key={c.id} className={item} onSelect={() => openTab({ type: "ssh", profile: c })}>
                  <Server size={14} className="text-mute" /> {c.name}
                  <span className="ml-auto truncate pl-3 font-mono text-[10.5px] text-faint">{c.host}</span>
                </Menu.Item>
              ))}
            </>
          )}
          <Menu.Separator className="my-1 h-px bg-line" />
          <Menu.Item className={item} onSelect={() => editConnection(newProfile())}>
            <Plus size={14} className="text-mute" /> New SSH connection…
          </Menu.Item>
          <Menu.Item className={item} onSelect={() => setView("linux")}>
            <Layers size={14} className="text-mute" /> Launch local Linux…
          </Menu.Item>
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}

export function Workspace() {
  const tabs = useApp((s) => s.tabs);
  const activeTab = useApp((s) => s.activeTab);
  const panes = useApp((s) => s.panes);
  const focusMode = useApp((s) => s.focusMode);
  const { setActiveTab, closeTab, splitActive, toggleBroadcast, setFocusMode } = useApp.getState();
  const tab = tabs.find((t) => t.id === activeTab);
  const broadcastTargets = tab ? paneIds(tab.layout).map((id) => panes[id]) : [];
  const prodInBroadcast = broadcastTargets.some((p) => p?.spec.type === "ssh" && p.spec.profile.env === "production");

  return (
    <div className="glass flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-3xl">
      <div className="flex h-16 shrink-0 items-center gap-1.5 px-3">
        <div className="scroll-thin flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
          {tabs.map((t) => {
            const ids = paneIds(t.layout);
            const p = panes[t.activePane] ?? panes[ids[0]];
            const isActive = t.id === activeTab;
            const activity = ids.some((id) => panes[id]?.activity);
            return (
              <div
                key={t.id}
                role="tab"
                aria-selected={isActive}
                onMouseDown={(e) => {
                  if (e.button === 1) {
                    e.preventDefault();
                    closeTab(t.id);
                  } else setActiveTab(t.id);
                }}
                className={clsx(
                  "q-hover group relative flex h-11 max-w-[240px] shrink-0 cursor-default items-center gap-2.5 rounded-xl pl-3 pr-2 text-[13.5px] transition-colors",
                  isActive ? "bg-white text-ink shadow-[0_1px_3px_rgba(0,0,0,0.06),0_0_0_1px_rgba(0,0,0,0.05)]" : "text-ink-2 hover:bg-black/[0.04]",
                )}
              >
                <span className="relative">
                  <PaneIcon p={p} size={22} />
                  <span className="absolute -bottom-0.5 -right-0.5 rounded-full ring-2 ring-white">
                    <LiveDot tone={statusTone(p)} size={7} />
                  </span>
                </span>
                <span className="truncate font-medium">{p?.title ?? "Terminal"}</span>
                {ids.length > 1 && <span className="rounded-md bg-black/[0.06] px-1.5 text-[10.5px] font-semibold text-mute">{ids.length}</span>}
                {activity && !isActive && <span className="h-1.5 w-1.5 rounded-full bg-info anim-pulse" title="New output" />}
                {t.broadcast && <Radio size={13} className="text-warn anim-pulse" />}
                <button
                  aria-label="Close tab"
                  className="ml-0.5 rounded-md p-0.5 text-faint transition-opacity hover:bg-black/[0.06] hover:text-ink"
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={() => closeTab(t.id)}
                >
                  <X size={14} />
                </button>
                {isActive && <span className="q-active-bar absolute -bottom-1.5 left-3 right-3 h-[3px] rounded-full" />}
              </div>
            );
          })}
          <NewTabMenu>
            <button aria-label="New tab" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-ink-2 transition-transform hover:rotate-90 hover:bg-black/[0.05]">
              <Plus size={19} />
            </button>
          </NewTabMenu>
        </div>
        <div className="flex items-center gap-0.5 pl-2">
          <IconButton className="!h-9 !w-9" label="Split right (Ctrl+Shift+D)" disabled={!tab} onClick={() => splitActive("row")}><Columns2 size={18} /></IconButton>
          <IconButton className="!h-9 !w-9" label="Split down (Ctrl+Shift+E)" disabled={!tab} onClick={() => splitActive("col")}><Rows2 size={18} /></IconButton>
          <IconButton className="!h-9 !w-9" label={focusMode ? "Exit focus mode" : "Focus mode (hide side panels)"} onClick={() => setFocusMode(!focusMode)}>
            {focusMode ? <Minimize2 size={17} /> : <Maximize2 size={17} />}
          </IconButton>
          <IconButton
            label="Broadcast input to all panes in this tab (MultiExec)"
            disabled={!tab || broadcastTargets.length < 2}
            active={tab?.broadcast}
            className={clsx("!h-9 !w-9", tab?.broadcast && "!bg-amber-500/15 !text-amber-700")}
            onClick={() => tab && toggleBroadcast(tab.id)}
          >
            <Radio size={18} />
          </IconButton>
        </div>
      </div>
      {tab?.broadcast && (
        <div className={clsx("flex items-center gap-2 border-b px-3 py-1.5 text-[12px]", prodInBroadcast ? "border-bad/20 bg-red-500/[0.06] text-red-800" : "border-amber-500/20 bg-amber-500/[0.07] text-amber-900")}>
          <Radio size={13} />
          <span className="font-medium">Broadcasting keystrokes to {broadcastTargets.length} panes:</span>
          <span className="truncate">{broadcastTargets.map((p) => p?.title).join(" · ")}</span>
          {prodInBroadcast && <span className="font-semibold">— includes production</span>}
          <button className="ml-auto font-medium underline-offset-2 hover:underline" onClick={() => toggleBroadcast(tab.id)}>Stop</button>
        </div>
      )}
      <div className="relative min-h-0 flex-1 px-3 pb-3">
        {tabs.map((t) => (
          <div key={t.id} className={clsx("absolute inset-x-3 bottom-3 top-0", t.id === activeTab ? "visible" : "invisible")}>
            <Layout tab={t} node={t.layout} path={[]} multi={paneIds(t.layout).length > 1} />
          </div>
        ))}
        {tabs.length === 0 && <Welcome />}
      </div>
    </div>
  );
}

function Welcome() {
  const shells = useApp((s) => s.shells);
  const connections = useApp((s) => s.connections);
  const { openTab, setView } = useApp.getState();
  const def = shells.find((s) => s.isDefault) ?? shells[0];
  const card = "q-hover glass flex flex-col items-start gap-2.5 rounded-2xl p-4 text-left transition-transform hover:-translate-y-0.5";
  return (
    <div className="flex h-full flex-col items-center justify-center gap-8 p-8">
      <div className="text-center">
        <img src="/logo.png" alt="" className="mx-auto mb-4 h-14 w-14 rounded-2xl shadow-lg" />
        <h1 className="text-[22px] font-semibold tracking-tight">Welcome to Qubit</h1>
        <p className="mt-1 text-[13px] text-mute">Terminals, servers and tools in one local-first workspace.</p>
      </div>
      <div className="grid w-full max-w-[720px] grid-cols-3 gap-3">
        <button className={card} onClick={() => openTab({ type: "local", shellId: def?.id })}>
          <IconTile icon={SquareTerminal} tone="ink" size={36} />
          <div className="text-[13px] font-semibold">Open {def?.name ?? "a shell"}</div>
          <div className="text-[12px] text-mute">A local terminal on this computer. <span className="kbd">Ctrl+Shift+T</span></div>
        </button>
        <button className={card} onClick={() => useApp.getState().editConnection(newProfile())}>
          <IconTile icon={Server} tone="emerald" size={36} />
          <div className="text-[13px] font-semibold">Connect a server</div>
          <div className="text-[12px] text-mute">Any VPS or machine with SSH — password, key, agent or jump host.</div>
        </button>
        <button className={card} onClick={() => setView("linux")}>
          <IconTile icon={Layers} tone="orange" size={36} />
          <div className="text-[13px] font-semibold">Launch local Linux</div>
          <div className="text-[12px] text-mute">Ubuntu, Fedora, Arch and more via WSL, Docker or Podman. Free.</div>
        </button>
      </div>
      {connections.length > 0 && (
        <div className="w-full max-w-[720px]">
          <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-faint">Recent servers</div>
          <div className="flex flex-wrap gap-2">
            {[...connections].sort((a, b) => (b.lastUsedAt ?? 0) - (a.lastUsedAt ?? 0)).slice(0, 6).map((c) => (
              <button key={c.id} className="q-hover glass flex items-center gap-2 rounded-xl px-3 py-2 text-[12.5px] hover:bg-white" onClick={() => openTab({ type: "ssh", profile: c })}>
                <IconTile icon={Server} tone={c.env === "production" ? "rose" : "emerald"} size={20} /> {c.name}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
