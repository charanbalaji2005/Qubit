import clsx from "clsx";
import { ask } from "@tauri-apps/plugin-dialog";
import * as Menu from "@radix-ui/react-dropdown-menu";
import { ChevronDown, ChevronRight, Copy, Folder, MoreHorizontal, Pencil, Plus, Star, Trash2, Zap } from "lucide-react";
import { useMemo, useState } from "react";
import { api, errorMessage, newProfile, type ConnectionProfile, type EnvLabel } from "../lib/api";
import { useApp, type View } from "../store/app";
import { DistroBadge, distroFromOs, LiveDot, NavIcon } from "./icons";

/** Parse "user@host:port" for quick connect. */
export function parseQuick(input: string): { username: string; host: string; port: number } | null {
  const m = input.trim().match(/^(?:ssh\s+)?(?:([^@\s]+)@)?(\[[^\]]+\]|[^:\s]+)(?::(\d{1,5}))?$/);
  if (!m) return null;
  const port = m[3] ? Number(m[3]) : 22;
  if (port < 1 || port > 65535) return null;
  return { username: m[1] ?? "root", host: m[2].replace(/^\[|\]$/g, ""), port };
}

const NAV: { id: View; label: string; icon: string }[] = [
  { id: "terminal", label: "Home", icon: "home" },
  { id: "sessions", label: "Sessions", icon: "sessions" },
  { id: "local", label: "Local Terminals", icon: "local" },
  { id: "remote", label: "Remote Desktops", icon: "remote" },
  { id: "servers", label: "Servers & VPS", icon: "servers" },
  { id: "containers", label: "Containers", icon: "containers" },
  { id: "cloud", label: "Cloud Providers", icon: "cloud" },
  { id: "tools", label: "Tools", icon: "tools" },
  { id: "settings", label: "Settings", icon: "settings" },
];

const WORKSPACES: { env: EnvLabel; label: string; color: string }[] = [
  { env: "development", label: "Development", color: "#3b82f6" },
  { env: "production", label: "Production", color: "#ef4444" },
  { env: "staging", label: "Staging", color: "#f59e0b" },
  { env: "research", label: "Lab & Research", color: "#8b5cf6" },
  { env: "none", label: "General", color: "#71717a" },
];

export function ConnectionMenu({ c }: { c: ConnectionProfile }) {
  const { editConnection, refreshConnections, toast, openTab } = useApp.getState();
  const item = "flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-[12.5px] outline-none data-[highlighted]:bg-black/[0.05]";
  return (
    <Menu.Root>
      <Menu.Trigger asChild>
        <button aria-label="More" onClick={(e) => e.stopPropagation()} className="rounded p-0.5 text-faint opacity-0 hover:bg-black/[0.06] hover:text-ink group-hover:opacity-100 data-[state=open]:opacity-100">
          <MoreHorizontal size={14} />
        </button>
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content align="start" side="right" sideOffset={6} className="anim-pop z-50 min-w-[200px] rounded-xl border border-line bg-white p-1 shadow-pop" onClick={(e) => e.stopPropagation()}>
          <Menu.Item className={item} onSelect={() => openTab({ type: "ssh", profile: c })}><Zap size={14} /> Connect</Menu.Item>
          <Menu.Item className={item} onSelect={() => editConnection(c)}><Pencil size={14} /> Edit…</Menu.Item>
          <Menu.Item
            className={item}
            onSelect={async () => {
              try {
                await navigator.clipboard.writeText(await api.sshCommand(c.id));
                toast("success", "SSH command copied (no secrets included)");
              } catch (e) {
                toast("error", errorMessage(e));
              }
            }}
          >
            <Copy size={14} /> Copy ssh command
          </Menu.Item>
          <Menu.Item className={item} onSelect={async () => { await api.toggleFavorite(c.id); refreshConnections(); }}>
            <Star size={14} /> {c.favorite ? "Remove from favorites" : "Add to favorites"}
          </Menu.Item>
          <Menu.Item className={item} onSelect={() => editConnection({ ...c, id: "", name: `${c.name} copy`, hasSecret: false, favorite: false })}><Copy size={14} /> Duplicate…</Menu.Item>
          <Menu.Separator className="my-1 h-px bg-line" />
          <Menu.Item
            className={clsx(item, "text-bad")}
            onSelect={async () => {
              if (!(await ask(`Delete "${c.name}"? Its saved password is removed from the keychain too.`, { title: "Delete connection", kind: "warning", okLabel: "Delete" }))) return;
              try {
                await api.deleteConnection(c.id);
                refreshConnections();
              } catch (e) {
                toast("error", errorMessage(e));
              }
            }}
          >
            <Trash2 size={14} /> Delete
          </Menu.Item>
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}

export function ConnectionRow({ c, open }: { c: ConnectionProfile; open: boolean }) {
  const { openTab } = useApp.getState();
  const panes = useApp((s) => s.panes);
  const os = Object.values(panes).find((p) => p.spec.type === "ssh" && p.spec.profile.id === c.id && p.os)?.os;
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => openTab({ type: "ssh", profile: c })}
      onKeyDown={(e) => e.key === "Enter" && openTab({ type: "ssh", profile: c })}
      className="q-hover group flex h-8 cursor-default items-center gap-2 rounded-lg px-2 text-[12.5px] outline-none hover:bg-black/[0.04] focus-visible:bg-black/[0.05]"
    >
      <span className="relative">
        <DistroBadge id={distroFromOs(os) ?? "linux"} size={18} />
        {open && <span className="absolute -bottom-0.5 -right-0.5"><LiveDot tone="ok" size={7} /></span>}
      </span>
      <span className="min-w-0 flex-1 truncate font-medium">{c.name}</span>
      {c.favorite && <Star size={11} className="fill-amber-400 text-amber-400" />}
      <ConnectionMenu c={c} />
    </div>
  );
}

