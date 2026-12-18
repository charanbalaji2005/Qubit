import { Layers, SquareTerminal } from "lucide-react";
import { DistroBadge, PALETTE, ViewHeader } from "../components/icons";
import { Button, Empty, Section } from "../components/ui";
import { useRuntime } from "../lib/runtime";
import { useApp } from "../store/app";

export function LocalView() {
  const shells = useApp((s) => s.shells);
  const { openTab, setView } = useApp.getState();
  const runtime = useRuntime();
  const wsl = runtime?.wsl?.distros ?? [];
  const row = "flex h-[28px] w-full items-center gap-2 border-b border-border px-2 text-left last:border-0 hover:bg-raised";
  return (
    <div className="scroll-thin h-full overflow-y-auto">
      <div className="mx-auto max-w-[980px] space-y-4 p-5">
        <ViewHeader
          icon="local"
          title="Local terminals"
          subtitle="Shells on this computer, and Linux running locally — offline, no cloud account."
          actions={<Button icon={<Layers size={13} />} onClick={() => setView("linux")}>Linux environments…</Button>}
        />
        <Section title="Shells">
          {shells.length === 0 ? (
            <Empty icon={<SquareTerminal size={22} />} title="No shells detected" />
          ) : (
            <div className="rounded-[2px] border border-border bg-bg">
              {shells.map((s) => (
                <button key={s.id} className={row} onClick={() => openTab({ type: "local", shellId: s.id })}>
                  <SquareTerminal size={14} color={PALETTE.slate} />
                  <span className="font-medium">{s.name}</span>
                  {s.isDefault && <span className="text-[11px] text-muted">(default)</span>}
                  <span className="ml-auto truncate font-mono text-[11px] text-muted">{s.program} {s.args.join(" ")}</span>
                </button>
              ))}
            </div>
          )}
        </Section>
        {wsl.length > 0 && (
          <Section title="WSL distributions">
            <div className="rounded-[2px] border border-border bg-bg">
              {wsl.map((d) => (
                <button key={d.name} className={row} onClick={() => openTab({ type: "wsl", name: d.name, install: false })}>
                  <DistroBadge id={d.name.toLowerCase().split(/[-_ ]/)[0]} size={14} />
                  <span className="font-medium">{d.name}</span>
                  {d.isDefault && <span className="text-[11px] text-muted">(default)</span>}
                  <span className="ml-auto text-[11px] text-muted">WSL {d.version} · {d.state}</span>
                </button>
              ))}
            </div>
          </Section>
        )}
      </div>
    </div>
  );
}
