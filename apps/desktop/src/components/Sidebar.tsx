// Left side panel: a vertical tab rail (Sessions, SFTP, Tools, Macros, Monitor)
// and the panel for the selected tab. The Sessions tab is a "User sessions"
// tree with a quick-connect box, like classic SSH suites.
import clsx from "clsx";
import { ask } from "@tauri-apps/plugin-dialog";
import * as Menu from "@radix-ui/react-dropdown-menu";
import {
  ChevronDown, ChevronRight, Copy, Download, Folder, FolderOpen, FolderTree, Gauge, PanelLeftClose, Pencil, Plus, ScrollText, Search, Star, Trash2,
  Wrench, X, Zap,
} from "lucide-react";
import { useMemo, useRef, useState, type ReactNode } from "react";
import { api, errorMessage, newProfile, type ConnectionProfile } from "../lib/api";
import { useActivePane, useApp, type SideTab, type View } from "../store/app";
import { FilesPanel } from "./FilesPanel";
import { AppIcon, DistroBadge, distroFromOs, LiveDot, PALETTE } from "./icons";
import { MonitorPanel } from "./Monitor";
import { MacrosList } from "./Snippets";
import { IconButton, menuContent, menuIcon, menuItem, menuSep } from "./ui";

/** Parse "user@host:port" for quick connect. */
export function parseQuick(input: string): { username: string; host: string; port: number } | null {
  const m = input.trim().match(/^(?:ssh\s+)?(?:([^@\s]+)@)?(\[[^\]]+\]|[^:\s]+)(?::(\d{1,5}))?$/);
  if (!m) return null;
  const port = m[3] ? Number(m[3]) : 22;
  if (port < 1 || port > 65535) return null;
  return { username: m[1] ?? "root", host: m[2].replace(/^\[|\]$/g, ""), port };
}

/** Open a quick (unsaved) SSH session from "user@host[:port]". Returns false if the input is invalid. */
export function quickConnect(input: string): boolean {
  const p = parseQuick(input);
  if (!p) return false;
  useApp.getState().openTab({ type: "ssh", profile: newProfile({ name: `${p.username}@${p.host}`, ...p, auth: "password" }) });
  return true;
}

function useOpenSshIds() {
  const panes = useApp((s) => s.panes);
  return useMemo(
    () => new Set(Object.values(panes).filter((p) => p.status === "open" && p.spec.type === "ssh").map((p) => (p.spec.type === "ssh" ? p.spec.profile.id : ""))),
    [panes],
  );
}

/** Connection actions, shared by the tree's context menu and the Servers page. */
export function connectionActions(c: ConnectionProfile) {
  const { editConnection, refreshConnections, toast, openTab } = useApp.getState();
  return {
    connect: () => openTab({ type: "ssh", profile: c }),
    edit: () => editConnection(c),
    duplicate: () => editConnection({ ...c, id: "", name: `${c.name} copy`, hasSecret: false, favorite: false }),
    async copyCommand() {
      try {
        await navigator.clipboard.writeText(await api.sshCommand(c.id));
        toast("success", "SSH command copied (no secrets included)");
      } catch (e) {
        toast("error", errorMessage(e));
      }
    },
    async toggleFavorite() {
      await api.toggleFavorite(c.id).catch((e) => toast("error", errorMessage(e)));
      refreshConnections();
    },
    async remove() {
      if (!(await ask(`Delete "${c.name}"? Its saved password is removed from the keychain too.`, { title: "Delete session", kind: "warning", okLabel: "Delete" }))) return;
      try {
        await api.deleteConnection(c.id);
        refreshConnections();
      } catch (e) {
        toast("error", errorMessage(e));
      }
    },
  };
}