export function Sidebar() {
  const view = useApp((s) => s.view);
  const connections = useApp((s) => s.connections);
  const panes = useApp((s) => s.panes);
  const { setView, setNewSession, editConnection } = useApp.getState();
  const [openWs, setOpenWs] = useState<Record<string, boolean>>({ development: true });

  const openIds = useMemo(
    () => new Set(Object.values(panes).filter((p) => p.status === "open" && p.spec.type === "ssh").map((p) => (p.spec.type === "ssh" ? p.spec.profile.id : ""))),
    [panes],
  );
  const isActive = (id: View) => view === id || (id === "local" && view === "linux") || (id === "tools" && view === "tunnels");

  return (
    <aside className="flex w-full min-h-0 flex-col overflow-hidden">
      <button
        onClick={() => setNewSession(true)}
        className="q-hover glass mb-4 flex h-12 shrink-0 items-center gap-3 rounded-2xl px-4 text-[14px] font-semibold transition-transform hover:-translate-y-0.5"
      >
        <NavIcon id="quick" size={26} />
        Quick Connect
        <span className="kbd ml-auto">Ctrl ⇧ N</span>
      </button>
      <nav className="space-y-0.5">
        {NAV.map((n) => (
          <button
            key={n.id}
            onClick={() => setView(n.id)}
            className={clsx(
              "q-hover flex h-10 w-full items-center gap-3 rounded-xl px-2.5 text-[13.5px] font-medium transition-colors",
              isActive(n.id) ? "bg-black/[0.07] text-ink shadow-[inset_0_0_0_1px_rgba(0,0,0,0.04)]" : "text-ink-2 hover:bg-black/[0.04]",
            )}
          >
            <NavIcon id={n.icon} size={26} />
            {n.label}
            {n.id === "terminal" && Object.keys(panes).length > 0 && (
              <span className="ml-auto rounded-full bg-ink px-1.5 text-[10.5px] font-semibold text-white">{Object.keys(panes).length}</span>
            )}
          </button>
        ))}
      </nav>
      <div className="mx-1 my-4 h-px shrink-0 bg-line" />
      <div className="flex items-center justify-between px-2 pb-1.5">
        <span className="text-[14px] font-semibold">Workspaces</span>
        <button aria-label="New connection" title="New connection" onClick={() => editConnection(newProfile())} className="rounded-md p-1 text-ink-2 hover:bg-black/[0.06]">
          <Plus size={16} />
        </button>
      </div>
      <div className="scroll-thin min-h-0 flex-1 overflow-y-auto pb-2">
        {WORKSPACES.map((w) => {
          const list = connections.filter((c) => c.env === w.env);
          if (w.env === "none" && list.length === 0) return null;
          const live = list.some((c) => openIds.has(c.id));
          const isOpen = openWs[w.env] ?? false;
          return (
            <div key={w.env}>
              <button
                onClick={() => setOpenWs((s) => ({ ...s, [w.env]: !isOpen }))}
                className="group flex h-9 w-full items-center gap-2.5 rounded-xl px-2.5 text-[13.5px] text-ink-2 hover:bg-black/[0.04]"
              >
                <span className="text-faint">{isOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}</span>
                <Folder size={17} style={{ color: w.color }} fill={`${w.color}22`} />
                {live && <LiveDot tone="ok" size={7} />}
                <span className="font-medium text-ink">{w.label}</span>
                <span className="ml-auto text-[11px] text-faint">{list.length || ""}</span>
              </button>
              {isOpen && (
                <div className="q-fade-up ml-5 border-l border-line pl-2">
                  {list.map((c) => <ConnectionRow key={c.id} c={c} open={openIds.has(c.id)} />)}
                  {list.length === 0 && (
                    <button
                      onClick={() => editConnection(newProfile({ env: w.env }))}
                      className="w-full rounded-lg px-2 py-1.5 text-left text-[12px] text-mute hover:bg-black/[0.03]"
                    >
                      + Add a {w.label.toLowerCase()} server
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </aside>
  );
}
