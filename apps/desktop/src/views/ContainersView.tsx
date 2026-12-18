import clsx from "clsx";
import { Box, Play, RefreshCw, RotateCw, Square, SquareTerminal } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { DistroBadge, IconTile, LiveDot, ViewHeader } from "../components/icons";
import { detectRuntimesCached } from "../components/RightPanel";
import { Badge, Button, Empty } from "../components/ui";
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
      <div className="mx-auto max-w-[1060px] p-7">
        <ViewHeader icon="containers" title="Containers" subtitle="Docker and Podman containers on this computer." actions={<Button icon={<RefreshCw size={15} className={loading ? "anim-spin" : ""} />} onClick={() => load(true)}>Refresh</Button>} />
        <div className="mb-4 grid grid-cols-2 gap-3">
          {engines.map((e) => (
            <div key={e.engine} className="glass flex items-center gap-3 rounded-2xl p-4">
              <IconTile icon={Box} tone={e.engine === "docker" ? "blue" : "violet"} size={38} />
              <div className="min-w-0 flex-1">
                <div className="text-[14px] font-semibold capitalize">{e.engine}</div>
                <div className="truncate text-[12px] text-mute">{e.running ? `Running · ${e.version}` : e.installed ? e.detail ?? "Installed, not running" : "Not installed"}</div>
              </div>
              <LiveDot tone={e.running ? "ok" : "idle"} size={9} />
            </div>
          ))}
        </div>
        <div className="glass rounded-3xl p-3">
          {list.length === 0 ? (
            <Empty icon={<Box size={18} />} title={engines.some((e) => e.running) ? "No containers" : "No container engine running"}>
              {engines.some((e) => e.running) ? "Launch a Linux environment or run a container, then refresh." : "Start Docker Desktop, Docker Engine or Podman to manage containers here."}
            </Empty>
          ) : (
            <table className="w-full text-[13px]">
              <thead>
                <tr className="text-left text-[11px] uppercase tracking-wider text-faint">
                  <th className="px-2 pb-2 font-semibold">Container</th>
                  <th className="pb-2 font-semibold">Image</th>
                  <th className="pb-2 font-semibold">Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {list.map((c) => {
                  const running = c.state === "running";
                  return (
                    <tr key={`${c.engine}${c.id}`} className="border-t border-line">
                      <td className="px-2 py-2.5">
                        <div className="flex items-center gap-2.5">
                          {c.distro ? <DistroBadge id={c.distro} size={24} /> : <IconTile icon={Box} tone="cyan" size={24} />}
                          <span className="font-medium">{c.name}</span>
                          {c.managed && <Badge tone="info">Qubit</Badge>}
                        </div>
                      </td>
                      <td className="max-w-[260px] truncate py-2.5 font-mono text-[11.5px] text-ink-2">{c.image}</td>
                      <td className="py-2.5">
                        <span className={clsx("flex items-center gap-1.5 text-[12px]", running ? "text-green-700" : "text-mute")}>
                          <LiveDot tone={running ? "ok" : "idle"} size={7} /> {c.status}
                        </span>
                      </td>
                      <td className="py-2.5 text-right">
                        <div className="flex justify-end gap-1">
                          {running ? (
                            <>
                              <Button size="sm" variant="primary" icon={<SquareTerminal size={13} />} onClick={() => openTab({ type: "container", engine: c.engine, container: c.name.split(",")[0] || c.id, label: c.name })}>Shell</Button>
                              <Button size="sm" variant="ghost" icon={<RotateCw size={13} />} loading={busy === c.id} onClick={() => act(c, "restart")} aria-label="Restart" />
                              <Button size="sm" variant="ghost" icon={<Square size={13} />} onClick={() => act(c, "stop")} aria-label="Stop" />
                            </>
                          ) : (
                            <Button size="sm" icon={<Play size={13} />} loading={busy === c.id} onClick={() => act(c, "start")}>Start</Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
