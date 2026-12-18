// The main area: a tab strip (Home, one tab per session, the open page) over
// the terminal layouts, the Home screen, or a full page view.
import clsx from "clsx";
import * as Menu from "@radix-ui/react-dropdown-menu";
import { Box, Layers, Minimize2, Play, Plus, Radio, RotateCcw, Search, Server, SquareTerminal, X } from "lucide-react";
import { Fragment, useMemo, useRef, useState, type ReactNode } from "react";
import { newProfile, type ConnectionProfile } from "../lib/api";
import { paneIds, type LayoutNode } from "../lib/layout";
import { useApp, type PaneState, type Tab, type View } from "../store/app";
import { paneDistro } from "./Chrome";
import { AppIcon, DistroBadge, LiveDot, PALETTE } from "./icons";
import { parseQuick, quickConnect } from "./Sidebar";
import { TerminalPane } from "./TerminalPane";
import { Button, menuContent, menuIcon, menuItem, menuLabel, menuSep } from "./ui";

/** Small icon for a terminal tab or pane: the distro when known, else the session kind. */
export function PaneIcon({ p, size = 14 }: { p: PaneState | undefined; size?: number }) {
  if (!p) return <SquareTerminal size={size} color={PALETTE.white} />;
  const distro = paneDistro(p);
  if (distro && distro !== "linux") return <DistroBadge id={distro} size={size} />;
  switch (p.spec.type) {
    case "ssh":
      return <Server size={size} color={p.spec.profile.env === "production" ? PALETTE.red : PALETTE.green} strokeWidth={1.9} />;
    case "container":
      return <Box size={size} color={PALETTE.cyan} strokeWidth={1.9} />;
    case "linux":
    case "wsl":
      return <Layers size={size} color={PALETTE.orange} strokeWidth={1.9} />;
    default:
      return <SquareTerminal size={size} color={PALETTE.slate} strokeWidth={1.9} />;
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
      className={clsx("z-10 shrink-0 bg-border hover:bg-accent", dir === "row" ? "w-[4px] cursor-col-resize" : "h-[4px] cursor-row-resize")}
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
    />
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

export function NewTabMenu({ children }: { children: ReactNode }) {
  const shells = useApp((s) => s.shells);
  const connections = useApp((s) => s.connections);
  const { openTab, editConnection, setView, setNewSession } = useApp.getState();
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger asChild>{children}</Menu.Trigger>
      <Menu.Portal>
        <Menu.Content align="start" sideOffset={2} className={clsx(menuContent, "min-w-[260px]")}>
          <Menu.Item className={clsx(menuItem, "font-semibold")} onSelect={() => setNewSession(true)}>
            <AppIcon id="session" size={13} className={menuIcon} /> New session…
          </Menu.Item>
          <Menu.Separator className={menuSep} />
          <Menu.Label className={menuLabel}>Local shells</Menu.Label>
          {shells.map((s) => (
            <Menu.Item key={s.id} className={menuItem} onSelect={() => openTab({ type: "local", shellId: s.id })}>
              <AppIcon id="local" size={13} className={menuIcon} /> {s.name}
              {s.isDefault && <span className="ml-auto pl-4 text-[11px] text-muted">default</span>}
            </Menu.Item>
          ))}
          {connections.length > 0 && (
            <>
              <Menu.Separator className={menuSep} />
              <Menu.Label className={menuLabel}>Saved sessions</Menu.Label>
              {connections.slice(0, 10).map((c) => (
                <Menu.Item key={c.id} className={menuItem} onSelect={() => openTab({ type: "ssh", profile: c })}>
                  <AppIcon id="servers" size={13} className={menuIcon} /> {c.name}
                  <span className="ml-auto truncate pl-4 font-mono text-[10.5px] text-muted">{c.host}</span>
                </Menu.Item>
              ))}
            </>
          )}
          <Menu.Separator className={menuSep} />
          <Menu.Item className={menuItem} onSelect={() => editConnection(newProfile())}>
            <Plus size={13} className={menuIcon} /> New SSH connection…
          </Menu.Item>
          <Menu.Item className={menuItem} onSelect={() => setView("linux")}>
            <AppIcon id="linux" size={13} className={menuIcon} /> Launch local Linux…
          </Menu.Item>
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}

export const VIEW_LABEL: Record<Exclude<View, "terminal">, { label: string; icon: string }> = {
  sessions: { label: "Sessions", icon: "sessions" },
  local: { label: "Local terminals", icon: "local" },
  remote: { label: "Remote desktops", icon: "remote" },
  servers: { label: "Servers", icon: "servers" },
  containers: { label: "Containers", icon: "containers" },
  cloud: { label: "Cloud providers", icon: "cloud" },
  linux: { label: "Linux environments", icon: "linux" },
  tunnels: { label: "Tunneling", icon: "tunnels" },
  tools: { label: "Network tools", icon: "tools" },
  macros: { label: "Macros", icon: "macros" },
};

const tabBase = "group relative -mb-px flex h-[27px] shrink-0 cursor-default items-center gap-1.5 border border-b-0 px-2 text-[12px]";
const tabOn = "border-border bg-bg text-fg";
const tabOff = "border-transparent text-fg-2 hover:bg-raised";

export function TabStrip() {
  const tabs = useApp((s) => s.tabs);
  const activeTab = useApp((s) => s.activeTab);
  const panes = useApp((s) => s.panes);
  const view = useApp((s) => s.view);
  const focusMode = useApp((s) => s.focusMode);
  const { setActiveTab, closeTab, goHome, setView, setFocusMode } = useApp.getState();
  const page = view !== "terminal" ? VIEW_LABEL[view] : null;
  const homeActive = view === "terminal" && !activeTab;

  return (
    <div role="tablist" className="scroll-thin flex h-[30px] shrink-0 items-end gap-0.5 overflow-x-auto overflow-y-hidden border-b border-border bg-chrome px-1">
      <button role="tab" aria-selected={homeActive} title="Home" onClick={goHome} className={clsx(tabBase, "px-2.5", homeActive ? tabOn : tabOff)}>
        <AppIcon id="home" size={14} />
      </button>
      {tabs.map((t, i) => {
        const ids = paneIds(t.layout);
        const p = panes[t.activePane] ?? panes[ids[0]];
        const isActive = view === "terminal" && t.id === activeTab;
        const activity = ids.some((id) => panes[id]?.activity);
        return (
          <div
            key={t.id}
            role="tab"
            aria-selected={isActive}
            title={p?.spec.type === "ssh" ? `${p.spec.profile.username}@${p.spec.profile.host}` : p?.title}
            onMouseDown={(e) => {
              if (e.button === 1) {
                e.preventDefault();
                closeTab(t.id);
              } else if (e.button === 0) setActiveTab(t.id);
            }}
            className={clsx(tabBase, "max-w-[230px] pr-1", isActive ? tabOn : tabOff)}
          >
            {isActive && <span className="absolute inset-x-0 -top-px h-[2px] bg-accent" />}
            <PaneIcon p={p} size={14} />
            <span className="truncate">
              <span className="text-muted">{i + 1}. </span>
              {p?.title ?? "Terminal"}
            </span>
            {ids.length > 1 && <span className="text-[10.5px] text-muted">[{ids.length}]</span>}
            {t.broadcast && <Radio size={11} className="shrink-0 text-bad" aria-label="MultiExec on" />}
            {activity && !isActive ? <LiveDot tone="busy" size={6} /> : <LiveDot tone={statusTone(p)} size={6} />}
            <button
              aria-label="Close tab"
              title="Close tab"
              className={clsx("ml-0.5 rounded-[2px] p-0.5 text-muted hover:bg-bad hover:text-white", !isActive && "opacity-0 group-hover:opacity-100")}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={() => closeTab(t.id)}
            >
              <X size={11} />
            </button>
          </div>
        );
      })}
      {page && (
        <div role="tab" aria-selected className={clsx(tabBase, "pr-1", tabOn)}>
          <span className="absolute inset-x-0 -top-px h-[2px] bg-accent" />
          <AppIcon id={page.icon} size={14} />
          <span className="truncate">{page.label}</span>
          <button aria-label="Close page" title="Close" className="ml-0.5 rounded-[2px] p-0.5 text-muted hover:bg-bad hover:text-white" onClick={() => setView("terminal")}>
            <X size={11} />
          </button>
        </div>
      )}
      <NewTabMenu>
        <button aria-label="New tab" title="New tab" className="mb-[3px] ml-0.5 flex h-[22px] w-[24px] shrink-0 items-center justify-center rounded-[2px] text-fg-2 hover:bg-hover hover:text-fg data-[state=open]:bg-hover">
          <Plus size={14} />
        </button>
      </NewTabMenu>
      {focusMode && (
        <button
          title="Exit focus mode"
          onClick={() => setFocusMode(false)}
          className="mb-[3px] ml-auto flex h-[22px] shrink-0 items-center gap-1 rounded-[2px] px-2 text-[11.5px] text-fg-2 hover:bg-hover hover:text-fg"
        >
          <Minimize2 size={12} /> Exit focus mode
        </button>
      )}
    </div>
  );
}

/** Terminal layouts for every tab (kept mounted so sessions survive tab switches), or Home. */
export function Workspace() {
  const tabs = useApp((s) => s.tabs);
  const activeTab = useApp((s) => s.activeTab);
  const panes = useApp((s) => s.panes);
  const { toggleBroadcast } = useApp.getState();
  const tab = tabs.find((t) => t.id === activeTab);
  const broadcastTargets = tab ? paneIds(tab.layout).map((id) => panes[id]) : [];
  const prodInBroadcast = broadcastTargets.some((p) => p?.spec.type === "ssh" && p.spec.profile.env === "production");

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-bg">
      {tab?.broadcast && (
        <div className={clsx("flex h-[24px] shrink-0 items-center gap-2 border-b px-2 text-[12px]", prodInBroadcast ? "border-bad/50 bg-bad/15 text-[#ffb4b0]" : "border-warn/40 bg-warn/10 text-[#f5d08a]")}>
          <Radio size={12} />
          <span className="font-semibold">MultiExec:</span>
          <span className="truncate">typing goes to {broadcastTargets.length} panes — {broadcastTargets.map((p) => p?.title).join(", ")}</span>
          {prodInBroadcast && <span className="shrink-0 font-semibold text-bad">(includes production)</span>}
          <button className="ml-auto shrink-0 underline-offset-2 hover:underline" onClick={() => toggleBroadcast(tab.id)}>Stop</button>
        </div>
      )}
      <div className="relative min-h-0 flex-1">
        {tabs.map((t) => (
          <div key={t.id} className={clsx("absolute inset-0", t.id === activeTab ? "visible" : "invisible")}>
            <Layout tab={t} node={t.layout} path={[]} multi={paneIds(t.layout).length > 1} />
          </div>
        ))}
        {!tab && <Home />}
      </div>
    </div>
  );
}

function SessionChip({ c }: { c: ConnectionProfile }) {
  return (
    <button
      onClick={() => useApp.getState().openTab({ type: "ssh", profile: c })}
      title={`${c.username}@${c.host}${c.port !== 22 ? `:${c.port}` : ""}`}
      className="flex h-[22px] min-w-0 items-center gap-1.5 rounded-[2px] px-1.5 text-left hover:bg-raised"
    >
      <AppIcon id="servers" size={13} />
      <span className="truncate text-fg-2">{c.name}</span>
      {c.name !== `${c.username}@${c.host}` && <span className="truncate text-muted">({c.username})</span>}
    </button>
  );
}

/** Home screen: start a terminal, recover the last sessions, find a session, recent sessions. */
function Home() {
  const shells = useApp((s) => s.shells);
  const connections = useApp((s) => s.connections);
  const lastSessions = useApp((s) => s.lastSessions);
  const { openTab, recoverSessions, toast } = useApp.getState();
  const [q, setQ] = useState("");
  const def = shells.find((s) => s.isDefault) ?? shells[0];
  const recent = useMemo(() => [...connections].sort((a, b) => (b.lastUsedAt ?? 0) - (a.lastUsedAt ?? 0)).slice(0, 12), [connections]);
  const query = q.trim().toLowerCase();
  const matches = query ? connections.filter((c) => [c.name, c.host, c.username].some((v) => v.toLowerCase().includes(query))).slice(0, 8) : [];

  const submit = () => {
    if (!query) return;
    if (matches.length >= 1) {
      openTab({ type: "ssh", profile: matches[0] });
      setQ("");
    } else if (quickConnect(q)) setQ("");
    else toast("error", "No saved session matches. Type user@host[:port] to connect to a new server.");
  };

  return (
    <div className="scroll-thin flex h-full flex-col items-center overflow-y-auto px-6">
      <div className="flex w-full max-w-[680px] flex-1 flex-col items-center justify-center py-10">
        <div className="mb-7 flex items-center gap-3">
          <img src="/logo.png" alt="" className="h-12 w-12" />
          <div>
            <div className="text-[26px] font-light leading-none tracking-tight text-fg">Qubit</div>
            <div className="mt-1 text-[12px] text-muted">Terminal · SSH · SFTP · Tunnels · Network tools</div>
          </div>
        </div>

        <div className="flex gap-2">
          <Button
            className="h-[30px] min-w-[190px]"
            icon={<Play size={13} className="fill-ok text-ok" />}
            onClick={() => openTab({ type: "local", shellId: def?.id })}
            title={def ? `${def.name} — ${def.program}` : undefined}
          >
            Start local terminal
          </Button>
          <Button
            className="h-[30px] min-w-[190px]"
            icon={<RotateCcw size={13} className="text-info" />}
            disabled={lastSessions.length === 0}
            title={lastSessions.length ? `Reopen ${lastSessions.length} session${lastSessions.length > 1 ? "s" : ""}` : "No previous sessions"}
            onClick={recoverSessions}
          >
            Recover previous sessions
          </Button>
        </div>

        <form
          className="relative mt-4 w-full max-w-[420px]"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <Search size={13} className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-muted" />
          <input
            value={q}
            spellCheck={false}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Find existing session or server name…"
            className="h-[28px] w-full rounded-[2px] border border-border-strong bg-[#1b1b1c] pl-7 pr-2 text-[12px] outline-none placeholder:text-faint focus:border-accent"
          />
          {query && (
            <div className="absolute inset-x-0 top-full z-10 mt-0.5 rounded-[2px] border border-border-strong bg-panel py-1 shadow-pop">
              {matches.map((c, i) => (
                <button key={c.id} type="button" onClick={() => openTab({ type: "ssh", profile: c })} className={clsx("flex h-[24px] w-full items-center gap-2 px-2 text-left", i === 0 ? "bg-select" : "hover:bg-raised")}>
                  <AppIcon id="servers" size={13} />
                  <span className="truncate">{c.name}</span>
                  <span className="ml-auto truncate font-mono text-[11px] text-muted">{c.username}@{c.host}</span>
                </button>
              ))}
              {matches.length === 0 && (
                <div className="px-2 py-1 text-[12px] text-muted">
                  No saved session matches.{" "}
                  {parseQuick(q) ? <>Press Enter to connect to <span className="font-mono text-fg-2">{q.trim()}</span>.</> : null}
                </div>
              )}
            </div>
          )}
        </form>

        <div className="mt-8 w-full">
          <div className="mb-1.5 border-b border-border pb-1 text-[12px] font-semibold text-fg-2">Recent sessions</div>
          {recent.length === 0 ? (
            <div className="py-2 text-[12px] text-muted">
              No sessions yet.{" "}
              <button className="text-info hover:underline" onClick={() => useApp.getState().setNewSession(true)}>Create a new session</button>{" "}
              or press <span className="kbd">Ctrl+Shift+N</span>.
            </div>
          ) : (
            <div className="grid grid-cols-3 gap-x-2">
              {recent.map((c) => <SessionChip key={c.id} c={c} />)}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