function ConnectionMenuItems({ c }: { c: ConnectionProfile }) {
  const a = connectionActions(c);
  return (
    <>
      <Menu.Item className={clsx(menuItem, "font-semibold")} onSelect={a.connect}><Zap size={13} className={menuIcon} /> Connect</Menu.Item>
      <Menu.Item className={menuItem} onSelect={a.edit}><Pencil size={13} className={menuIcon} /> Edit session…</Menu.Item>
      <Menu.Item className={menuItem} onSelect={a.duplicate}><Copy size={13} className={menuIcon} /> Duplicate…</Menu.Item>
      <Menu.Item className={menuItem} onSelect={a.copyCommand}>Copy ssh command</Menu.Item>
      <Menu.Item className={menuItem} onSelect={a.toggleFavorite}><Star size={13} className={menuIcon} /> {c.favorite ? "Remove from favorites" : "Add to favorites"}</Menu.Item>
      <Menu.Separator className={menuSep} />
      <Menu.Item className={clsx(menuItem, "text-bad")} onSelect={a.remove}><Trash2 size={13} className={menuIcon} /> Delete session</Menu.Item>
    </>
  );
}

/** One saved session in a tree: click selects, double-click or Enter connects, right-click for actions. */
export function ConnectionRow({ c, open, depth = 1, selected, onSelect }: { c: ConnectionProfile; open: boolean; depth?: number; selected?: boolean; onSelect?: () => void }) {
  const [menu, setMenu] = useState(false);
  const os = useApp((s) => Object.values(s.panes).find((p) => p.spec.type === "ssh" && p.spec.profile.id === c.id && p.os)?.os);
  const distro = distroFromOs(os);
  const connect = () => useApp.getState().openTab({ type: "ssh", profile: c });
  return (
    <Menu.Root open={menu} onOpenChange={setMenu} modal={false}>
      <Menu.Trigger asChild>
        <div
          role="treeitem"
          aria-selected={selected}
          tabIndex={0}
          title={`${c.username}@${c.host}${c.port !== 22 ? `:${c.port}` : ""}\nDouble-click to connect`}
          onPointerDown={(e) => {
            if (e.button === 0) {
              e.preventDefault();
              (e.currentTarget as HTMLElement).focus();
              onSelect?.();
            }
          }}
          onDoubleClick={connect}
          onContextMenu={(e) => {
            e.preventDefault();
            onSelect?.();
            setMenu(true);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              connect();
            } else if (e.key === "ArrowDown" || e.key === " ") e.preventDefault();
          }}
          style={{ paddingLeft: 6 + depth * 14 }}
          className={clsx("flex h-[22px] items-center gap-1.5 pr-2 outline-none", selected ? "bg-select" : "hover:bg-raised", "focus-visible:outline-1 focus-visible:outline-accent")}
        >
          <span className="relative flex">
            {distro && distro !== "linux" ? <DistroBadge id={distro} size={14} /> : <AppIcon id="servers" size={14} />}
            {open && <span className="absolute -bottom-0.5 -right-0.5 rounded-full ring-1 ring-panel"><LiveDot tone="ok" size={6} /></span>}
          </span>
          <span className="min-w-0 truncate">{c.name}</span>
          {c.name !== `${c.username}@${c.host}` && <span className="min-w-0 shrink truncate text-muted">({c.username})</span>}
          <span className="flex-1" />
          {c.env === "production" && <span className="shrink-0 text-[10px] font-semibold text-bad" title="Production">PROD</span>}
          {c.favorite && <Star size={11} className="shrink-0 fill-[#f2c443] text-[#f2c443]" />}
        </div>
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content align="start" sideOffset={2} className={menuContent} onCloseAutoFocus={(e) => e.preventDefault()}>
          <ConnectionMenuItems c={c} />
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}

