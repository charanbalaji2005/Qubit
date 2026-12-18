import clsx from "clsx";
import { ask } from "@tauri-apps/plugin-dialog";
import { Box, CheckCircle2, CircleSlash, Cpu, Info, Layers, Play, RefreshCw, RotateCcw, Square, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { DistroBadge, ViewHeader } from "../components/icons";
import { detectRuntimesCached } from "../components/RightPanel";
import { Badge, Button, Field, Input, Section } from "../components/ui";
import { api, errorMessage, type ContainerInfo, type Distro, type RuntimeReport } from "../lib/api";
import { bytes } from "../lib/format";
import { useApp } from "../store/app";

function RuntimeCard({ name, ok, detail, sub }: { name: string; ok: boolean | null; detail: string; sub?: string }) {
  return (
    <div className="flex items-start gap-3 rounded-xl border border-line bg-white/70 p-3">
      <div className={clsx("mt-0.5", ok ? "text-ok" : ok === false ? "text-faint" : "text-mute")}>
        {ok ? <CheckCircle2 size={17} /> : <CircleSlash size={17} />}
      </div>
      <div className="min-w-0">
        <div className="text-[13px] font-semibold">{name}</div>
        <div className="text-[12px] text-mute">{detail}</div>
        {sub && <div className="mt-0.5 truncate text-[11px] text-faint">{sub}</div>}
      </div>
    </div>
  );
}

export function LinuxView() {
  const { openTab, toast } = useApp.getState();
  const [report, setReport] = useState<RuntimeReport | null>(null);
  const [distros, setDistros] = useState<Distro[]>([]);
  const [containers, setContainers] = useState<ContainerInfo[]>([]);
  const [engine, setEngine] = useState<"docker" | "podman" | null>(null);
  const [memory, setMemory] = useState("");
  const [cpus, setCpus] = useState("");
  const [loading, setLoading] = useState(true);

  const load = useCallback(async (force = false) => {
    setLoading(true);
    try {
      const [r, d] = await Promise.all([detectRuntimesCached(force), api.distros()]);
      setReport(r);
      setDistros(d);
      const running = r.engines.filter((e) => e.running);
      setEngine((cur) => running.find((e) => e.engine === cur)?.engine ?? running[0]?.engine ?? null);
      const lists = await Promise.all(running.map((e) => api.containers(e.engine).catch(() => [])));
      setContainers(lists.flat().filter((c) => c.managed));
    } catch (e) {
      toast("error", errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    load();
  }, [load]);

  const changed = () => {
    window.dispatchEvent(new Event("qubit:linux-changed"));
    load(true);
  };

  const launch = (d: Distro) => {
    if (!engine) return;
    openTab({
      type: "linux",
      engine,
      distroId: d.id,
      options: { memoryMb: memory ? Number(memory) : undefined, cpus: cpus ? Number(cpus) : undefined },
    });
    setTimeout(changed, 4000);
  };

  const wsl = report?.wsl;
  const docker = report?.engines.find((e) => e.engine === "docker");
  const podman = report?.engines.find((e) => e.engine === "podman");
  const anyEngine = report?.engines.some((e) => e.running);

  return (
    <div className="scroll-thin h-full overflow-y-auto">
      <div className="mx-auto max-w-[1100px] space-y-4 p-7">
        <ViewHeader
          icon="local"
          title="Install / Manage Linux"
          subtitle="Free Linux terminals that run on this computer — no cloud account, no cost. Pick a backend, then a distribution."
          actions={<Button icon={<RefreshCw size={14} className={loading ? "anim-spin" : ""} />} onClick={() => load(true)}>Re-detect</Button>}
        />

        <Section title="Runtimes on this computer" actions={report && <span className="text-[11.5px] text-faint">{report.osVersion ?? report.os} · {report.arch} · {report.cpuCount} cores · {bytes(report.totalMemoryBytes)} RAM</span>}>
          <div className="grid grid-cols-3 gap-2">
            {report?.os === "windows" ? (
              <RuntimeCard
                name="WSL 2"
                ok={wsl?.available ?? false}
                detail={wsl?.available ? `${wsl.distros.length} distribution${wsl.distros.length === 1 ? "" : "s"} installed` : wsl?.detail ?? "Not detected"}
                sub="Full distributions sharing one Linux kernel"
              />
            ) : (
              <RuntimeCard name="WSL" ok={null} detail="Windows only" sub="On this OS, use Docker or Podman" />
            )}
            <RuntimeCard name="Docker" ok={docker?.running ?? false} detail={docker?.running ? `Engine ${docker.version}` : docker?.installed ? docker.detail ?? "Installed, not running" : "Not installed"} sub="Containers share the host kernel" />
            <RuntimeCard name="Podman" ok={podman?.running ?? false} detail={podman?.running ? `Version ${podman.version}` : podman?.installed ? podman.detail ?? "Installed, not running" : "Not installed"} sub="Daemonless, rootless containers" />
          </div>
          {report && !anyEngine && !wsl?.available && (
            <div className="mt-3 flex items-start gap-2 rounded-lg bg-black/[0.03] px-3 py-2 text-[12.5px] text-ink-2">
              <Info size={14} className="mt-0.5 shrink-0" />
              <span>
                Nothing to run Linux with yet. On Windows run <code className="font-mono">wsl --install</code> in an admin PowerShell and restart; on any OS install Docker Engine or Podman. Then press Re-detect.
              </span>
            </div>
          )}
        </Section>

        {report && (
          <Section
            title={anyEngine ? "Distributions" : "Distributions (start Docker or Podman to launch)"}
            actions={
              <div className="flex items-center gap-2">
                {report.engines.filter((e) => e.running).length > 1 && (
                  <div className="flex rounded-lg bg-black/[0.05] p-0.5">
                    {report.engines.filter((e) => e.running).map((e) => (
                      <button key={e.engine} onClick={() => setEngine(e.engine)} className={clsx("h-6 rounded-md px-2 text-[11.5px] font-medium capitalize", engine === e.engine ? "bg-white shadow-sm" : "text-mute")}>{e.engine}</button>
                    ))}
                  </div>
                )}
              </div>
            }
          >
            <div className="mb-3 flex items-end gap-3 rounded-lg bg-black/[0.025] p-3">
              <Field label="Memory limit (MB)" className="w-40"><Input type="number" min={64} placeholder="no limit" value={memory} onChange={(e) => setMemory(e.target.value)} /></Field>
              <Field label="CPU limit (cores)" className="w-40"><Input type="number" min={0.1} step={0.5} placeholder="no limit" value={cpus} onChange={(e) => setCpus(e.target.value)} /></Field>
              <p className="flex-1 text-[11.5px] text-mute">
                Applied when an environment is first created. Containers run unprivileged with <code className="font-mono">no-new-privileges</code>, no host folders mounted, and a persistent home volume. They share your host's kernel — they are not separate VMs.
              </p>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {distros.map((d) => {
                const c = containers.find((x) => x.distro === d.id && x.engine === engine);
                return (
                  <div key={d.id} className="group flex flex-col rounded-xl border border-line bg-white/75 p-3 transition-shadow hover:shadow-md">
                    <div className="flex items-start gap-2.5">
                      <DistroBadge id={d.id} size={36} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[13.5px] font-semibold">{d.name}</span>
                          {c && <Badge tone={c.state === "running" ? "ok" : "neutral"}>{c.state}</Badge>}
                        </div>
                        <div className="text-[11.5px] text-mute">{d.version} · {d.description}</div>
                      </div>
                    </div>
                    <div className="mt-2 truncate font-mono text-[10.5px] text-faint" title={d.image}>{d.image.replace(/^docker\.io\/(library\/)?/, "")}</div>
                    <div className="mt-1 flex items-center gap-1.5 text-[11px] text-mute"><Box size={11} /> {d.packageManager}</div>
                    {d.note && <div className="mt-1 text-[11px] text-mute">{d.note}</div>}
                    <div className="mt-auto flex items-center gap-1 pt-3">
                      <Button size="sm" variant="primary" icon={<Play size={12} />} disabled={!engine} onClick={() => launch(d)}>
                        {c ? "Open" : "Install & open"}
                      </Button>
                      {c?.state === "running" && (
                        <Button size="sm" variant="ghost" icon={<Square size={12} />} onClick={() => api.stopLinux(c.engine, d.id).then(changed).catch((e) => toast("error", errorMessage(e)))}>Stop</Button>
                      )}
                      {c && (
                        <>
                          <Button
                            size="sm"
                            variant="ghost"
                            icon={<RotateCcw size={12} />}
                            title="Recreate the container; your home folder is kept"
                            onClick={async () => {
                              if (!(await ask(`Reset ${d.name}? The container is recreated from the image; files in /root are kept.`, { title: "Reset environment", kind: "warning", okLabel: "Reset" }))) return;
                              api.removeLinux(c.engine, d.id, false).then(changed).catch((e) => toast("error", errorMessage(e)));
                            }}
                          />
                          <Button
                            size="sm"
                            variant="ghost"
                            icon={<Trash2 size={12} />}
                            title="Delete the environment and its home folder"
                            onClick={async () => {
                              if (!(await ask(`Delete ${d.name} and its home folder? This cannot be undone.`, { title: "Delete environment", kind: "warning", okLabel: "Delete" }))) return;
                              api.removeLinux(c.engine, d.id, true).then(changed).catch((e) => toast("error", errorMessage(e)));
                            }}
                          />
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
            <p className="mt-3 text-[11.5px] text-mute">
              The first launch downloads the official image; the terminal shows the real download progress and size. Images come from each project's official registry.
            </p>
          </Section>
        )}

        {report?.os === "windows" && (
          <Section title="WSL distributions" actions={<Badge tone="info"><Cpu size={11} /> one shared kernel</Badge>}>
            {wsl?.distros.length ? (
              <div className="mb-3 grid grid-cols-3 gap-2">
                {wsl.distros.map((d) => (
                  <button key={d.name} onClick={() => openTab({ type: "wsl", name: d.name, install: false })} className="flex items-center gap-2 rounded-xl border border-line bg-white/75 p-3 text-left hover:shadow-md">
                    <Layers size={16} className="text-mute" />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[13px] font-semibold">{d.name}{d.isDefault && <span className="ml-1.5 text-[10.5px] font-normal text-faint">default</span>}</div>
                      <div className="text-[11.5px] text-mute">WSL {d.version} · {d.state}</div>
                    </div>
                    <Play size={13} />
                  </button>
                ))}
              </div>
            ) : null}
            <div className="text-[12px] text-mute">Install from Microsoft's catalog (runs <code className="font-mono">wsl --install -d …</code> in a terminal so you see every step):</div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {distros.filter((d) => d.wslName).map((d) => (
                <Button key={d.id} size="sm" onClick={() => openTab({ type: "wsl", name: d.wslName!, install: true })}>
                  <DistroBadge id={d.id} size={16} /> {d.name}
                </Button>
              ))}
            </div>
          </Section>
        )}
      </div>
    </div>
  );
}
