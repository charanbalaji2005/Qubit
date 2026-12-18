// MobaXterm-style "User sessions" tree: every saved and open session, grouped
// by type and folder, each with a colored icon.
import clsx from "clsx";
import { Box, ChevronDown, ChevronRight, Folder, Layers, MonitorSmartphone, Plus, Server, Terminal } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { paneDistro } from "../components/Chrome";
import { DistroBadge, IconTile, LiveDot, ViewHeader } from "../components/icons";
import { launchRemote, loadRemoteBookmarks, type RemoteBookmark } from "../components/SessionDialogs";
import { ConnectionRow } from "../components/Sidebar";
import { Button } from "../components/ui";
import { PaneIcon } from "../components/Workspace";
import { useApp } from "../store/app";

function Group({ title, icon, count, children, defaultOpen = true }: { title: string; icon: React.ReactNode; count: number; children: React.ReactNode; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="mb-1">
      <button onClick={() => setOpen(!open)} className="q-hover flex h-10 w-full items-center gap-2.5 rounded-xl px-2 text-[13.5px] hover:bg-black/[0.04]">
        <span className="text-faint">{open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</span>
        {icon}
        <span className="font-semibold">{title}</span>
        <span className="ml-auto rounded-full bg-black/[0.05] px-2 text-[11px] text-mute">{count}</span>
      </button>
      {open && <div className="q-fade-up ml-7 border-l border-line pl-2">{children}</div>}
    </div>
  );
}

export function SessionsView() {
  const connections = useApp((s) => s.connections);
  const panes = useApp((s) => s.panes);
  const tabs = useApp((s) => s.tabs);
  const shells = useApp((s) => s.shells);
  const { setNewSession, setActiveTab, openTab } = useApp.getState();
  const [remote, setRemote] = useState<RemoteBookmark[]>([]);
  useEffect(() => {
    const load = () => loadRemoteBookmarks().then(setRemote);
    load();
    window.addEventListener("qubit:remote-changed", load);
    return () => window.removeEventListener("qubit:remote-changed", load);
  }, []);

  const openIds = useMemo(() => new Set(Object.values(panes).filter((p) => p.status === "open" && p.spec.type === "ssh").map((p) => (p.spec.type === "ssh" ? p.spec.profile.id : ""))), [panes]);
  const folders = new Map<string, typeof connections>();
  for (const c of connections) folders.set(c.folder || "Servers", [...(folders.get(c.folder || "Servers") ?? []), c]);
  const live = Object.values(panes);

  return (
    <div className="scroll-thin h-full overflow-y-auto">
      <div className="mx-auto max-w-[980px] p-7">
        <ViewHeader icon="sessions" title="Sessions" subtitle="Everything you can open, in one tree — like MobaXterm's user sessions." actions={<Button variant="primary" icon={<Plus size={15} />} onClick={() => setNewSession(true)}>New session</Button>} />
        <div className="glass rounded-3xl p-3">
          <Group title="Open now" icon={<IconTile icon={Terminal} tone="green" size={24} animate="pulse" />} count={live.length}>
            {live.length === 0 && <div className="px-2 py-2 text-[12.5px] text-mute">No sessions are open.</div>}
            {live.map((p) => {
              const tab = tabs.find((t) => JSON.stringify(t.layout).includes(p.id));
              return (
                <button key={p.id} onClick={() => tab && setActiveTab(tab.id)} className="q-hover flex h-9 w-full items-center gap-2.5 rounded-lg px-2 text-[13px] hover:bg-black/[0.04]">
                  <PaneIcon p={p} size={20} />
                  <span className="font-medium">{p.title}</span>
                  <LiveDot tone={p.status === "open" ? "ok" : p.status === "connecting" ? "busy" : "idle"} size={7} />
                  <span className="ml-auto text-[11.5px] text-faint">{p.os ?? p.spec.type}</span>
                </button>
              );
            })}
          </Group>
          {[...folders.entries()].map(([folder, list]) => (
            <Group key={folder} title={folder} icon={<Folder size={20} className="text-amber-500" fill="#f59e0b33" />} count={list.length}>
              {list.map((c) => <ConnectionRow key={c.id} c={c} open={openIds.has(c.id)} />)}
            </Group>
          ))}
          {connections.length === 0 && (
            <Group title="SSH servers" icon={<IconTile icon={Server} tone="emerald" size={24} />} count={0}>
              <div className="px-2 py-2 text-[12.5px] text-mute">No saved servers. Use New session → SSH.</div>
            </Group>
          )}
          <Group title="Local shells" icon={<IconTile icon={Terminal} tone="ink" size={24} />} count={shells.length} defaultOpen={false}>
            {shells.map((s) => (
              <button key={s.id} onClick={() => openTab({ type: "local", shellId: s.id })} className="q-hover flex h-9 w-full items-center gap-2.5 rounded-lg px-2 text-[13px] hover:bg-black/[0.04]">
                <IconTile icon={Terminal} tone="ink" size={20} />
                <span className="font-medium">{s.name}</span>
                <span className="ml-auto font-mono text-[11px] text-faint">{s.program}</span>
              </button>
            ))}
          </Group>
          <Group title="Linux environments" icon={<IconTile icon={Layers} tone="orange" size={24} />} count={live.filter((p) => p.spec.type === "linux").length} defaultOpen={false}>
            <button onClick={() => useApp.getState().setView("linux")} className="flex h-9 w-full items-center gap-2.5 rounded-lg px-2 text-[13px] text-mute hover:bg-black/[0.04]">
              <DistroBadge id="ubuntu" size={20} /> Manage distributions…
            </button>
          </Group>
          <Group title="Remote desktops" icon={<IconTile icon={MonitorSmartphone} tone="sky" size={24} />} count={remote.length} defaultOpen={remote.length > 0}>
            {remote.length === 0 && <div className="px-2 py-2 text-[12.5px] text-mute">RDP and VNC hosts you open appear here.</div>}
            {remote.map((r) => (
              <button key={`${r.protocol}${r.host}${r.port}`} onClick={() => launchRemote(r)} className="q-hover flex h-9 w-full items-center gap-2.5 rounded-lg px-2 text-[13px] hover:bg-black/[0.04]">
                <IconTile icon={MonitorSmartphone} tone={r.protocol === "rdp" ? "blue" : "violet"} size={20} />
                <span className="font-medium">{r.host}</span>
                <span className={clsx("rounded px-1 text-[10px] font-bold uppercase", r.protocol === "rdp" ? "bg-blue-500/10 text-blue-700" : "bg-violet-500/10 text-violet-700")}>{r.protocol}</span>
                <span className="ml-auto font-mono text-[11px] text-faint">:{r.port}</span>
              </button>
            ))}
          </Group>
          <Group title="Containers" icon={<IconTile icon={Box} tone="cyan" size={24} />} count={live.filter((p) => p.spec.type === "container").length} defaultOpen={false}>
            <button onClick={() => useApp.getState().setView("containers")} className="flex h-9 w-full items-center gap-2.5 rounded-lg px-2 text-[13px] text-mute hover:bg-black/[0.04]">Open the container manager…</button>
          </Group>
        </div>
        <p className="mt-3 text-[11.5px] text-faint">Tab icons follow the operating system each server reports{live.some((p) => paneDistro(p)) ? "" : " once connected"}.</p>
      </div>
    </div>
  );
}