function TreeFolder({ label, icon, depth, open, onToggle, count, children }: { label: string; icon: ReactNode; depth: number; open: boolean; onToggle: () => void; count?: number; children: ReactNode }) {
  return (
    <div role="group">
      <div
        role="treeitem"
        aria-expanded={open}
        tabIndex={0}
        onClick={onToggle}
        onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), onToggle())}
        style={{ paddingLeft: 2 + depth * 14 }}
        className="flex h-[22px] items-center gap-1 pr-2 outline-none hover:bg-raised focus-visible:outline-1 focus-visible:outline-accent"
      >
        <span className="flex w-3 justify-center text-muted">{open ? <ChevronDown size={11} /> : <ChevronRight size={11} />}</span>
        {icon}
        <span className="ml-0.5 min-w-0 flex-1 truncate">{label}</span>
        {count != null && <span className="text-[11px] text-faint">{count}</span>}
      </div>
      {open && children}
    </div>
  );
}

function SessionsTab() {
  const connections = useApp((s) => s.connections);
  const openIds = useOpenSshIds();
  const { toast } = useApp.getState();
  const [q, setQ] = useState("");
  const [sel, setSel] = useState<string | null>(null);
  const [closed, setClosed] = useState<Record<string, boolean>>({});
  const inputRef = useRef<HTMLInputElement>(null);

  const query = q.trim().toLowerCase();
  const filtered = query
    ? connections.filter((c) => [c.name, c.host, c.username, c.folder ?? "", ...c.tags].some((v) => v.toLowerCase().includes(query)))
    : connections;
  const favorites = filtered.filter((c) => c.favorite);
  const folders = new Map<string, ConnectionProfile[]>();
  const loose: ConnectionProfile[] = [];
  for (const c of filtered) {
    if (c.folder) folders.set(c.folder, [...(folders.get(c.folder) ?? []), c]);
    else loose.push(c);
  }
  const isOpen = (k: string) => query.length > 0 || !closed[k];
  const toggle = (k: string) => setClosed((s) => ({ ...s, [k]: !s[k] }));

  const submit = () => {
    if (!query) return;
    if (filtered.length === 1) {
      useApp.getState().openTab({ type: "ssh", profile: filtered[0] });
      setQ("");
    } else if (quickConnect(q)) setQ("");
    else toast("error", "Type a saved session name, or user@host[:port] to connect");
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="border-b border-border p-1.5">
        <form
          className="relative"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <Search size={12} className="pointer-events-none absolute left-1.5 top-1/2 -translate-y-1/2 text-muted" />
          <input
            ref={inputRef}
            id="quick-connect"
            value={q}
            spellCheck={false}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => e.key === "Escape" && setQ("")}
            placeholder="Quick connect…"
            title="Filter sessions, or type user@host[:port] and press Enter"
            className="h-[22px] w-full rounded-[2px] border border-border-strong bg-[#1b1b1c] pl-6 pr-5 text-[12px] outline-none placeholder:text-faint focus:border-accent"
          />
          {q && (
            <button type="button" aria-label="Clear" className="absolute right-1 top-1/2 -translate-y-1/2 text-muted hover:text-fg" onClick={() => setQ("")}>
              <X size={12} />
            </button>
          )}
        </form>
      </div>
      <div role="tree" className="scroll-thin min-h-0 flex-1 overflow-y-auto py-1">
        <TreeFolder label="User sessions" icon={<Star size={13} className="fill-[#f2c443] text-[#f2c443]" />} depth={0} open={isOpen("__root")} onToggle={() => toggle("__root")}>
          {favorites.length > 0 && !query && (
            <TreeFolder label="Favorites" icon={<Star size={13} color={PALETTE.yellow} />} depth={1} open={isOpen("__fav")} onToggle={() => toggle("__fav")} count={favorites.length}>
              {favorites.map((c) => <ConnectionRow key={c.id} c={c} open={openIds.has(c.id)} depth={2} selected={sel === `f${c.id}`} onSelect={() => setSel(`f${c.id}`)} />)}
            </TreeFolder>
          )}
          {[...folders.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([folder, list]) => (
            <TreeFolder
              key={folder}
              label={folder}
              icon={isOpen(folder) ? <FolderOpen size={13} color={PALETTE.yellow} /> : <Folder size={13} color={PALETTE.yellow} />}
              depth={1}
              open={isOpen(folder)}
              onToggle={() => toggle(folder)}
              count={list.length}
            >
              {list.map((c) => <ConnectionRow key={c.id} c={c} open={openIds.has(c.id)} depth={2} selected={sel === c.id} onSelect={() => setSel(c.id)} />)}
            </TreeFolder>
          ))}
          {loose.map((c) => <ConnectionRow key={c.id} c={c} open={openIds.has(c.id)} depth={1} selected={sel === c.id} onSelect={() => setSel(c.id)} />)}
          {connections.length === 0 && (
            <div className="px-3 py-2 text-[12px] leading-relaxed text-muted">
              No saved sessions.{" "}
              <button className="text-info hover:underline" onClick={() => useApp.getState().setNewSession(true)}>Create a session</button>{" "}
              or type <span className="font-mono">user@host</span> above.
            </div>
          )}
          {connections.length > 0 && filtered.length === 0 && (
            <div className="px-3 py-2 text-[12px] text-muted">
              No session matches. {parseQuick(q) ? <>Press Enter to connect to <span className="font-mono text-fg-2">{q.trim()}</span>.</> : null}
            </div>
          )}
        </TreeFolder>
      </div>
    </div>
  );
}

