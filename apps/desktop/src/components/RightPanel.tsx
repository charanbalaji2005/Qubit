import clsx from "clsx";
import { Download, FolderOpen, Layers, MonitorSmartphone, MoreHorizontal, Play, Plus, Scroll, SquareTerminal, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { api, errorMessage, newProfile, type RuntimeReport, type Snippet } from "../lib/api";
import { pair, pct, rate } from "../lib/format";
import { paneIds } from "../lib/layout";
import { useActivePane, useApp } from "../store/app";
import { useMetrics, type MetricPoint } from "./Chrome";
import { FilesPanel } from "./FilesPanel";
import { DistroBadge, IconTile } from "./icons";
import { ConnectionRow } from "./Sidebar";
import { Button, Empty, Input } from "./ui";

// Runtime detection is shared and cached so several widgets don't each spawn `docker version`.
let runtimeCache: { at: number; p: Promise<RuntimeReport> } | null = null;
export function detectRuntimesCached(force = false): Promise<RuntimeReport> {
  if (force || !runtimeCache || Date.now() - runtimeCache.at > 30000) {
    const p = api.detectRuntimes();
    runtimeCache = { at: Date.now(), p };
    p.catch(() => {
      if (runtimeCache?.p === p) runtimeCache = null;
    });
  }
  return runtimeCache.p;
}
export function useRuntime() {
  const [r, setR] = useState<RuntimeReport | null>(null);
  useEffect(() => {
    detectRuntimesCached().then(setR).catch(() => {});
  }, []);
  return r;
}

const GRID = ["ubuntu", "ubi", "centos", "fedora", "debian", "arch", "alpine"];
const NAMES: Record<string, string> = { ubuntu: "Ubuntu", ubi: "Red Hat", centos: "CentOS", fedora: "Fedora", debian: "Debian", arch: "Arch", alpine: "Alpine" };

function Card({ children, className }: { children: React.ReactNode; className?: string }) {
  return <section className={clsx("glass rounded-3xl p-4", className)}>{children}</section>;
}

function LocalLinux() {
  const runtime = useRuntime();
  const { openTab, setView, toast } = useApp.getState();
  const engine = runtime?.engines.find((e) => e.running)?.engine;
  const launch = (id: string) => {
    if (engine) openTab({ type: "linux", engine, distroId: id });
    else {
      setView("linux");
      if (runtime) toast("info", runtime.os === "windows" ? "Install the distribution with WSL, or start Docker/Podman." : "Start Docker or Podman to launch Linux environments.");
    }
  };
  return (
    <div className="q-fade-up flex min-h-0 flex-1 flex-col">
      <div className="mb-3 flex items-start gap-3">
        <IconTile icon={Layers} tone="orange" size={36} animate="pulse" />
        <div>
          <div className="text-[15px] font-semibold leading-tight">Install Linux Environment</div>
          <div className="text-[12.5px] text-mute">Download and run Linux terminals locally</div>
        </div>
      </div>
      <div className="grid grid-cols-4 gap-2">
        {GRID.map((id, i) => (
          <button
            key={id}
            onClick={() => launch(id)}
            style={{ animationDelay: `${i * 35}ms` }}
            className="q-hover q-fade-up flex aspect-square flex-col items-center justify-center gap-1.5 rounded-2xl border border-line bg-white/80 text-[12px] font-medium transition-all hover:-translate-y-0.5 hover:shadow-md"
          >
            <DistroBadge id={id} size={30} />
            {NAMES[id]}
          </button>
        ))}
        <button onClick={() => setView("linux")} className="q-hover q-fade-up flex aspect-square flex-col items-center justify-center gap-1.5 rounded-2xl border border-line bg-white/80 text-[12px] font-medium transition-all hover:-translate-y-0.5 hover:shadow-md">
          <span className="flex h-[30px] w-[30px] items-center justify-center rounded-full bg-black/[0.06]"><MoreHorizontal size={18} /></span>
          More
        </button>
      </div>
      <Button variant="primary" className="mt-3 !h-11 w-full !rounded-2xl !text-[14px]" icon={<Download size={16} />} onClick={() => setView("linux")}>
        Install / Manage Linux
      </Button>
      <div className="mt-2 text-center text-[11px] text-faint">
        {runtime == null ? "Detecting WSL, Docker and Podman…" : engine ? `Runs with ${engine} on this computer` : runtime.wsl?.available ? "WSL is ready" : "No local runtime running yet"}
      </div>
    </div>
  );
}

function ServerCloud() {
  const pane = useActivePane();
  const connections = useApp((s) => s.connections);
  const panes = useApp((s) => s.panes);
  const { editConnection, setView } = useApp.getState();
  if (pane?.spec.type === "ssh" && pane.status === "open") {
    return (
      <div className="-mx-2 -mb-2 flex min-h-0 flex-1 flex-col">
        <FilesPanel />
      </div>
    );
  }
  const open = new Set(Object.values(panes).filter((p) => p.status === "open" && p.spec.type === "ssh").map((p) => (p.spec.type === "ssh" ? p.spec.profile.id : "")));
  return (
    <div className="q-fade-up flex min-h-0 flex-1 flex-col">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-[13px] font-semibold">Servers</span>
        <Button size="sm" variant="ghost" icon={<Plus size={13} />} onClick={() => editConnection(newProfile())}>Add</Button>
      </div>
      <div className="scroll-thin min-h-0 flex-1 overflow-y-auto">
        {connections.length === 0 && <div className="py-4 text-center text-[12px] text-mute">No servers yet. Add any VPS by IP or hostname.</div>}
        {connections.map((c) => <ConnectionRow key={c.id} c={c} open={open.has(c.id)} />)}
      </div>
      <p className="mt-2 text-[11.5px] text-mute">Open an SSH tab to browse its files here.</p>
      <button onClick={() => setView("cloud")} className="mt-2 rounded-xl border border-dashed border-line-2 px-3 py-2 text-left text-[12px] text-mute hover:bg-black/[0.02]">
        Cloud provider accounts arrive in milestone 2 →
      </button>
    </div>
  );
}

function Spark({ points, pick, max = 100, color = "#6366f1" }: { points: MetricPoint[]; pick: (p: MetricPoint) => number | null; max?: number; color?: string }) {
  const vals = points.map(pick);
  const real = vals.filter((v): v is number => v != null);
  if (real.length < 2) return <div className="q-shimmer mt-1.5 h-4 rounded" />;
  const top = Math.max(max, ...real) || 1;
  const w = 100;
  const h = 22;
  const step = w / Math.max(1, vals.length - 1);
  const d = vals
    .map((v, i) => (v == null ? null : `${(i * step).toFixed(1)},${(h - (v / top) * (h - 3) - 1.5).toFixed(1)}`))
    .filter(Boolean)
    .map((p, i) => (i === 0 ? `M${p}` : `L${p}`))
    .join(" ");
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="q-draw mt-1 h-5 w-full" preserveAspectRatio="none" aria-hidden>
      <defs>
        <linearGradient id={`g${color.slice(1)}`} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor={color} stopOpacity="0.35" />
          <stop offset="1" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`${d} L${((vals.length - 1) * step).toFixed(1)},${h} L0,${h} Z`} fill={`url(#g${color.slice(1)})`} />
      <path className="line" d={d} fill="none" stroke={color} strokeWidth="1.6" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function Bar({ ratio, color }: { ratio: number | null; color: string }) {
  return (
    <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-black/[0.07]">
      <div className="h-full rounded-full transition-[width] duration-700" style={{ width: `${Math.min(100, (ratio ?? 0) * 100)}%`, background: color }} />
    </div>
  );
}

function Tile({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0 rounded-2xl border border-line bg-white/80 p-2.5">
      <div className="text-[12px] font-semibold">{label}</div>
      {children}
    </div>
  );
}

function ResourceMonitor() {
  const pane = useActivePane();
  const metrics = useMetrics((s) => s.metrics);
  const history = useMetrics((s) => s.history);
  let cpu: number | null = null, memText = "—", memRatio: number | null = null, diskText = "—", diskRatio: number | null = null, up = "—", down = "—";
  if (metrics?.kind === "ssh") {
    const m = metrics.m;
    cpu = m.cpuPercent;
    if (m.memTotalKb) { memText = pair((m.memUsedKb ?? 0) * 1024, m.memTotalKb * 1024); memRatio = (m.memUsedKb ?? 0) / m.memTotalKb; }
    if (m.diskTotalKb) { diskText = pair((m.diskUsedKb ?? 0) * 1024, m.diskTotalKb * 1024); diskRatio = (m.diskUsedKb ?? 0) / m.diskTotalKb; }
    up = rate(m.netTxBps); down = rate(m.netRxBps);
  } else if (metrics?.kind === "local") {
    const m = metrics.m;
    cpu = m.cpuPercent;
    memText = pair(m.memUsedBytes, m.memTotalBytes); memRatio = m.memUsedBytes / m.memTotalBytes;
    if (m.diskTotalBytes) { diskText = pair(m.diskUsedBytes, m.diskTotalBytes); diskRatio = m.diskUsedBytes / m.diskTotalBytes; }
    up = rate(m.netTxBps); down = rate(m.netRxBps);
  }
  return (
    <Card>
      <div className="mb-2.5 flex items-baseline gap-2">
        <span className="text-[14px] font-semibold">Resource Monitor</span>
        <span className="truncate text-[12.5px] text-mute">({metrics?.kind === "local" ? "this computer" : pane?.title ?? "no session"})</span>
      </div>
      <div className="grid grid-cols-4 gap-2">
        <Tile label="CPU">
          <div className="text-[13px] font-medium">{pct(cpu)}</div>
          <Spark points={history} pick={(p) => p.cpu} color="#6366f1" />
        </Tile>
        <Tile label="RAM">
          <div className="truncate text-[12px] font-medium" title={memText}>{memText}</div>
          <Bar ratio={memRatio} color="#6366f1" />
        </Tile>
        <Tile label="Disk">
          <div className="truncate text-[12px] font-medium" title={diskText}>{diskText}</div>
          <Bar ratio={diskRatio} color="#2563eb" />
        </Tile>
        <Tile label="Network">
          <div className="truncate text-[11.5px]">↑ {up}</div>
          <div className="truncate text-[11.5px]">↓ {down}</div>
        </Tile>
      </div>
    </Card>
  );
}

function QuickActions() {
  const { openTab, setRightTab, setRemoteDialog } = useApp.getState();
  const actions = [
    { label: "New Terminal", icon: SquareTerminal, tone: "ink" as const, run: () => openTab({ type: "local" }) },
    { label: "SFTP", icon: FolderOpen, tone: "amber" as const, run: () => setRightTab("server") },
    { label: "RDP", icon: MonitorSmartphone, tone: "blue" as const, run: () => setRemoteDialog({ protocol: "rdp" }) },
    { label: "VNC", icon: MonitorSmartphone, tone: "violet" as const, run: () => setRemoteDialog({ protocol: "vnc" }) },
  ];
  return (
    <Card>
      <div className="mb-2.5 text-[14px] font-semibold">Quick Actions</div>
      <div className="grid grid-cols-4 gap-2">
        {actions.map((a) => (
          <button key={a.label} onClick={a.run} className="q-hover flex flex-col items-center gap-1.5 rounded-2xl border border-line bg-white/80 px-1 py-3 text-[12px] font-medium transition-all hover:-translate-y-0.5 hover:shadow-md">
            <IconTile icon={a.icon} tone={a.tone} size={30} />
            {a.label}
          </button>
        ))}
      </div>
    </Card>
  );
}

export function RightPanel() {
  const tab = useApp((s) => s.rightTab);
  const setRightTab = useApp((s) => s.setRightTab);
  return (
    <aside className="flex min-h-0 w-full flex-col gap-3">
      <Card className="flex min-h-0 flex-1 flex-col">
        <div className="mb-4 grid grid-cols-2 gap-1 rounded-2xl bg-black/[0.05] p-1">
          {(["linux", "server"] as const).map((t) => (
            <button
              key={t}
              onClick={() => setRightTab(t)}
              className={clsx("h-10 rounded-xl text-[13.5px] font-semibold transition-all", tab === t ? "bg-ink text-white shadow-md" : "text-ink-2 hover:text-ink")}
            >
              {t === "linux" ? "Local Linux" : "Server & Cloud"}
            </button>
          ))}
        </div>
        {tab === "linux" ? <LocalLinux /> : <ServerCloud />}
      </Card>
      <ResourceMonitor />
      <QuickActions />
    </aside>
  );
}

export function SnippetsPanel() {
  const [list, setList] = useState<Snippet[]>([]);
  const [draft, setDraft] = useState<Snippet | null>(null);
  const toast = useApp((s) => s.toast);
  const pane = useActivePane();
  const load = () => api.snippets().then(setList).catch((e) => toast("error", errorMessage(e)));
  useEffect(() => {
    load();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const run = (s: Snippet, enter: boolean) => {
    const st = useApp.getState();
    const tab = st.tabs.find((t) => t.id === st.activeTab);
    if (!tab) return toast("error", "Open a terminal first");
    const targets = tab.broadcast ? paneIds(tab.layout) : [tab.activePane];
    let sent = 0;
    for (const id of targets) {
      const p = st.panes[id];
      if (p?.sessionId && p.status === "open") {
        api.write(p.sessionId, s.command + (enter ? "\r" : ""));
        sent++;
      }
    }
    if (tab.broadcast) api.broadcastAudit(targets.map((id) => st.panes[id]?.title ?? id), s.command);
    if (!sent) toast("error", "No open session in the active tab");
    else toast("success", `Sent "${s.name}" to ${sent} pane${sent > 1 ? "s" : ""}`);
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center justify-between pb-2">
        <span className="text-[12px] text-mute">{pane ? `Runs in the active tab: ${pane.title}` : "Open a terminal to run snippets"}</span>
        <Button size="sm" variant="secondary" icon={<Plus size={13} />} onClick={() => setDraft({ id: "", name: "", command: "", description: "" })}>New snippet</Button>
      </div>
      {draft && (
        <form
          className="mb-2 space-y-2 rounded-xl border border-line bg-white p-2.5"
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await api.saveSnippet(draft);
              setDraft(null);
              load();
            } catch (err) {
              toast("error", errorMessage(err));
            }
          }}
        >
          <Input autoFocus placeholder="Name (e.g. Disk usage)" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
          <textarea
            placeholder="Command, e.g. df -h"
            value={draft.command}
            spellCheck={false}
            onChange={(e) => setDraft({ ...draft, command: e.target.value })}
            className="h-20 w-full resize-none rounded-lg border border-line-2 p-2 font-mono text-[12px] outline-none focus:border-ink/40"
          />
          <div className="flex justify-end gap-1.5">
            <Button size="sm" variant="ghost" type="button" onClick={() => setDraft(null)}>Cancel</Button>
            <Button size="sm" variant="primary" type="submit">Save</Button>
          </div>
        </form>
      )}
      {list.length === 0 && !draft && <Empty icon={<Scroll size={18} />} title="No snippets yet">Save commands you run often, then send them to one pane or every pane in a broadcast tab.</Empty>}
      <div className="grid grid-cols-2 gap-2">
        {list.map((s) => (
          <div key={s.id} className="group rounded-xl border border-line bg-white/70 p-2.5">
            <div className="flex items-center gap-1">
              <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium">{s.name}</span>
              <button title="Insert without running" className="rounded px-1 text-[11px] text-mute opacity-0 hover:bg-black/[0.05] group-hover:opacity-100" onClick={() => run(s, false)}>Insert</button>
              <button title="Delete" className="rounded p-1 text-faint opacity-0 hover:bg-red-500/10 hover:text-bad group-hover:opacity-100" onClick={() => api.deleteSnippet(s.id).then(load)}><Trash2 size={12} /></button>
              <button title="Run" className="rounded-md bg-ink p-1 text-white" onClick={() => run(s, true)}><Play size={11} /></button>
            </div>
            <pre className="mt-1 overflow-hidden text-ellipsis whitespace-pre-wrap break-all font-mono text-[11px] text-mute">{s.command}</pre>
          </div>
        ))}
      </div>
    </div>
  );
}
