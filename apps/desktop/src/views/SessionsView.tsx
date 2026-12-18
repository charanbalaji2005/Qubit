// Sessions overview: every open and saved session in one tree, grouped by type and folder.
import { Box, ChevronDown, ChevronRight, FolderOpen, Layers, Plus, SquareTerminal } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { AppIcon, LiveDot, PALETTE, ViewHeader } from "../components/icons";
import { launchRemote, loadRemoteBookmarks, type RemoteBookmark } from "../components/SessionDialogs";
import { ConnectionRow } from "../components/Sidebar";
import { Badge, Button, Section } from "../components/ui";
import { PaneIcon } from "../components/Workspace";
import { paneIds } from "../lib/layout";
import { useApp } from "../store/app";

function Group({ title, icon, count, children, defaultOpen = true }: { title: string; icon: ReactNode; count: number; children: ReactNode; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div role="group">
      <button onClick={() => setOpen(!open)} aria-expanded={open} className="flex h-[24px] w-full items-center gap-1.5 px-1 text-left hover:bg-raised">
        <span className="flex w-3 justify-center text-muted">{open ? <ChevronDown size={11} /> : <ChevronRight size={11} />}</span>
        {icon}
        <span className="font-semibold">{title}</span>
        <span className="ml-auto text-[11px] text-muted">{count}</span>
      </button>
      {open && <div className="pb-1">{children}</div>}
    </div>
  );
}

const row = "flex h-[22px] w-full items-center gap-1.5 pl-[34px] pr-2 text-left hover:bg-raised";
const note = "py-1 pl-[34px] text-[12px] text-muted";

export function SessionsView() {
  const connections = useApp((s) => s.connections);
  const panes = useApp((s) => s.panes);
  const tabs = useApp((s) => s.tabs);
  const shells = useApp((s) => s.shells);
  const { setNewSession, setActiveTab, openTab, setView } = useApp.getState();
  const [remote, setRemote] = useState<RemoteBookmark[]>([]);
  const [sel, setSel] = useState<string | null>(null);
  useEffect(() => {
    const load = () => loadRemoteBookmarks().then(setRemote);
    load();
    window.addEventListener("qubit:remote-changed", load);
    return () => window.removeEventListener("qubit:remote-changed", load);
  }, []);

  const openIds = useMemo(() => new Set(Object.values(panes).filter((p) => p.status === "open" && p.spec.type === "ssh").map((p) => (p.spec.type === "ssh" ? p.spec.profile.id : ""))), [panes]);
  const folders = new Map<string, typeof connections>();
  for (const c of connections) folders.set(c.folder || "Ungrouped", [...(folders.get(c.folder || "Ungrouped") ?? []), c]);
  const live = Object.values(panes);

  return (
    <div className="scroll-thin h-full overflow-y-auto">
      <div className="mx-auto max-w-[980px] p-5">
        <ViewHeader icon="sessions" title="Sessions" subtitle="Everything you can open, in one tree. Double-click a saved session to connect." actions={<Button variant="primary" icon={<Plus size={13} />} onClick={() => setNewSession(true)}>New session…</Button>} />
        <Section title="All sessions">
          <div role="tree" className="rounded-[2px] border border-border bg-bg py-1">
            <Group title="Open now" icon={<AppIcon id="terminal" size={14} />} count={live.length}>
              {live.length === 0 && <div className={note}>No sessions are open.</div>}
              {live.map((p) => {
                const tab = tabs.find((t) => paneIds(t.layout).includes(p.id));
                return (
                  <button key={p.id} onClick={() => tab && setActiveTab(tab.id)} className={row}>
                    <PaneIcon p={p} size={13} />
                    <span>{p.title}</span>
                    <LiveDot tone={p.status === "open" ? "ok" : p.status === "connecting" ? "busy" : p.status === "error" ? "bad" : "idle"} size={6} />
                    <span className="ml-auto text-[11px] text-muted">{p.os ?? p.spec.type}</span>
                  </button>
                );
              })}
            </Group>
            <Group title="SSH sessions" icon={<AppIcon id="servers" size={14} />} count={connections.length}>
              {connections.length === 0 && <div className={note}>No saved servers. Use New session → SSH.</div>}
              {[...folders.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([folder, list]) => (
                <div key={folder}>
                  <div className="flex h-[22px] items-center gap-1.5 pl-[20px] text-fg-2">
                    <FolderOpen size={13} color={PALETTE.yellow} />
                    {folder}
                    <span className="text-[11px] text-muted">({list.length})</span>
                  </div>
                  {list.map((c) => <ConnectionRow key={c.id} c={c} open={openIds.has(c.id)} depth={2} selected={sel === c.id} onSelect={() => setSel(c.id)} />)}
                </div>
              ))}
            </Group>
            <Group title="Local shells" icon={<AppIcon id="local" size={14} />} count={shells.length} defaultOpen={false}>
              {shells.map((s) => (
                <button key={s.id} onClick={() => openTab({ type: "local", shellId: s.id })} className={row}>
                  <SquareTerminal size={13} color={PALETTE.slate} />
                  <span>{s.name}</span>
                  <span className="ml-auto font-mono text-[11px] text-muted">{s.program}</span>
                </button>
              ))}
            </Group>
            <Group title="Linux environments" icon={<Layers size={14} color={PALETTE.orange} />} count={live.filter((p) => p.spec.type === "linux").length} defaultOpen={false}>
              <button onClick={() => setView("linux")} className={row}>
                <Layers size={13} color={PALETTE.orange} /> Manage distributions…
              </button>
            </Group>
            <Group title="Remote desktops" icon={<AppIcon id="remote" size={14} />} count={remote.length} defaultOpen={remote.length > 0}>
              {remote.length === 0 && <div className={note}>RDP and VNC hosts you open appear here.</div>}
              {remote.map((r) => (
                <button key={`${r.protocol}${r.host}${r.port}`} onClick={() => launchRemote(r)} className={row}>
                  <AppIcon id="remote" size={13} />
                  <span>{r.host}</span>
                  <Badge tone={r.protocol === "rdp" ? "info" : "neutral"}>{r.protocol.toUpperCase()}</Badge>
                  <span className="ml-auto font-mono text-[11px] text-muted">:{r.port}</span>
                </button>
              ))}
            </Group>
            <Group title="Containers" icon={<Box size={14} color={PALETTE.cyan} />} count={live.filter((p) => p.spec.type === "container").length} defaultOpen={false}>
              <button onClick={() => setView("containers")} className={row}>
                <Box size={13} color={PALETTE.cyan} /> Open the container manager…
              </button>
            </Group>
          </div>
        </Section>
        <p className="mt-2 text-[11.5px] text-muted">Tab icons follow the operating system each server reports once connected.</p>
      </div>
    </div>
  );
}