const TOOL_GROUPS: { title: string; items: { label: string; icon: string; view?: View; run?: () => void }[] }[] = [
  {
    title: "Network",
    items: [
      { label: "Connection doctor", icon: "network", view: "tools" },
      { label: "TCP ping, DNS, ports", icon: "network", view: "tools" },
      { label: "Subnet calculator", icon: "network", view: "tools" },
      { label: "SSH tunnels", icon: "tunnels", view: "tunnels" },
    ],
  },
  {
    title: "Servers",
    items: [
      { label: "Servers & VPS", icon: "servers", view: "servers" },
      { label: "Sessions overview", icon: "sessions", view: "sessions" },
      { label: "Cloud providers", icon: "cloud", view: "cloud" },
    ],
  },
  {
    title: "Remote desktop",
    items: [
      { label: "RDP (Windows)…", icon: "remote", run: () => useApp.getState().setRemoteDialog({ protocol: "rdp" }) },
      { label: "VNC (Linux / macOS)…", icon: "remote", run: () => useApp.getState().setRemoteDialog({ protocol: "vnc" }) },
      { label: "Saved remote desktops", icon: "remote", view: "remote" },
    ],
  },
  {
    title: "This computer",
    items: [
      { label: "Local terminals", icon: "local", view: "local" },
      { label: "Linux environments", icon: "linux", view: "linux" },
      { label: "Containers", icon: "containers", view: "containers" },
    ],
  },
];

function ToolsTab() {
  const view = useApp((s) => s.view);
  const [closed, setClosed] = useState<Record<string, boolean>>({});
  return (
    <div role="tree" className="scroll-thin min-h-0 flex-1 overflow-y-auto py-1">
      {TOOL_GROUPS.map((g) => (
        <TreeFolder
          key={g.title}
          label={g.title}
          icon={<Folder size={13} color={PALETTE.yellow} />}
          depth={0}
          open={!closed[g.title]}
          onToggle={() => setClosed((s) => ({ ...s, [g.title]: !s[g.title] }))}
        >
          {g.items.map((it) => (
            <div
              key={it.label}
              role="treeitem"
              tabIndex={0}
              onClick={() => (it.run ? it.run() : it.view && useApp.getState().setView(it.view))}
              onKeyDown={(e) => e.key === "Enter" && (it.run ? it.run() : it.view && useApp.getState().setView(it.view))}
              className={clsx("flex h-[22px] items-center gap-1.5 pl-[22px] pr-2 outline-none hover:bg-raised", it.view && view === it.view && "bg-select")}
            >
              <AppIcon id={it.icon} size={13} />
              <span className="truncate">{it.label}</span>
            </div>
          ))}
        </TreeFolder>
      ))}
    </div>
  );
}

