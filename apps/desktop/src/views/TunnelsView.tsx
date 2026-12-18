import { AlertTriangle, Pencil, Play, Plus, Square, Trash2, Waypoints } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { ViewHeader } from "../components/icons";
import { Badge, Button, Empty, Field, Input, Modal, Section, Select } from "../components/ui";
import { api, errorMessage, type TunnelSpec, type TunnelView } from "../lib/api";
import { bytes } from "../lib/format";
import { useApp } from "../store/app";

const blank = (connectionId: string): TunnelSpec => ({
  id: "",
  name: "",
  connectionId,
  kind: "local",
  bindHost: "127.0.0.1",
  bindPort: 15432,
  destHost: "127.0.0.1",
  destPort: 5432,
  autoStart: false,
});

export function TunnelsView({ embedded = false }: { embedded?: boolean }) {
  const connections = useApp((s) => s.connections);
  const toast = useApp((s) => s.toast);
  const [list, setList] = useState<TunnelView[]>([]);
  const [draft, setDraft] = useState<TunnelSpec | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [needPw, setNeedPw] = useState<{ id: string; label: string } | null>(null);
  const [pw, setPw] = useState("");

  const load = useCallback(() => api.tunnels().then(setList).catch((e) => toast("error", errorMessage(e))), [toast]);
  useEffect(() => {
    load();
    const t = window.setInterval(load, 2000);
    return () => window.clearInterval(t);
  }, [load]);

  const start = async (id: string, password?: string) => {
    setBusy(id);
    try {
      await api.startTunnel(id, password ? { password } : undefined);
      setNeedPw(null);
      setPw("");
      load();
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code === "needsPassword" || code === "auth") {
        const t = list.find((x) => x.id === id);
        setNeedPw({ id, label: connections.find((c) => c.id === t?.connectionId)?.name ?? "server" });
        if (code === "auth") toast("error", errorMessage(e));
      } else if (code === "hostKeyUnknown") {
        toast("error", "Connect to this server once in a terminal to verify its host key, then start the tunnel.");
      } else toast("error", errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const describe = (t: TunnelSpec) =>
    t.kind === "local" ? `${t.bindHost}:${t.bindPort} → ${t.destHost}:${t.destPort}` : `SOCKS5 on ${t.bindHost}:${t.bindPort}`;

  const newBtn = <Button variant="primary" icon={<Plus size={14} />} disabled={connections.length === 0} onClick={() => setDraft(blank(connections[0]?.id ?? ""))}>New tunnel</Button>;
  return (
    <div className={embedded ? "" : "scroll-thin h-full overflow-y-auto"}>
      <div className={embedded ? "space-y-4" : "mx-auto max-w-[1100px] space-y-4 p-7"}>
        {embedded ? (
          <div className="flex items-center justify-between">
            <p className="text-[13px] text-mute">Reach private services through SSH. Listeners bind to this computer only unless you choose otherwise.</p>
            {newBtn}
          </div>
        ) : (
          <ViewHeader icon="tunnels" title="Tunnels" subtitle="Reach private services through SSH. Listeners bind to this computer only unless you choose otherwise." actions={newBtn} />
        )}
        <Section title={`Saved tunnels (${list.length})`}>
          {list.length === 0 ? (
            <Empty icon={<Waypoints size={18} />} title="No tunnels">
              {connections.length === 0 ? "Save a server first, then forward ports through it." : "Forward a remote database to localhost, or run a SOCKS proxy through a server."}
            </Empty>
          ) : (
            <div className="divide-y divide-line">
              {list.map((t) => {
                const conn = connections.find((c) => c.id === t.connectionId);
                return (
                  <div key={t.id} className="flex items-center gap-4 py-3">
                    <span className={`h-2.5 w-2.5 rounded-full ${t.running ? "bg-ok shadow-[0_0_0_4px_rgba(22,163,74,0.12)]" : "bg-black/15"}`} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="text-[13px] font-semibold">{t.name || describe(t)}</span>
                        <Badge>{t.kind === "local" ? "-L local" : "-D socks"}</Badge>
                        {t.publicBind && <Badge tone="warn"><AlertTriangle size={10} /> reachable from network</Badge>}
                      </div>
                      <div className="font-mono text-[11.5px] text-mute">{describe(t)} · via {conn?.name ?? "missing server"}</div>
                    </div>
                    {t.running && t.stats && (
                      <div className="text-right font-mono text-[11px] text-mute">
                        <div>↑ {bytes(t.stats.bytesUp)} ↓ {bytes(t.stats.bytesDown)}</div>
                        <div>{t.stats.active} open · {t.stats.total} total{t.stats.errors ? ` · ${t.stats.errors} failed` : ""}</div>
                      </div>
                    )}
                    <div className="flex gap-1">
                      {t.running ? (
                        <Button size="sm" icon={<Square size={12} />} onClick={() => api.stopTunnel(t.id).then(load)}>Stop</Button>
                      ) : (
                        <Button size="sm" variant="primary" icon={<Play size={12} />} loading={busy === t.id} onClick={() => start(t.id)}>Start</Button>
                      )}
                      <Button size="sm" variant="ghost" icon={<Pencil size={12} />} disabled={t.running} onClick={() => setDraft(t)} aria-label="Edit" />
                      <Button size="sm" variant="ghost" icon={<Trash2 size={12} />} onClick={() => api.deleteTunnel(t.id).then(load)} aria-label="Delete" />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Section>
      </div>

      {draft && (
        <Modal
          open
          onOpenChange={(o) => !o && setDraft(null)}
          title={draft.id ? "Edit tunnel" : "New tunnel"}
          width={560}
          footer={
            <>
              <Button variant="ghost" onClick={() => setDraft(null)}>Cancel</Button>
              <Button
                variant="primary"
                onClick={async () => {
                  try {
                    await api.saveTunnel(draft);
                    setDraft(null);
                    load();
                  } catch (e) {
                    toast("error", errorMessage(e));
                  }
                }}
              >
                Save
              </Button>
            </>
          }
        >
          <div className="grid grid-cols-6 gap-3">
            <Field label="Name" className="col-span-3"><Input value={draft.name} placeholder="Postgres on db-1" onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></Field>
            <Field label="Through server" className="col-span-3">
              <Select value={draft.connectionId} onChange={(e) => setDraft({ ...draft, connectionId: e.target.value })}>
                {connections.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </Select>
            </Field>
            <div className="col-span-6 grid grid-cols-2 gap-1 rounded-lg bg-black/[0.04] p-1">
              {(["local", "dynamic"] as const).map((k) => (
                <button key={k} onClick={() => setDraft({ ...draft, kind: k })} className={`h-7 rounded-md text-[12px] font-medium ${draft.kind === k ? "bg-white shadow-sm" : "text-mute"}`}>
                  {k === "local" ? "Local forward (-L)" : "SOCKS proxy (-D)"}
                </button>
              ))}
            </div>
            <Field label="Listen on" className="col-span-3" hint={draft.bindHost !== "127.0.0.1" && draft.bindHost !== "::1" && draft.bindHost !== "localhost" ? <span className="text-warn">Other machines on your network can use this tunnel.</span> : "This computer only"}>
              <Input value={draft.bindHost} onChange={(e) => setDraft({ ...draft, bindHost: e.target.value })} />
            </Field>
            <Field label="Local port" className="col-span-3"><Input type="number" min={1} max={65535} value={draft.bindPort} onChange={(e) => setDraft({ ...draft, bindPort: Number(e.target.value) })} /></Field>
            {draft.kind === "local" && (
              <>
                <Field label="Destination host (as seen from the server)" className="col-span-4"><Input value={draft.destHost ?? ""} onChange={(e) => setDraft({ ...draft, destHost: e.target.value })} /></Field>
                <Field label="Destination port" className="col-span-2"><Input type="number" min={1} max={65535} value={draft.destPort ?? ""} onChange={(e) => setDraft({ ...draft, destPort: Number(e.target.value) })} /></Field>
              </>
            )}
          </div>
        </Modal>
      )}

      {needPw && (
        <Modal
          open
          onOpenChange={(o) => !o && setNeedPw(null)}
          title={`Password for ${needPw.label}`}
          width={400}
          footer={<Button variant="primary" onClick={() => start(needPw.id, pw)}>Start tunnel</Button>}
        >
          <form onSubmit={(e) => { e.preventDefault(); start(needPw.id, pw); }}>
            <Input autoFocus type="password" value={pw} onChange={(e) => setPw(e.target.value)} />
          </form>
        </Modal>
      )}
    </div>
  );
}
