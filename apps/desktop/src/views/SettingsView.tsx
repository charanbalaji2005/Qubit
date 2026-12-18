import { KeyRound, ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { ViewHeader } from "../components/icons";
import { Badge, Field, Input, Section, Select, Toggle } from "../components/ui";
import { api, type AppInfo, type AuditEvent, type KnownHostEntry } from "../lib/api";
import { useApp } from "../store/app";

function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-6 border-b border-line py-2.5 last:border-0">
      <div>
        <div className="text-[13px] font-medium">{label}</div>
        {hint && <div className="text-[11.5px] text-mute">{hint}</div>}
      </div>
      {children}
    </div>
  );
}

export function SettingsView() {
  const settings = useApp((s) => s.settings);
  const setSettings = useApp((s) => s.setSettings);
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [hosts, setHosts] = useState<KnownHostEntry[]>([]);
  const [audit, setAudit] = useState<AuditEvent[]>([]);

  useEffect(() => {
    api.appInfo().then(setInfo).catch(() => {});
    api.knownHosts().then(setHosts).catch(() => {});
    api.auditLog(100).then(setAudit).catch(() => {});
  }, []);

  const keyringOk = info && "Ok" in info.keyring;

  return (
    <div className="scroll-thin h-full overflow-y-auto">
      <div className="mx-auto max-w-[860px] space-y-4 p-6">
        <ViewHeader icon="settings" title="Settings" subtitle="Appearance, performance, secrets and the audit trail." />

        <Section title="Terminal">
          <Row label="Theme" hint="Light matches the app; dark is easier at night">
            <Select className="w-36" value={settings.terminalTheme} onChange={(e) => setSettings({ terminalTheme: e.target.value as "light" | "dark" })}>
              <option value="light">Light</option>
              <option value="dark">Dark</option>
            </Select>
          </Row>
          <Row label="Font size">
            <Input className="w-24" type="number" min={9} max={24} value={settings.fontSize} onChange={(e) => setSettings({ fontSize: Math.min(24, Math.max(9, Number(e.target.value) || 13)) })} />
          </Row>
          <Row label="Session banner" hint="Show a MobaXterm-style info box (OS, kernel, host, agent, tunnels) when a local terminal opens">
            <Toggle checked={settings.banner} onChange={(v) => setSettings({ banner: v })} />
          </Row>
          <Row label="Scrollback lines" hint="Applies to new terminals">
            <Input className="w-28" type="number" min={1000} max={200000} step={1000} value={settings.scrollback} onChange={(e) => setSettings({ scrollback: Number(e.target.value) || 10000 })} />
          </Row>
        </Section>

        <Section title="Performance">
          <Row label="Low-resource mode" hint="Turns off blur, animations, GPU rendering for new terminals, and slows background polling">
            <Toggle checked={settings.lowResource} onChange={(v) => setSettings({ lowResource: v })} />
          </Row>
          <Row label="Metrics refresh (seconds)" hint="How often the status bar asks the active server for CPU, memory, disk and network">
            <Input className="w-24" type="number" min={1} max={60} value={settings.metricsInterval} onChange={(e) => setSettings({ metricsInterval: Math.min(60, Math.max(1, Number(e.target.value) || 3)) })} />
          </Row>
        </Section>

        <Section title={<span className="flex items-center gap-2"><KeyRound size={15} /> Secrets</span>}>
          <Row label="System keychain" hint={keyringOk ? "Passwords and passphrases are stored here, never in Qubit's database or logs." : info ? `Unavailable: ${"Err" in info.keyring ? info.keyring.Err : ""}. Qubit will ask for passwords each time.` : ""}>
            {info && <Badge tone={keyringOk ? "ok" : "warn"}>{keyringOk ? "available" : "unavailable"}</Badge>}
          </Row>
          <Row label="Data folder" hint="Profiles, tunnels, snippets and the audit log (SQLite)">
            <code className="max-w-[420px] truncate font-mono text-[11.5px] text-mute">{info?.dataDir}</code>
          </Row>
        </Section>

        <Section title={<span className="flex items-center gap-2"><ShieldCheck size={15} /> Trusted host keys ({hosts.length})</span>}>
          <p className="mb-2 text-[11.5px] text-mute">Keys you trusted in Qubit. Keys in your OpenSSH <code className="font-mono">~/.ssh/known_hosts</code> are honoured too, read-only.</p>
          {hosts.map((h, i) => (
            <div key={i} className="flex items-center gap-3 border-b border-line py-1.5 text-[12px] last:border-0">
              <span className="w-56 truncate font-medium">{h.hosts}</span>
              <span className="w-28 text-mute">{h.algorithm}</span>
              <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-ink-2">{h.fingerprint}</span>
            </div>
          ))}
          {hosts.length === 0 && <div className="text-[12px] text-faint">None yet.</div>}
        </Section>

        <Section title="Audit log" actions={<span className="text-[11.5px] text-faint">last 100 events</span>}>
          <div className="scroll-thin max-h-72 overflow-y-auto">
            {audit.map((a) => (
              <div key={a.id} className="flex gap-3 border-b border-line py-1.5 text-[12px] last:border-0">
                <span className="w-36 shrink-0 font-mono text-[11px] text-faint">{new Date(a.at * 1000).toLocaleString()}</span>
                <span className="w-40 shrink-0 font-medium">{a.kind}</span>
                <span className="min-w-0 flex-1 truncate text-ink-2">{a.target}{a.detail ? ` — ${a.detail}` : ""}</span>
              </div>
            ))}
            {audit.length === 0 && <div className="text-[12px] text-faint">Nothing recorded yet.</div>}
          </div>
        </Section>

        <Section title="About">
          <Field label="Version"><div className="text-[13px]">Qubit {info?.version} · {info?.platform} {info?.arch}</div></Field>
        </Section>
      </div>
    </div>
  );
}