const RAIL: { id: SideTab; label: string; icon: ReactNode }[] = [
  { id: "sessions", label: "Sessions", icon: <Star size={16} color={PALETTE.yellow} strokeWidth={1.8} /> },
  { id: "sftp", label: "SFTP", icon: <FolderTree size={16} color={PALETTE.orange} strokeWidth={1.8} /> },
  { id: "tools", label: "Tools", icon: <Wrench size={16} color={PALETTE.blue} strokeWidth={1.8} /> },
  { id: "macros", label: "Macros", icon: <ScrollText size={16} color={PALETTE.pink} strokeWidth={1.8} /> },
  { id: "monitor", label: "Monitor", icon: <Gauge size={16} color={PALETTE.green} strokeWidth={1.8} /> },
];

export function SideRail() {
  const tab = useApp((s) => s.sideTab);
  const shown = useApp((s) => s.settings.sidebar);
  const { setSideTab, setSettings } = useApp.getState();
  return (
    <div role="tablist" aria-orientation="vertical" className="flex w-[30px] shrink-0 flex-col items-stretch border-r border-border bg-chrome pt-1">
      {RAIL.map((r) => {
        const active = shown && tab === r.id;
        return (
          <button
            key={r.id}
            role="tab"
            aria-selected={active}
            title={r.label}
            onClick={() => (active ? setSettings({ sidebar: false }) : setSideTab(r.id))}
            className={clsx("relative flex h-[32px] items-center justify-center outline-none", active ? "bg-panel" : "opacity-75 hover:bg-hover hover:opacity-100")}
          >
            {active && <span className="absolute inset-y-0 left-0 w-[2px] bg-accent" />}
            {r.icon}
          </button>
        );
      })}
    </div>
  );
}

export function SidePanel() {
  const tab = useApp((s) => s.sideTab);
  const pane = useActivePane();
  const { setSettings, setNewSession, editConnection, setView } = useApp.getState();
  const sftpHost = pane?.spec.type === "ssh" && pane.status === "open" ? pane.title : null;
  const title = { sessions: "User sessions", sftp: sftpHost ? `SFTP — ${sftpHost}` : "SFTP browser", tools: "Tools", macros: "Macros", monitor: "Resource monitor" }[tab];
  return (
    <aside className="flex min-h-0 w-full flex-col bg-panel">
      <div className="flex h-[26px] shrink-0 items-center gap-0.5 border-b border-border pl-2 pr-1">
        <span className="min-w-0 flex-1 truncate text-[11.5px] font-semibold text-fg-2">{title}</span>
        {tab === "sessions" && (
          <>
            <IconButton label="New session" onClick={() => setNewSession(true)}><Plus size={14} /></IconButton>
            <IconButton label="New SSH connection" onClick={() => editConnection(newProfile())}><AppIcon id="servers" size={13} /></IconButton>
            <IconButton label="Import from ~/.ssh/config" onClick={() => setView("servers")}><Download size={13} /></IconButton>
          </>
        )}
        {tab === "macros" && <IconButton label="Manage macros" onClick={() => setView("macros")}><Plus size={14} /></IconButton>}
        <IconButton label="Hide side panel" onClick={() => setSettings({ sidebar: false })}><PanelLeftClose size={13} /></IconButton>
      </div>
      {tab === "sessions" && <SessionsTab />}
      {tab === "sftp" && (
        <div className="flex min-h-0 flex-1 flex-col">
          <FilesPanel />
        </div>
      )}
      {tab === "tools" && <ToolsTab />}
      {tab === "macros" && (
        <div className="scroll-thin min-h-0 flex-1 overflow-y-auto">
          <MacrosList />
        </div>
      )}
      {tab === "monitor" && (
        <div className="scroll-thin min-h-0 flex-1 overflow-y-auto">
          <MonitorPanel />
        </div>
      )}
    </aside>
  );
}
