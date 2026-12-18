import { ask } from "@tauri-apps/plugin-dialog";
import { Cloud, Copy, Download, Pencil, Plus, Server, Stethoscope, Trash2, Zap } from "lucide-react";
import { Fragment, useState } from "react";
import { DoctorSteps } from "../components/ConnectionDialog";
import { DistroBadge, distroFromOs, ViewHeader } from "../components/icons";
import { Badge, Button, Empty, Modal, Section } from "../components/ui";
import { api, errorMessage, newProfile, type ConnectionProfile, type DoctorStep, type SshConfigHost } from "../lib/api";
import { ago } from "../lib/format";
import { useApp } from "../store/app";

const AUTH_LABEL = { password: "Password", privateKey: "Key", agent: "Agent", keyboardInteractive: "MFA" } as const;
const ENV_TONE = { none: "neutral", production: "bad", staging: "warn", development: "info", research: "neutral" } as const;

const PROVIDERS = ["AWS", "Azure", "Google Cloud", "Oracle Cloud", "DigitalOcean", "Hetzner", "Vultr", "Linode", "OVHcloud", "Contabo", "Hostinger", "Scaleway", "UpCloud", "Proxmox", "OpenStack"];

export function ServersView() {
  const connections = useApp((s) => s.connections);
  const panes = useApp((s) => s.panes);
  const { editConnection, openTab, toast, refreshConnections } = useApp.getState();
  const [doctor, setDoctor] = useState<{ id: string; steps: DoctorStep[] | null } | null>(null);
  const [importing, setImporting] = useState<SshConfigHost[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());

  const open = new Set(Object.values(panes).filter((p) => p.status === "open" && p.spec.type === "ssh").map((p) => (p.spec.type === "ssh" ? p.spec.profile.id : "")));

  const runDoctor = async (c: ConnectionProfile) => {
    setDoctor({ id: c.id, steps: null });
    try {
      setDoctor({ id: c.id, steps: await api.doctor(c.host, c.port) });
    } catch (e) {
      toast("error", errorMessage(e));
      setDoctor(null);
    }
  };

  const startImport = async () => {
    try {
      const hosts = await api.sshConfigPreview();
      const existing = new Set(connections.map((c) => c.name));
      setImporting(hosts);
      setPicked(new Set(hosts.filter((h) => !existing.has(h.alias)).map((h) => h.alias)));
    } catch (e) {
      toast("error", errorMessage(e));
    }
  };

  return (
    <div className="scroll-thin h-full overflow-y-auto">
      <div className="mx-auto max-w-[1100px] space-y-4 p-5">
        <ViewHeader
          icon="servers"
          title="Servers"
          subtitle="Every SSH host you use, from any provider. Secrets live in your OS keychain."
          actions={
            <>
              <Button icon={<Download size={13} />} onClick={startImport}>Import ~/.ssh/config…</Button>
              <Button variant="primary" icon={<Plus size={13} />} onClick={() => editConnection(newProfile())}>New SSH session…</Button>
            </>
          }
        />

        <Section title={`Connections (${connections.length})`}>
          {connections.length === 0 ? (
            <Empty icon={<Server size={18} />} title="No servers yet">Add a VPS by IP or hostname, or import the hosts you already have in ~/.ssh/config.</Empty>
          ) : (
            <table className="w-full text-[12px]">
              <thead>
                <tr className="border-b border-border text-left text-[11.5px] text-muted">
                  <th className="py-1 pr-3 font-normal">Name</th>
                  <th className="py-1 pr-3 font-normal">Address</th>
                  <th className="py-1 pr-3 font-normal">Auth</th>
                  <th className="py-1 pr-3 font-normal">Label</th>
                  <th className="py-1 pr-3 font-normal">Last used</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {connections.map((c) => {
                  const jump = c.jumpId ? connections.find((x) => x.id === c.jumpId) : null;
                  return (
                    <Fragment key={c.id}>
                      <tr className="group border-b border-border hover:bg-raised">
                        <td className="py-1.5 pr-3">
                          <div className="flex items-center gap-2">
                            <span className="relative">
                              <DistroBadge id={distroFromOs(Object.values(panes).find((p) => p.spec.type === "ssh" && p.spec.profile.id === c.id && p.os)?.os) ?? "linux"} size={16} />
                              {open.has(c.id) && <span className="absolute -bottom-0.5 -right-0.5 h-[7px] w-[7px] rounded-full bg-ok ring-1 ring-bg" />}
                            </span>
                            <span className="font-medium">{c.name}</span>
                            {c.folder && <span className="text-[11px] text-faint">{c.folder}</span>}
                          </div>
                        </td>
                        <td className="py-1.5 pr-3 font-mono text-[11.5px] text-fg-2">
                          {c.username}@{c.host}{c.port !== 22 ? `:${c.port}` : ""}
                          {jump && <span className="ml-1.5 text-faint">via {jump.name}</span>}
                        </td>
                        <td className="py-1.5 pr-3 text-fg-2">{AUTH_LABEL[c.auth]}{c.hasSecret && <span className="ml-1 text-[10.5px] text-faint">· saved</span>}</td>
                        <td className="py-1.5 pr-3">{c.env !== "none" ? <Badge tone={ENV_TONE[c.env]}>{c.env}</Badge> : <span className="text-faint">—</span>}</td>
                        <td className="py-1.5 pr-3 text-muted">{ago(c.lastUsedAt)}</td>
                        <td className="py-1.5 text-right">
                          <div className="flex justify-end gap-1 opacity-70 group-hover:opacity-100">
                            <Button size="sm" variant="ghost" icon={<Stethoscope size={13} />} onClick={() => runDoctor(c)}>Test</Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              icon={<Copy size={13} />}
                              onClick={async () => {
                                await navigator.clipboard.writeText(await api.sshCommand(c.id));
                                toast("success", "Copied ssh command (no secrets)");
                              }}
                            >
                              ssh
                            </Button>
                            <Button size="sm" variant="ghost" icon={<Pencil size={13} />} onClick={() => editConnection(c)} aria-label="Edit" />
                            <Button
                              size="sm"
                              variant="ghost"
                              icon={<Trash2 size={13} />}
                              aria-label="Delete"
                              onClick={async () => {
                                if (await ask(`Delete "${c.name}"?`, { title: "Delete connection", kind: "warning", okLabel: "Delete" })) {
                                  await api.deleteConnection(c.id).catch((e) => toast("error", errorMessage(e)));
                                  refreshConnections();
                                }
                              }}
                            />
                            <Button size="sm" variant="primary" icon={<Zap size={13} />} onClick={() => openTab({ type: "ssh", profile: c })}>Connect</Button>
                          </div>
                        </td>
                      </tr>
                      {doctor?.id === c.id && (
                        <tr>
                          <td colSpan={6} className="pb-3">
                            <DoctorSteps steps={doctor.steps} running={!doctor.steps} />
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          )}
        </Section>

        <Section title={<span className="flex items-center gap-1.5"><Cloud size={14} className="text-[#a87ff0]" /> Cloud accounts</span>} actions={<Badge tone="info">Planned</Badge>}>
          <p className="text-[12px] text-muted">
            Creating, resizing and deleting instances through provider APIs (with cost estimates and confirmation before anything billable) is planned for the next milestone.
            Until then, servers from every provider below work today over SSH: paste the IP your provider gives you into <b className="font-semibold text-fg">New SSH session</b>.
          </p>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {PROVIDERS.map((p) => (
              <span key={p} className="rounded-[2px] border border-border bg-bg px-1.5 py-0.5 text-[11.5px] text-fg-2">{p}</span>
            ))}
          </div>
        </Section>
      </div>

      {importing && (
        <Modal
          open
          onOpenChange={(o) => !o && setImporting(null)}
          title="Import from ~/.ssh/config"
          description="Host, HostName, User, Port, IdentityFile and ProxyJump are imported. Wildcard blocks are skipped."
          width={620}
          footer={
            <>
              <Button variant="ghost" onClick={() => setImporting(null)}>Cancel</Button>
              <Button
                variant="primary"
                disabled={picked.size === 0}
                onClick={async () => {
                  try {
                    const n = await api.sshConfigImport([...picked]);
                    toast("success", `Imported ${n} host${n === 1 ? "" : "s"}`);
                    setImporting(null);
                    refreshConnections();
                  } catch (e) {
                    toast("error", errorMessage(e));
                  }
                }}
              >
                Import {picked.size}
              </Button>
            </>
          }
        >
          {importing.length === 0 ? (
            <div className="py-6 text-center text-[12px] text-muted">No concrete Host entries found.</div>
          ) : (
            <div className="divide-y divide-border">
              {importing.map((h) => (
                <label key={h.alias} className="flex items-center gap-3 py-2 text-[12px]">
                  <input
                    type="checkbox"
                    checked={picked.has(h.alias)}
                    onChange={(e) => {
                      const n = new Set(picked);
                      if (e.target.checked) n.add(h.alias);
                      else n.delete(h.alias);
                      setPicked(n);
                    }}
                  />
                  <span className="w-40 truncate font-medium">{h.alias}</span>
                  <span className="flex-1 truncate font-mono text-[11.5px] text-muted">
                    {h.user ? `${h.user}@` : ""}{h.hostName ?? h.alias}{h.port ? `:${h.port}` : ""}
                    {h.proxyJump ? ` via ${h.proxyJump}` : ""}
                  </span>
                  {h.identityFile && <Badge>key</Badge>}
                </label>
              ))}
            </div>
          )}
        </Modal>
      )}
    </div>
  );
}
