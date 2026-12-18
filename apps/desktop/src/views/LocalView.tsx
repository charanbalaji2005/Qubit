import { Layers, Terminal } from "lucide-react";
import { DistroBadge, IconTile, ViewHeader } from "../components/icons";
import { useRuntime } from "../components/RightPanel";
import { Button } from "../components/ui";
import { useApp } from "../store/app";

const SHELL_TONE: Record<string, Parameters<typeof IconTile>[0]["tone"]> = {
  pwsh: "blue", powerShell: "blue", cmd: "slate", gitBash: "orange", bash: "ink", zsh: "violet", fish: "teal", nushell: "green", sh: "slate",
};

export function LocalView() {
  const shells = useApp((s) => s.shells);
  const { openTab, setView } = useApp.getState();
  const runtime = useRuntime();
  return (
    <div className="scroll-thin h-full overflow-y-auto">
      <div className="mx-auto max-w-[980px] p-7">
        <ViewHeader icon="local" title="Local Terminals" subtitle="Shells on this computer and Linux running locally — free, offline, no cloud." actions={<Button variant="primary" icon={<Layers size={15} />} onClick={() => setView("linux")}>Install / Manage Linux</Button>} />
        <div className="grid grid-cols-3 gap-3">
          {shells.map((s, i) => (
            <button key={s.id} style={{ animationDelay: `${i * 40}ms` }} onClick={() => openTab({ type: "local", shellId: s.id })} className="q-hover q-fade-up glass flex items-center gap-3 rounded-2xl p-4 text-left transition-all hover:-translate-y-0.5">
              <IconTile icon={Terminal} tone={SHELL_TONE[s.kind] ?? "ink"} size={40} />
              <span className="min-w-0">
                <span className="block text-[14px] font-semibold">{s.name}{s.isDefault && <span className="ml-1.5 text-[11px] font-normal text-faint">default</span>}</span>
                <span className="block truncate font-mono text-[11px] text-mute">{s.program} {s.args.join(" ")}</span>
              </span>
            </button>
          ))}
          {runtime?.wsl?.distros.map((d) => (
            <button key={d.name} onClick={() => openTab({ type: "wsl", name: d.name, install: false })} className="q-hover glass flex items-center gap-3 rounded-2xl p-4 text-left hover:-translate-y-0.5">
              <DistroBadge id={d.name.toLowerCase().split(/[-_ ]/)[0]} size={40} />
              <span>
                <span className="block text-[14px] font-semibold">{d.name}</span>
                <span className="block text-[11.5px] text-mute">WSL {d.version} · {d.state}</span>
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
