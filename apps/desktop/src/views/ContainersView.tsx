import clsx from "clsx";
import { Activity, Box, Download, FileSearch, FileText, HardDrive, Layers3, Play, RefreshCw, RotateCw, Square, SquareTerminal, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { DistroBadge, LiveDot, PALETTE, ViewHeader } from "../components/icons";
import { Badge, Button, Empty, Input, Modal, Section, Tabs } from "../components/ui";
import { api, errorMessage, type ContainerInfo, type RuntimeReport } from "../lib/api";
import { devops, type ComposeProject, type ContainerStats, type Engine, type ImageInfo, type VolumeInfo } from "../lib/devops";
import { detectRuntimesCached } from "../lib/runtime";
import { useApp } from "../store/app";

type Tab = "containers" | "images" | "volumes" | "compose" | "stats";

const th = "px-2 py-1 font-normal";
const td = "px-2 py-1.5";

export function ContainersView() {
  const toast = useApp((s) => s.toast);
  const [report, setReport] = useState<RuntimeReport | null>(null);
  const [engine, setEngine] = useState<Engine | null>(null);
  const [tab, setTab] = useState<Tab>("containers");
  const [nonce, setNonce] = useState(0);

  const detect = useCallback(async (force = false) => {
    const r = await detectRuntimesCached(force);
    setReport(r);
    setEngine((cur) => {
      const running = r.engines.filter((e) => e.running).map((e) => e.engine as Engine);
      return cur && running.includes(cur) ? cur : running[0] ?? null;
    });
  }, []);
  useEffect(() => {
    detect().catch((e) => toast("error", errorMessage(e)));
  }, [detect, toast]);

  const engines = report?.engines ?? [];
  const refresh = () => {
    detect(true).catch(() => {});
    setNonce((n) => n + 1);
  };

  return (
    <div className="scroll-thin h-full overflow-y-auto">
      <div className="mx-auto max-w-[1160px] space-y-4 p-5">
        <ViewHeader icon="containers" title="Docker" subtitle="Containers, images, volumes, Compose projects and live usage." actions={<Button icon={<RefreshCw size={13} />} onClick={refresh}>Refresh</Button>} />
        <div className="grid grid-cols-2 gap-3">
          {engines.map((e) => (
            <button
              key={e.engine}
              type="button"
              disabled={!e.running}
              onClick={() => setEngine(e.engine as Engine)}
              className={clsx("flex items-center gap-2.5 rounded-[2px] border px-2.5 py-2 text-left", engine === e.engine ? "border-accent bg-select" : "border-border bg-bg", e.running && "hover:bg-raised")}
            >
              <Box size={20} color={e.engine === "docker" ? PALETTE.blue : PALETTE.violet} strokeWidth={1.7} />
              <div className="min-w-0 flex-1">
                <div className="text-[12.5px] font-semibold capitalize">{e.engine}</div>
                <div className="truncate text-[11.5px] text-muted">{e.running ? `Running · ${e.version}` : e.installed ? e.detail ?? "Installed, not running" : "Not installed"}</div>
              </div>
              <LiveDot tone={e.running ? "ok" : "idle"} size={8} />
            </button>
          ))}
          {engines.length === 0 && <div className="text-[12px] text-muted">Detecting Docker and Podman…</div>}
        </div>

        {engine ? (
          <>
            <Tabs
              value={tab}
              onChange={setTab}
              items={[
                { id: "containers", label: "Containers", icon: <Box size={12} /> },
                { id: "images", label: "Images", icon: <Layers3 size={12} /> },
                { id: "volumes", label: "Volumes", icon: <HardDrive size={12} /> },
                { id: "compose", label: "Compose", icon: <Layers3 size={12} /> },
                { id: "stats", label: "Live usage", icon: <Activity size={12} /> },
              ]}
            />
            {tab === "containers" && <Containers key={`${engine}${nonce}`} engine={engine} />}
            {tab === "images" && <Images key={`${engine}${nonce}`} engine={engine} />}
            {tab === "volumes" && <Volumes key={`${engine}${nonce}`} engine={engine} />}
            {tab === "compose" && <Compose key={`${engine}${nonce}`} engine={engine} />}
            {tab === "stats" && <Stats key={`${engine}${nonce}`} engine={engine} />}
          </>
        ) : (
          report && (
            <Empty icon={<Box size={22} />} title="No container engine running">
              Start Docker Desktop, Docker Engine or Podman to manage containers here.
            </Empty>
          )
        )}
      </div>
    </div>
  );
}

function Table({ head, children }: { head: string[]; children: React.ReactNode }) {
  return (
    <div className="rounded-[2px] border border-border bg-bg">
      <table className="w-full text-[12px]">
        <thead className="bg-chrome text-left text-[11.5px] text-muted">
          <tr>{head.map((h, i) => <th key={i} className={th}>{h}</th>)}</tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

function TextModal({ title, text, onClose }: { title: string; text: string; onClose: () => void }) {
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title={title} width={860}>
      <pre className="max-h-[60vh] overflow-auto whitespace-pre-wrap break-all rounded-[2px] border border-border bg-bg p-2 font-mono text-[11.5px] leading-[1.45] text-fg-2">{text}</pre>
    </Modal>
  );
}

function Containers({ engine }: { engine: Engine }) {
  const { openTab, toast } = useApp.getState();
  const [list, setList] = useState<ContainerInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [view, setView] = useState<{ title: string; text: string } | null>(null);
  const [removing, setRemoving] = useState<ContainerInfo | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setList(await api.containers(engine));
    } catch (e) {
      toast("error", errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [engine, toast]);
  useEffect(() => {
    load();
  }, [load]);

  const name = (c: ContainerInfo) => c.name.split(",")[0] || c.id;
  const run = async (c: ContainerInfo, fn: () => Promise<unknown>) => {
    setBusy(c.id);
    try {
      await fn();
      await load();
    } catch (e) {
      toast("error", errorMessage(e));
    } finally {
      setBusy(null);
    }
  };
  const show = async (title: string, fn: () => Promise<string>) => {
    try {
      setView({ title, text: (await fn()) || "(empty)" });
    } catch (e) {
      toast("error", errorMessage(e));
    }
  };

  if (!loading && list.length === 0) return <Empty icon={<Box size={22} />} title="No containers">Run a container or launch a Linux environment, then refresh.</Empty>;
  return (
    <>
      <Table head={["Container", "Image", "Status", ""]}>
        {list.map((c) => {
          const running = c.state === "running";
          return (
            <tr key={c.id} className="border-t border-border hover:bg-raised">
              <td className={td}>
                <div className="flex items-center gap-2">
                  {c.distro ? <DistroBadge id={c.distro} size={14} /> : <Box size={14} color={PALETTE.cyan} />}
                  <span className="font-medium">{c.name}</span>
                  {c.managed && <Badge tone="info">Qubit</Badge>}
                </div>
              </td>
              <td className={clsx(td, "max-w-[240px] truncate font-mono text-[11px] text-fg-2")}>{c.image}</td>
              <td className={td}>
                <span className={clsx("flex items-center gap-1.5", running ? "text-ok" : "text-muted")}>
                  <LiveDot tone={running ? "ok" : "idle"} size={6} /> {c.status}
                </span>
              </td>
              <td className="px-2 py-1 text-right">
                <div className="flex justify-end gap-1">
                  {running && <Button size="sm" variant="primary" icon={<SquareTerminal size={12} />} onClick={() => openTab({ type: "container", engine, container: name(c), label: c.name })}>Shell</Button>}
                  <Button size="sm" icon={<FileText size={12} />} onClick={() => show(`Logs: ${c.name}`, () => devops.logs(engine, name(c)))} title="Logs" aria-label="Logs" />
                  <Button size="sm" icon={<FileSearch size={12} />} onClick={() => show(`Inspect: ${c.name}`, () => devops.inspect(engine, name(c)))} title="Inspect" aria-label="Inspect" />
                  {running ? (
                    <>
                      <Button size="sm" icon={<RotateCw size={12} />} loading={busy === c.id} onClick={() => run(c, () => api.containerAction(engine, name(c), "restart"))} title="Restart" aria-label="Restart" />
                      <Button size="sm" icon={<Square size={12} />} onClick={() => run(c, () => api.containerAction(engine, name(c), "stop"))} title="Stop" aria-label="Stop" />
                    </>
                  ) : (
                    <Button size="sm" icon={<Play size={12} />} loading={busy === c.id} onClick={() => run(c, () => api.containerAction(engine, name(c), "start"))} title="Start" aria-label="Start" />
                  )}
                  <Button size="sm" variant="ghost" icon={<Trash2 size={12} />} onClick={() => setRemoving(c)} title="Remove" aria-label="Remove" />
                </div>
              </td>
            </tr>
          );
        })}
      </Table>
      {view && <TextModal title={view.title} text={view.text} onClose={() => setView(null)} />}
      {removing && (
        <Modal
          open
          onOpenChange={(o) => !o && setRemoving(null)}
          title={`Remove ${removing.name}?`}
          footer={<><Button onClick={() => setRemoving(null)}>Cancel</Button><Button variant="danger" onClick={() => { const c = removing; setRemoving(null); run(c, () => devops.removeContainer(engine, name(c))); }}>Remove</Button></>}
        >
          <p className="text-[12.5px]">The container is stopped and deleted. Its named volumes are kept.</p>
        </Modal>
      )}
    </>
  );
}

function Images({ engine }: { engine: Engine }) {
  const toast = useApp((s) => s.toast);
  const [list, setList] = useState<ImageInfo[]>([]);
  const [ref, setRef] = useState("");
  const [pulling, setPulling] = useState(false);
  const load = useCallback(() => devops.images(engine).then(setList).catch((e) => toast("error", errorMessage(e))), [engine, toast]);
  useEffect(() => {
    load();
  }, [load]);
  const pull = async () => {
    setPulling(true);
    try {
      await devops.pull(engine, ref.trim());
      toast("success", `Pulled ${ref.trim()}`);
      setRef("");
      load();
    } catch (e) {
      toast("error", errorMessage(e));
    } finally {
      setPulling(false);
    }
  };
  return (
    <Section title={`Images (${list.length})`} actions={
      <form className="flex gap-1.5" onSubmit={(e) => { e.preventDefault(); if (ref.trim()) pull(); }}>
        <Input value={ref} onChange={(e) => setRef(e.target.value)} placeholder="nginx:alpine" className="h-[26px] w-[220px] font-mono" aria-label="Image to pull" />
        <Button size="sm" type="submit" icon={<Download size={12} />} loading={pulling} disabled={!ref.trim()}>Pull</Button>
      </form>
    }>
      <Table head={["Repository", "Tag", "Image ID", "Size", "Created", ""]}>
        {list.map((i) => (
          <tr key={i.id + i.repository + i.tag} className="border-t border-border hover:bg-raised">
            <td className={clsx(td, "font-medium")}>{i.repository}</td>
            <td className={clsx(td, "font-mono text-[11px]")}>{i.tag}</td>
            <td className={clsx(td, "font-mono text-[11px] text-fg-2")}>{i.id.replace("sha256:", "").slice(0, 12)}</td>
            <td className={td}>{i.size}</td>
            <td className={clsx(td, "text-fg-2")}>{i.created}</td>
            <td className="px-2 py-1 text-right">
              <Button size="sm" variant="ghost" icon={<Trash2 size={12} />} title="Remove image" aria-label="Remove image"
                onClick={() => devops.removeImage(engine, i.repository !== "<none>" ? `${i.repository}:${i.tag}` : i.id).then(load, (e) => toast("error", errorMessage(e)))} />
            </td>
          </tr>
        ))}
      </Table>
    </Section>
  );
}

function Volumes({ engine }: { engine: Engine }) {
  const toast = useApp((s) => s.toast);
  const [list, setList] = useState<VolumeInfo[]>([]);
  useEffect(() => {
    devops.volumes(engine).then(setList).catch((e) => toast("error", errorMessage(e)));
  }, [engine, toast]);
  return (
    <Section title={`Volumes (${list.length})`}>
      {list.length === 0 ? <p className="text-[12px] text-muted">No volumes.</p> : (
        <Table head={["Name", "Driver"]}>
          {list.map((v) => (
            <tr key={v.name} className="border-t border-border"><td className={clsx(td, "font-mono text-[11.5px]")}>{v.name}</td><td className={td}>{v.driver}</td></tr>
          ))}
        </Table>
      )}
    </Section>
  );
}

function Compose({ engine }: { engine: Engine }) {
  const toast = useApp((s) => s.toast);
  const [list, setList] = useState<ComposeProject[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const load = useCallback(() => devops.composeList(engine).then(setList).catch((e) => toast("error", errorMessage(e))), [engine, toast]);
  useEffect(() => {
    load();
  }, [load]);
  const act = async (p: string, action: "up" | "down" | "restart" | "stop") => {
    setBusy(p + action);
    try {
      await devops.compose(engine, p, action);
      toast("success", `${action} ${p}: done`);
      load();
    } catch (e) {
      toast("error", errorMessage(e));
    } finally {
      setBusy(null);
    }
  };
  return (
    <Section title={`Compose projects (${list.length})`}>
      {list.length === 0 ? <p className="text-[12px] text-muted">No Compose projects. Run <code className="font-mono">docker compose up -d</code> in a project folder and refresh.</p> : (
        <Table head={["Project", "Status", "Files", ""]}>
          {list.map((p) => (
            <tr key={p.name} className="border-t border-border hover:bg-raised">
              <td className={clsx(td, "font-medium")}>{p.name}</td>
              <td className={clsx(td, p.status.startsWith("running") ? "text-ok" : "text-muted")}>{p.status}</td>
              <td className={clsx(td, "max-w-[360px] truncate font-mono text-[11px] text-fg-2")} title={p.configFiles}>{p.configFiles}</td>
              <td className="px-2 py-1 text-right">
                <div className="flex justify-end gap-1">
                  <Button size="sm" icon={<Play size={12} />} loading={busy === p.name + "up"} onClick={() => act(p.name, "up")}>Up</Button>
                  <Button size="sm" icon={<RotateCw size={12} />} loading={busy === p.name + "restart"} onClick={() => act(p.name, "restart")} title="Restart" aria-label="Restart" />
                  <Button size="sm" icon={<Square size={12} />} loading={busy === p.name + "stop"} onClick={() => act(p.name, "stop")} title="Stop" aria-label="Stop" />
                  <Button size="sm" variant="ghost" icon={<Trash2 size={12} />} loading={busy === p.name + "down"} onClick={() => act(p.name, "down")}>Down</Button>
                </div>
              </td>
            </tr>
          ))}
        </Table>
      )}
    </Section>
  );
}

function Stats({ engine }: { engine: Engine }) {
  const [list, setList] = useState<ContainerStats[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    const tick = async () => {
      try {
        const s = await devops.stats(engine);
        if (alive) {
          setList(s);
          setError(null);
        }
      } catch (e) {
        if (alive) setError(errorMessage(e));
      }
      if (alive) timer = setTimeout(tick, 3000);
    };
    let timer = setTimeout(tick, 0);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [engine]);
  return (
    <Section title="Live usage" actions={<span className="text-[11.5px] text-muted">Updates every 3 seconds</span>}>
      {error && <p className="text-[12px] text-bad">{error}</p>}
      {!list ? <p className="text-[12px] text-muted">Reading usage…</p> : list.length === 0 ? <p className="text-[12px] text-muted">No running containers.</p> : (
        <Table head={["Container", "CPU", "Memory", "Mem %", "Network I/O", "Block I/O", "PIDs"]}>
          {list.map((s) => (
            <tr key={s.name} className="border-t border-border">
              <td className={clsx(td, "font-medium")}>{s.name}</td>
              <td className={clsx(td, "font-mono text-[11.5px]")}>{s.cpu}</td>
              <td className={clsx(td, "font-mono text-[11.5px]")}>{s.memUsage}</td>
              <td className={clsx(td, "font-mono text-[11.5px]")}>{s.memPercent}</td>
              <td className={clsx(td, "font-mono text-[11.5px] text-fg-2")}>{s.netIo}</td>
              <td className={clsx(td, "font-mono text-[11.5px] text-fg-2")}>{s.blockIo}</td>
              <td className={clsx(td, "font-mono text-[11.5px]")}>{s.pids}</td>
            </tr>
          ))}
        </Table>
      )}
    </Section>
  );
}
