// "Configuration" dialog: tabbed settings with group boxes.
import { useEffect, useState } from "react";
import { AppIcon } from "../components/icons";
import { Badge, Button, Check, Input, Modal, Section, Select, Tabs } from "../components/ui";
import { TelemetrySetting } from "../components/TelemetryConsent";
import { api, type AppInfo, type AuditEvent, type KnownHostEntry } from "../lib/api";
import { DEFAULT_SETTINGS, useApp } from "../store/app";

type Tab = "general" | "terminal" | "ssh" | "audit";

function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-6 py-1.5">
      <div className="min-w-0">
        <div className="text-[12px] text-fg">{label}</div>
        {hint && <div className="text-[11px] leading-snug text-muted">{hint}</div>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

export function SettingsDialog() {
  const open = useApp((s) => s.settingsOpen);
  const settings = useApp((s) => s.settings);
  const { setSettings, setSettingsOpen } = useApp.getState();
  const [tab, setTab] = useState<Tab>("general");
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [hosts, setHosts] = useState<KnownHostEntry[]>([]);
  const [audit, setAudit] = useState<AuditEvent[]>([]);

  useEffect(() => {
    if (!open) return;
    api.appInfo().then(setInfo).catch(() => {});
    api.knownHosts().then(setHosts).catch(() => {});
    api.auditLog(100).then(setAudit).catch(() => {});
  }, [open]);

  if (!open) return null;
  const keyringOk = info && "Ok" in info.keyring;
  const close = () => setSettingsOpen(false);

  return (
    <Modal
      open
      onOpenChange={(o) => !o && close()}
      title="Qubit Configuration"
      icon={<AppIcon id="settings" size={14} />}
      width={720}
      footer={
        <>
          <Button className="mr-auto" onClick={() => setSettings({ ...DEFAULT_SETTINGS, sidebar: settings.sidebar })} title="Restore the default appearance and performance settings">
            Restore defaults
          </Button>
          <Button variant="primary" onClick={close}>OK</Button>
        </>
      }
    >
      <Tabs<Tab>
        value={tab}
        onChange={setTab}
        className="-mx-4 -mt-3 mb-3 bg-chrome px-3 pt-2"
        items={[
          { id: "general", label: "General", icon: <AppIcon id="settings" size={13} /> },
          { id: "terminal", label: "Terminal", icon: <AppIcon id="local" size={13} /> },
          { id: "ssh", label: "SSH", icon: <AppIcon id="servers" size={13} /> },
          { id: "audit", label: "Audit log", icon: <AppIcon id="macros" size={13} /> },
        ]}
      />
      <div className="min-h-[340px] space-y-3">
        {tab === "general" && (
          <>
            <Section title="Interface">
              <Row label="Show the toolbar"><Check checked={settings.toolbar} onChange={(v) => setSettings({ toolbar: v })} ariaLabel="Show the toolbar" /></Row>
              <Row label="Show the side panel"><Check checked={settings.sidebar} onChange={(v) => setSettings({ sidebar: v })} ariaLabel="Show the side panel" /></Row>
              <Row label="Open the SFTP browser after SSH login" hint="Switches the side panel to the remote file browser of the new session">
                <Check checked={settings.followSftp} onChange={(v) => setSettings({ followSftp: v })} ariaLabel="Open the SFTP browser after SSH login" />
              </Row>
              <Row label="Confirm before closing running sessions" hint="Ask before a tab or the window is closed while its sessions are still running">
                <Check checked={settings.confirmClose} onChange={(v) => setSettings({ confirmClose: v })} ariaLabel="Confirm before closing running sessions" />
              </Row>
            </Section>
            <Section title="Performance">
              <Row label="Low-resource mode" hint="Turns off animations and GPU rendering for new terminals, and slows background polling">
                <Check checked={settings.lowResource} onChange={(v) => setSettings({ lowResource: v })} ariaLabel="Low-resource mode" />
              </Row>
              <Row label="Metrics refresh (seconds)" hint="How often the status bar reads CPU, memory, disk and network from the active session">
                <Input className="!w-20" type="number" min={1} max={60} value={settings.metricsInterval} onChange={(e) => setSettings({ metricsInterval: Math.min(60, Math.max(1, Number(e.target.value) || 3)) })} />
              </Row>
            </Section>
            <Section title="Privacy">
              <TelemetrySetting />
            </Section>
            <Section title="About">
              <Row label="Version"><span className="text-[12px] text-fg-2">Qubit {info?.version ?? "—"} · {info?.platform} {info?.arch}</span></Row>
              <Row label="Data folder" hint="Sessions, tunnels, macros and the audit log (SQLite)">
                <code className="block max-w-[380px] truncate font-mono text-[11px] text-fg-2" title={info?.dataDir}>{info?.dataDir}</code>
              </Row>
            </Section>
          </>
        )}

        {tab === "terminal" && (
          <>
            <Section title="Appearance">
              <Row label="Color scheme">
                <Select className="!w-32" value={settings.terminalTheme} onChange={(e) => setSettings({ terminalTheme: e.target.value as "light" | "dark" })}>
                  <option value="dark">Dark</option>
                  <option value="light">Light</option>
                </Select>
              </Row>
              <Row label="Font size">
                <Input className="!w-20" type="number" min={9} max={24} value={settings.fontSize} onChange={(e) => setSettings({ fontSize: Math.min(24, Math.max(9, Number(e.target.value) || 13)) })} />
              </Row>
            </Section>
            <Section title="Behaviour">
              <Row label="Session banner" hint="Show system information (shell, OS, user, SSH agent, tunnels, X display) when a local or WSL terminal opens">
                <Check checked={settings.banner} onChange={(v) => setSettings({ banner: v })} ariaLabel="Session banner" />
              </Row>
              <Row label="Scrollback lines" hint="Applies to new terminals">
                <Input className="!w-24" type="number" min={1000} max={200000} step={1000} value={settings.scrollback} onChange={(e) => setSettings({ scrollback: Number(e.target.value) || 10000 })} />
              </Row>
            </Section>
            <p className="text-[11.5px] text-muted">Selecting text copies it. Right-click pastes. Multi-line pastes into production servers ask for confirmation first.</p>
          </>
        )}

        {tab === "ssh" && (
          <>
            <Section title="Secrets">
              <Row
                label="System keychain"
                hint={keyringOk ? "Passwords and passphrases are stored here, never in Qubit's database or logs." : info ? `Unavailable: ${"Err" in info.keyring ? info.keyring.Err : ""}. Qubit will ask for passwords each time.` : undefined}
              >
                {info && <Badge tone={keyringOk ? "ok" : "warn"}>{keyringOk ? "available" : "unavailable"}</Badge>}
              </Row>
            </Section>
            <Section title={`Trusted host keys (${hosts.length})`}>
              <p className="mb-2 text-[11.5px] text-muted">Keys you trusted in Qubit. Keys in your OpenSSH <code className="font-mono">~/.ssh/known_hosts</code> are honoured too, read-only.</p>
              <div className="scroll-thin max-h-56 overflow-y-auto rounded-[2px] border border-border bg-bg">
                <table className="w-full text-[11.5px]">
                  <thead className="sticky top-0 bg-chrome text-left text-muted">
                    <tr><th className="px-2 py-1 font-normal">Host</th><th className="px-2 py-1 font-normal">Algorithm</th><th className="px-2 py-1 font-normal">Fingerprint</th></tr>
                  </thead>
                  <tbody>
                    {hosts.map((h, i) => (
                      <tr key={i} className="border-t border-border">
                        <td className="max-w-[180px] truncate px-2 py-1">{h.hosts}</td>
                        <td className="px-2 py-1 text-fg-2">{h.algorithm}</td>
                        <td className="max-w-0 truncate px-2 py-1 font-mono text-[11px] text-fg-2" title={h.fingerprint}>{h.fingerprint}</td>
                      </tr>
                    ))}
                    {hosts.length === 0 && <tr><td colSpan={3} className="px-2 py-2 text-muted">None yet.</td></tr>}
                  </tbody>
                </table>
              </div>
            </Section>
          </>
        )}

        {tab === "audit" && (
          <Section title="Audit log (last 100 events)">
            <div className="scroll-thin max-h-[330px] overflow-y-auto rounded-[2px] border border-border bg-bg">
              <table className="w-full text-[11.5px]">
                <thead className="sticky top-0 bg-chrome text-left text-muted">
                  <tr><th className="px-2 py-1 font-normal">Time</th><th className="px-2 py-1 font-normal">Event</th><th className="px-2 py-1 font-normal">Target</th></tr>
                </thead>
                <tbody>
                  {audit.map((a) => (
                    <tr key={a.id} className="border-t border-border">
                      <td className="whitespace-nowrap px-2 py-1 font-mono text-[11px] text-muted">{new Date(a.at * 1000).toLocaleString()}</td>
                      <td className="whitespace-nowrap px-2 py-1">{a.kind}</td>
                      <td className="max-w-0 truncate px-2 py-1 text-fg-2" title={`${a.target}${a.detail ? ` — ${a.detail}` : ""}`}>{a.target}{a.detail ? ` — ${a.detail}` : ""}</td>
                    </tr>
                  ))}
                  {audit.length === 0 && <tr><td colSpan={3} className="px-2 py-2 text-muted">Nothing recorded yet.</td></tr>}
                </tbody>
              </table>
            </div>
          </Section>
        )}
      </div>
    </Modal>
  );
}
