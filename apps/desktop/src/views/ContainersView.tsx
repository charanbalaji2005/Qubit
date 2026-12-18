import clsx from "clsx";
import { Box, Play, RefreshCw, RotateCw, Square, SquareTerminal } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { DistroBadge, LiveDot, PALETTE, ViewHeader } from "../components/icons";
import { Badge, Button, Empty, Section } from "../components/ui";
import { detectRuntimesCached } from "../lib/runtime";
import { api, errorMessage, type ContainerInfo, type RuntimeReport } from "../lib/api";
import { useApp } from "../store/app";

export function ContainersView() {
  const { openTab, toast } = useApp.getState();
  const [report, setReport] = useState<RuntimeReport | null>(null);
  const [list, setList] = useState<ContainerInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async (force = false) => {
    setLoading(true);
    try {
      const r = await detectRuntimesCached(force);
      setReport(r);
      const lists = await Promise.all(r.engines.filter((e) => e.running).map((e) => api.containers(e.engine).catch(() => [])));
      setList(lists.flat());
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const act = async (c: ContainerInfo, action: "start" | "stop" | "restart") => {
    setBusy(c.id);
    try {
      await api.containerAction(c.engine, c.name.split(",")[0] || c.id, action);
      await load();
    } catch (e) {
      toast("error", errorMessage(e));
    } finally {
      setBusy(null);
    }
  };
  const engines = report?.engines ?? [];

  return (
    <div className="scroll-thin h-full overflow-y-auto">
      <div className="mx-auto max-w-[1060px] space-y-4 p-5">
        <ViewHeader icon="containers" title="Containers" subtitle="Docker and Podman containers on this computer." actions={<Button icon={<RefreshCw size={13} className={loading ? "anim-spin" : ""} />} onClick={() => load(true)}>Refresh</Button>} />
        <Section title="Engines">
          <div className="grid grid-cols-2 gap-3">
            {engines.map((e) => (
              <div key={e.engine} className="flex items-center gap-2.5 rounded-[2px] border border-border bg-bg px-2.5 py-2">
                <Box size={20} color={e.engine === "docker" ? PALETTE.blue : PALETTE.violet} strokeWidth={1.7} />
                <div className="min-w-0 flex-1">
                  <div className="text-[12.5px] font-semibold capitalize">{e.engine}</div>
                  <div className="truncate text-[11.5px] text-muted">{e.running ? `Running · ${e.version}` : e.installed ? e.detail ?? "Installed, not running" : "Not installed"}</div>
                </div>
                <LiveDot tone={e.running ? "ok" : "idle"} size={8} />
              </div>
            ))}
            {engines.length === 0 && <div className="text-[12px] text-muted">{loading ? "Detecting Docker and Podman…" : "No container engine found."}</div>}
          </div>
        </Section>
        <Section title={`Containers (${list.length})`}>
          {list.length === 0 ? (
            <Empty icon={<Box size={22} />} title={engines.some((e) => e.running) ? "No containers" : "No container engine running"}>
              {engines.some((e) => e.running) ? "Launch a Linux environment or run a container, then refresh." : "Start Docker Desktop, Docker Engine or Podman to manage containers here."}
            </Empty>
          ) : (
            <div className="rounded-[2px] border border-border bg-bg">
              <table className="w-full text-[12px]">
                <thead className="bg-chrome text-left text-[11.5px] text-muted">
                  <tr>
                    <th className="px-2 py-1 font-normal">Container</th>
                    <th className="px-2 py-1 font-normal">Image</th>
                    <th className="px-2 py-1 font-normal">Status</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {list.map((c) => {
                    const running = c.state === "running";
                    return (
                      <tr key={`${c.engine}${c.id}`} className="border-t border-border hover:bg-raised">
                        <td className="px-2 py-1.5">
                          <div className="flex items-center gap-2">
                            {c.distro ? <DistroBadge id={c.distro} size={14} /> : <Box size={14} color={PALETTE.cyan} />}
                            <span className="font-medium">{c.name}</span>
                            {c.managed && <Badge tone="info">Qubit</Badge>}
                          </div>
                        </td>
                        <td className="max-w-[260px] truncate px-2 py-1.5 font-mono text-[11px] text-fg-2">{c.image}</td>
                        <td className="px-2 py-1.5">
                          <span className={clsx("flex items-center gap-1.5", running ? "text-ok" : "text-muted")}>
                            <LiveDot tone={running ? "ok" : "idle"} size={6} /> {c.status}
                          </span>
                        </td>
                        <td className="px-2 py-1 text-right">
                          <div className="flex justify-end gap-1">
                            {running ? (
                              <>
                                <Button size="sm" variant="primary" icon={<SquareTerminal size={12} />} onClick={() => openTab({ type: "container", engine: c.engine, container: c.name.split(",")[0] || c.id, label: c.name })}>Shell</Button>
                                <Button size="sm" icon={<RotateCw size={12} />} loading={busy === c.id} onClick={() => act(c, "restart")} title="Restart" aria-label="Restart" />
                                <Button size="sm" icon={<Square size={12} />} onClick={() => act(c, "stop")} title="Stop" aria-label="Stop" />
                              </>
                            ) : (
                              <Button size="sm" icon={<Play size={12} />} loading={busy === c.id} onClick={() => act(c, "start")}>Start</Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Section>
      </div>
    </div>
  );
}
