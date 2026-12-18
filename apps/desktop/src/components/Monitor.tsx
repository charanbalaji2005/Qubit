// Resource monitor for the side panel: live values for the active session
// (remote server over SSH, or this computer). Never estimates missing values.
import { useActivePane } from "../store/app";
import { describeMetrics, useMetrics, type MetricPoint } from "./Chrome";
import { PALETTE } from "./icons";

function Spark({ points, pick, color }: { points: MetricPoint[]; pick: (p: MetricPoint) => number | null; color: string }) {
  const vals = points.map(pick);
  const real = vals.filter((v): v is number => v != null);
  const w = 100;
  const h = 28;
  if (real.length < 2) return <div className="h-7 border border-border bg-bg" />;
  const top = Math.max(100, ...real) || 1;
  const step = w / Math.max(1, vals.length - 1);
  const d = vals
    .map((v, i) => (v == null ? null : `${(i * step).toFixed(1)},${(h - (v / top) * (h - 2) - 1).toFixed(1)}`))
    .filter(Boolean)
    .map((p, i) => (i === 0 ? `M${p}` : `L${p}`))
    .join(" ");
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="h-7 w-full border border-border bg-bg" preserveAspectRatio="none" aria-hidden>
      {[0.25, 0.5, 0.75].map((y) => <line key={y} x1="0" x2={w} y1={h * y} y2={h * y} stroke="#2e2e30" strokeWidth="1" vectorEffect="non-scaling-stroke" />)}
      <path d={d} fill="none" stroke={color} strokeWidth="1.5" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function Meter({ ratio, color }: { ratio: number | null; color: string }) {
  return (
    <div className="h-[6px] border border-border bg-bg">
      <div className="h-full transition-[width] duration-500" style={{ width: `${Math.min(100, Math.max(0, (ratio ?? 0) * 100))}%`, background: color }} />
    </div>
  );
}

function Row({ label, value, children }: { label: string; value: string; children?: React.ReactNode }) {
  return (
    <div className="space-y-1 border-b border-border px-2.5 py-2 last:border-0">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-[11.5px] text-muted">{label}</span>
        <span className="truncate text-[12px] tabular-nums" title={value}>{value}</span>
      </div>
      {children}
    </div>
  );
}

export function MonitorPanel() {
  const pane = useActivePane();
  const metrics = useMetrics((s) => s.metrics);
  const history = useMetrics((s) => s.history);
  const error = useMetrics((s) => s.error);
  const d = describeMetrics(metrics);
  const target = metrics?.kind === "ssh" ? pane?.title ?? "server" : "This computer";
  const pct = (v: number | null) => (v == null ? "—" : `${Math.round(v)}%`);

  return (
    <div className="flex flex-col">
      <div className="border-b border-border px-2.5 py-2">
        <div className="truncate text-[12px] font-semibold">{target}</div>
        <div className="truncate text-[11px] text-muted">{d.os ?? (metrics ? "Unknown OS" : "Waiting for data…")}{d.kernel ? ` · ${d.kernel}` : ""}</div>
      </div>
      {pane?.spec.type === "ssh" && metrics?.kind !== "ssh" && (
        <div className="border-b border-border px-2.5 py-1.5 text-[11.5px] text-muted">
          {pane.status === "connecting" ? "Connecting…" : "Not connected"} — server metrics appear once {pane.title} is connected. Showing this computer.
        </div>
      )}
      {error && <div className="border-b border-border px-2.5 py-1.5 text-[11.5px] text-bad">{error}</div>}
      <Row label={`CPU${d.cpuCount ? ` (${d.cpuCount} cores)` : ""}`} value={pct(d.cpu)}>
        <Spark points={history} pick={(p) => p.cpu} color={PALETTE.blue} />
      </Row>
      <Row label="Memory" value={d.memText}>
        <Meter ratio={d.memRatio} color={PALETTE.green} />
      </Row>
      {d.swapText && <Row label="Swap" value={d.swapText} />}
      <Row label="Disk" value={d.diskText}>
        <Meter ratio={d.diskRatio} color={PALETTE.yellow} />
      </Row>
      <Row label="Network" value={`↑ ${d.up}   ↓ ${d.down}`}>
        <Spark points={history} pick={(p) => (p.rx == null ? null : (p.rx / Math.max(1, ...history.map((h) => h.rx ?? 0))) * 100)} color={PALETTE.teal} />
      </Row>
      {d.load && <Row label="Load average" value={d.load} />}
      {d.gpus.map((g, i) => (
        <Row key={i} label={g.name || `GPU ${i}`} value={pct(g.util)}>
          <Meter ratio={g.util == null ? null : g.util / 100} color={PALETTE.violet} />
        </Row>
      ))}
      {d.rtt && <Row label="SSH round-trip" value={d.rtt} />}
      {d.uptime && <Row label="Uptime" value={d.uptime} />}
    </div>
  );
}
