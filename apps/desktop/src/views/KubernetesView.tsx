import clsx from "clsx";
import { ArrowRightLeft, FileCode2, FileText, Info, Plus, RefreshCw, RotateCw, Scaling, Search, Ship, SquareTerminal, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LiveDot, PALETTE } from "../components/icons";
import { Button, Check, Empty, Field, Input, Modal, Select, Tabs } from "../components/ui";
import { errorMessage } from "../lib/api";
import { CLUSTER_SCOPED, FORWARDABLE, KUBE_KINDS, RESTARTABLE, SCALABLE, cell, devops, type KubeConfig, type KubeRow, type PortForward } from "../lib/devops";
import { useApp } from "../store/app";

type DetailTab = "describe" | "yaml" | "logs";

const SAMPLE = `apiVersion: apps/v1
kind: Deployment
metadata:
  name: hello
spec:
  replicas: 2
  selector:
    matchLabels: { app: hello }
  template:
    metadata:
      labels: { app: hello }
    spec:
      containers:
        - name: web
          image: nginx:alpine
          ports: [{ containerPort: 80 }]
`;

export function KubernetesView() {
  const toast = useApp((s) => s.toast);
  const openTab = useApp((s) => s.openTab);
  const [config, setConfig] = useState<KubeConfig | null>(null);
  const [configError, setConfigError] = useState<string | null>(null);
  const [context, setContext] = useState<string>("");
  const [namespaces, setNamespaces] = useState<string[]>([]);
  const [namespace, setNamespace] = useState<string>("");
  const [kind, setKind] = useState("pods");
  const [rows, setRows] = useState<KubeRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [selected, setSelected] = useState<KubeRow | null>(null);
  const [forwards, setForwards] = useState<PortForward[]>([]);
  const [dialog, setDialog] = useState<null | "apply" | "scale" | "forward" | "delete">(null);

  const loadConfig = useCallback(async () => {
    try {
      const c = await devops.kubeConfig();
      setConfig(c);
      setConfigError(null);
      setContext((cur) => (cur && c.contexts.some((x) => x.name === cur) ? cur : c.current ?? c.contexts[0]?.name ?? ""));
    } catch (e) {
      setConfigError(errorMessage(e));
    }
  }, []);

  // Only the newest list request may update the table: switching kind,
  // namespace or context quickly must not let a slower, older reply win.
  const rowsSeq = useRef(0);
  const loadRows = useCallback(async () => {
    if (!context) return;
    const seq = ++rowsSeq.current;
    setLoading(true);
    try {
      const list = await devops.kubeList(context, CLUSTER_SCOPED.includes(kind) ? null : namespace || null, kind);
      if (seq !== rowsSeq.current) return;
      setRows(list);
      setError(null);
      setSelected((s) => (s ? list.find((r) => r.name === s.name && r.namespace === s.namespace) ?? null : null));
    } catch (e) {
      if (seq !== rowsSeq.current) return;
      setRows([]);
      setError(errorMessage(e));
    } finally {
      if (seq === rowsSeq.current) setLoading(false);
    }
  }, [context, namespace, kind]);

  const loadForwards = useCallback(() => devops.portForwards().then(setForwards).catch(() => {}), []);

  useEffect(() => {
    loadConfig();
    loadForwards();
    // kubectl port-forward exits on its own when the pod goes away; poll so
    // the status dot and the error message follow it.
    const t = window.setInterval(loadForwards, 5000);
    return () => window.clearInterval(t);
  }, [loadConfig, loadForwards]);
  // Reset the namespace only when the context changes, not when the config
  // is reloaded (Refresh must keep the namespace the user picked).
  const configRef = useRef(config);
  useEffect(() => {
    configRef.current = config;
  }, [config]);
  useEffect(() => {
    if (!context) return;
    let live = true;
    const ctx = configRef.current?.contexts.find((c) => c.name === context);
    setNamespace(ctx?.namespace ?? "");
    devops
      .kubeList(context, null, "namespaces")
      .then((n) => live && setNamespaces(n.map((r) => r.name)))
      .catch(() => live && setNamespaces([]));
    return () => {
      live = false;
    };
  }, [context]);
  useEffect(() => {
    setSelected(null);
    loadRows();
  }, [loadRows]);

  const shown = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return q ? rows.filter((r) => r.name.toLowerCase().includes(q) || (r.namespace ?? "").includes(q) || r.status.toLowerCase().includes(q)) : rows;
  }, [rows, filter]);
  const columns = useMemo(() => rows[0]?.cells.map(([k]) => k) ?? [], [rows]);
  const showNs = !CLUSTER_SCOPED.includes(kind) && !namespace;

  const act = async (what: string, fn: () => Promise<string | void>) => {
    try {
      const out = await fn();
      toast("success", typeof out === "string" && out.trim() ? out.trim().split("\n")[0] : what);
      await loadRows();
    } catch (e) {
      toast("error", errorMessage(e));
    }
  };

  if (configError || (config && config.contexts.length === 0)) {
    return (
      <div className="flex h-full items-center justify-center p-6">
        <Empty icon={<Ship size={22} />} title={configError ? "kubectl is not available" : "No Kubernetes clusters"}>
          {configError ? (
            <>Install kubectl and make sure it is on your PATH. <span className="block pt-1 font-mono text-[11px]">{configError}</span></>
          ) : (
            <>Qubit uses your kubeconfig (~/.kube/config or $KUBECONFIG). Add a cluster with your provider's CLI, or start a local one with kind, k3d, minikube or Docker Desktop, then refresh.</>
          )}
          <div className="pt-3"><Button icon={<RefreshCw size={12} />} onClick={loadConfig}>Refresh</Button></div>
        </Empty>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-[40px] shrink-0 items-center gap-2 border-b border-border bg-panel px-3">
        <Ship size={17} color={PALETTE.sky} />
        <span className="text-[13px] font-semibold">Kubernetes</span>
        <span className="mx-1 h-4 w-px bg-border" />
        <label className="text-[11.5px] text-muted" htmlFor="kube-context">Context</label>
        <Select id="kube-context" className="w-[200px]" value={context} onChange={(e) => setContext(e.target.value)}>
          {config?.contexts.map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}
        </Select>
        <label className="text-[11.5px] text-muted" htmlFor="kube-ns">Namespace</label>
        <Select id="kube-ns" className="w-[170px]" value={namespace} disabled={CLUSTER_SCOPED.includes(kind)} onChange={(e) => setNamespace(e.target.value)}>
          <option value="">All namespaces</option>
          {namespaces.map((n) => <option key={n} value={n}>{n}</option>)}
        </Select>
        <span className="flex-1" />
        <span className="truncate text-[11px] text-faint">{config?.contexts.find((c) => c.name === context)?.server}</span>
        <Button size="sm" icon={<Plus size={12} />} onClick={() => setDialog("apply")}>Apply YAML</Button>
        <Button size="sm" variant="ghost" icon={<RefreshCw size={12} className={loading ? "anim-spin" : ""} />} onClick={loadRows} title="Refresh" aria-label="Refresh" />
      </div>

      <div className="flex min-h-0 flex-1">
        <nav className="scroll-thin w-[170px] shrink-0 overflow-y-auto border-r border-border bg-panel py-1" aria-label="Resource kinds">
          {KUBE_KINDS.map((k, i) => (
            <div key={k.id}>
              {(i === 0 || KUBE_KINDS[i - 1].group !== k.group) && <div className="px-3 pb-0.5 pt-2 text-[10.5px] font-semibold uppercase tracking-wide text-faint">{k.group}</div>}
              <button type="button" onClick={() => setKind(k.id)} className={clsx("block w-full px-3 py-[3px] text-left text-[12.5px]", kind === k.id ? "bg-select text-fg" : "text-fg-2 hover:bg-hover")}>
                {k.label}
              </button>
            </div>
          ))}
        </nav>

        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex h-[34px] shrink-0 items-center gap-2 border-b border-border px-3">
            <span className="text-[12.5px] font-semibold">{KUBE_KINDS.find((k) => k.id === kind)?.label}</span>
            <span className="text-[11.5px] text-muted">{shown.length}{shown.length !== rows.length && ` of ${rows.length}`}</span>
            <span className="flex-1" />
            <div className="relative">
              <Search size={12} className="absolute left-2 top-1/2 -translate-y-1/2 text-muted" />
              <Input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter" className="h-[24px] w-[200px] pl-6" aria-label="Filter resources" />
            </div>
          </div>
          <div className="scroll-thin min-h-0 flex-1 overflow-auto">
            {error ? (
              <div className="p-4 text-[12.5px] text-bad">{error}</div>
            ) : (
              <table className="w-full text-[12px]">
                <thead className="sticky top-0 bg-chrome text-left text-[11.5px] text-muted">
                  <tr>
                    <th className="px-2 py-1 font-normal">Name</th>
                    {showNs && <th className="px-2 py-1 font-normal">Namespace</th>}
                    <th className="px-2 py-1 font-normal">Status</th>
                    {columns.map((c) => <th key={c} className="whitespace-nowrap px-2 py-1 font-normal">{c}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {shown.map((r) => (
                    <tr
                      key={`${r.namespace}/${r.name}`}
                      onClick={() => setSelected(r)}
                      className={clsx("cursor-default border-t border-border", selected?.name === r.name && selected.namespace === r.namespace ? "bg-select" : "hover:bg-raised")}
                    >
                      <td className="max-w-[340px] truncate px-2 py-1 font-medium">{r.name}</td>
                      {showNs && <td className="px-2 py-1 text-fg-2">{r.namespace}</td>}
                      <td className="whitespace-nowrap px-2 py-1">
                        <span className={clsx("flex items-center gap-1.5", r.tone === "ok" ? "text-ok" : r.tone === "bad" ? "text-bad" : r.tone === "warn" ? "text-warn" : "text-muted")}>
                          <LiveDot tone={r.tone} size={6} /> {r.status || "—"}
                        </span>
                      </td>
                      {columns.map((c) => <td key={c} className="max-w-[320px] truncate whitespace-nowrap px-2 py-1 text-fg-2" title={cell(r, c)}>{cell(r, c)}</td>)}
                    </tr>
                  ))}
                  {!loading && shown.length === 0 && (
                    <tr><td colSpan={3 + columns.length} className="px-3 py-6 text-center text-[12px] text-muted">No {KUBE_KINDS.find((k) => k.id === kind)?.label.toLowerCase()} {namespace && `in ${namespace}`}</td></tr>
                  )}
                </tbody>
              </table>
            )}
          </div>
          {forwards.length > 0 && (
            <div className="shrink-0 border-t border-border bg-panel px-3 py-1.5">
              <div className="mb-1 text-[11px] font-semibold text-muted">Port forwards</div>
              <div className="flex flex-wrap gap-1.5">
                {forwards.map((f) => (
                  <span key={f.id} className="flex items-center gap-1.5 rounded-[2px] border border-border bg-bg px-2 py-0.5 text-[11.5px]">
                    <LiveDot tone={f.running ? "ok" : "bad"} size={6} />
                    <span className="font-mono">127.0.0.1:{f.local}</span> → {f.target}:{f.remote}
                    {!f.running && <span className="text-bad">{f.message}</span>}
                    <button type="button" aria-label="Stop port forward" className="text-muted hover:text-bad" onClick={() => devops.stopPortForward(f.id).then(loadForwards)}>
                      <X size={12} />
                    </button>
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>

        {selected && (
          <ResourcePanel
            key={`${kind}/${selected.namespace}/${selected.name}`}
            context={context}
            kind={kind}
            row={selected}
            onClose={() => setSelected(null)}
            onShell={(container) => openTab({ type: "kube", context, namespace: selected.namespace ?? "default", pod: selected.name, container })}
            onScale={() => setDialog("scale")}
            onForward={() => setDialog("forward")}
            onDelete={() => setDialog("delete")}
            onRestart={() => act(`Restarted ${selected.name}`, () => devops.kubeRestart(context, selected.namespace ?? "default", kind, selected.name))}
          />
        )}
      </div>

      {dialog === "apply" && <ApplyDialog context={context} namespace={namespace || null} onClose={() => setDialog(null)} onApplied={loadRows} />}
      {dialog === "scale" && selected && (
        <ScaleDialog
          row={selected}
          onClose={() => setDialog(null)}
          onScale={(n) => { setDialog(null); act(`Scaled ${selected.name} to ${n}`, () => devops.kubeScale(context, selected.namespace ?? "default", kind, selected.name, n)); }}
        />
      )}
      {dialog === "forward" && selected && (
        <ForwardDialog
          context={context}
          kind={kind}
          row={selected}
          onClose={() => setDialog(null)}
          onStarted={(f) => { setDialog(null); loadForwards(); toast("success", `Forwarding 127.0.0.1:${f.local} to ${f.target}:${f.remote}`); }}
        />
      )}
      {dialog === "delete" && selected && (
        <Modal
          open
          onOpenChange={(o) => !o && setDialog(null)}
          title={`Delete ${kind.replace(/s$/, "")} ${selected.name}?`}
          footer={
            <>
              <Button onClick={() => setDialog(null)}>Cancel</Button>
              <Button variant="danger" onClick={() => { setDialog(null); act(`Deleted ${selected.name}`, () => devops.kubeDelete(context, selected.namespace, kind, selected.name)); }}>Delete</Button>
            </>
          }
        >
          <p className="text-[12.5px]">
            This deletes <span className="font-mono">{selected.namespace ? `${selected.namespace}/` : ""}{selected.name}</span> from <span className="font-semibold">{context}</span>. A controller may recreate pods it owns.
          </p>
        </Modal>
      )}
    </div>
  );
}

function ResourcePanel({ context, kind, row, onClose, onShell, onScale, onForward, onDelete, onRestart }: {
  context: string;
  kind: string;
  row: KubeRow;
  onClose: () => void;
  onShell: (container: string | null) => void;
  onScale: () => void;
  onForward: () => void;
  onDelete: () => void;
  onRestart: () => void;
}) {
  const isPod = kind === "pods";
  const [tab, setTab] = useState<DetailTab>(isPod ? "logs" : "describe");
  const [text, setText] = useState("");
  const [loading, setLoading] = useState(false);
  const [container, setContainer] = useState<string | null>(row.containers[0] ?? null);
  const [previous, setPrevious] = useState(false);
  const ns = row.namespace;

  const seqRef = useRef(0);
  const load = useCallback(async () => {
    const seq = ++seqRef.current;
    setLoading(true);
    let out: string;
    try {
      if (tab === "describe") out = await devops.kubeDescribe(context, ns, kind, row.name);
      else if (tab === "yaml") out = await devops.kubeYaml(context, ns, kind, row.name);
      else out = (await devops.kubeLogs(context, ns ?? "default", row.name, container, 500, previous)) || "(no log output)";
    } catch (e) {
      out = errorMessage(e);
    }
    if (seq !== seqRef.current) return;
    setText(out);
    setLoading(false);
  }, [tab, context, ns, kind, row.name, container, previous]);
  useEffect(() => {
    load();
  }, [load]);

  const tabs: { id: DetailTab; label: string; icon: React.ReactNode }[] = [
    ...(isPod ? [{ id: "logs" as const, label: "Logs", icon: <FileText size={12} /> }] : []),
    { id: "describe", label: "Describe", icon: <Info size={12} /> },
    { id: "yaml", label: "YAML", icon: <FileCode2 size={12} /> },
  ];

  return (
    <aside className="flex w-[46%] min-w-[380px] max-w-[760px] shrink-0 flex-col border-l border-border bg-panel">
      <div className="flex h-[34px] shrink-0 items-center gap-2 border-b border-border px-3">
        <LiveDot tone={row.tone} size={7} />
        <span className="min-w-0 flex-1 truncate text-[12.5px] font-semibold" title={row.name}>{row.name}</span>
        <button type="button" aria-label="Close details" className="text-muted hover:text-fg" onClick={onClose}><X size={14} /></button>
      </div>
      <div className="flex flex-wrap gap-1.5 border-b border-border px-3 py-2">
        {isPod && <Button size="sm" variant="primary" icon={<SquareTerminal size={12} />} disabled={row.status !== "Running"} onClick={() => onShell(container)}>Shell</Button>}
        {FORWARDABLE.includes(kind) && <Button size="sm" icon={<ArrowRightLeft size={12} />} onClick={onForward}>Port forward</Button>}
        {SCALABLE.includes(kind) && <Button size="sm" icon={<Scaling size={12} />} onClick={onScale}>Scale</Button>}
        {RESTARTABLE.includes(kind) && <Button size="sm" icon={<RotateCw size={12} />} onClick={onRestart}>Restart</Button>}
        {!["nodes", "namespaces", "events"].includes(kind) && <Button size="sm" variant="ghost" icon={<Trash2 size={12} />} onClick={onDelete}>Delete</Button>}
      </div>
      <div className="flex items-center gap-2 px-3 pt-2">
        <Tabs value={tab} onChange={setTab} items={tabs} className="flex-1" />
      </div>
      {tab === "logs" && (
        <div className="flex items-center gap-2 border-b border-border px-3 py-1.5">
          {row.containers.length > 1 && (
            <Select className="h-[24px] w-[160px]" value={container ?? ""} onChange={(e) => setContainer(e.target.value)} aria-label="Container">
              {row.containers.map((c) => <option key={c} value={c}>{c}</option>)}
            </Select>
          )}
          <Check checked={previous} onChange={setPrevious} label="Previous container" />
          <span className="flex-1" />
          <Button size="sm" variant="ghost" icon={<RefreshCw size={12} className={loading ? "anim-spin" : ""} />} onClick={load}>Reload</Button>
        </div>
      )}
      <pre className="scroll-thin m-0 min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-all bg-bg px-3 py-2 font-mono text-[11.5px] leading-[1.45] text-fg-2">{loading && !text ? "Loading…" : text}</pre>
    </aside>
  );
}

function ApplyDialog({ context, namespace, onClose, onApplied }: { context: string; namespace: string | null; onClose: () => void; onApplied: () => void }) {
  const toast = useApp((s) => s.toast);
  const [manifest, setManifest] = useState(SAMPLE);
  const [output, setOutput] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (dryRun: boolean) => {
    setBusy(true);
    try {
      const out = await devops.kubeApply(context, namespace, manifest, dryRun);
      setOutput({ ok: true, text: out || "Done" });
      if (!dryRun) {
        toast("success", "Applied");
        onApplied();
      }
    } catch (e) {
      setOutput({ ok: false, text: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Apply YAML to ${context}${namespace ? ` / ${namespace}` : ""}`}
      icon={<FileCode2 size={14} color={PALETTE.sky} />}
      width={720}
      footer={
        <>
          <Button onClick={onClose}>Close</Button>
          <Button loading={busy} onClick={() => run(true)}>Validate (server dry run)</Button>
          <Button variant="primary" loading={busy} onClick={() => run(false)}>Apply</Button>
        </>
      }
    >
      <textarea
        value={manifest}
        onChange={(e) => setManifest(e.target.value)}
        spellCheck={false}
        aria-label="Manifest"
        className="h-[320px] w-full resize-y rounded-[2px] border border-border bg-bg p-2 font-mono text-[12px] leading-[1.45] text-fg outline-none focus:border-accent"
      />
      {output && <pre className={clsx("mt-2 max-h-[140px] overflow-auto whitespace-pre-wrap rounded-[2px] border px-2 py-1.5 font-mono text-[11.5px]", output.ok ? "border-ok/40 text-ok" : "border-bad/40 text-bad")}>{output.text}</pre>}
    </Modal>
  );
}

function ScaleDialog({ row, onClose, onScale }: { row: KubeRow; onClose: () => void; onScale: (n: number) => void }) {
  const current = Number(cell(row, "Ready").split("/")[1] ?? 1) || 0;
  const [n, setN] = useState(String(current));
  const value = Number(n);
  const ok = Number.isInteger(value) && value >= 0 && value <= 1000;
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title={`Scale ${row.name}`} width={380} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!ok} onClick={() => onScale(value)}>Scale</Button></>}>
      <Field label="Replicas" hint={`Currently ${current}. 0 stops every pod.`}>
        <Input type="number" min={0} max={1000} value={n} onChange={(e) => setN(e.target.value)} autoFocus />
      </Field>
    </Modal>
  );
}

function ForwardDialog({ context, kind, row, onClose, onStarted }: { context: string; kind: string; row: KubeRow; onClose: () => void; onStarted: (f: PortForward) => void }) {
  const toast = useApp((s) => s.toast);
  const guess = (cell(row, "Ports").match(/\d+/) ?? ["80"])[0];
  const [remote, setRemote] = useState(guess);
  const [local, setLocal] = useState("0");
  const [busy, setBusy] = useState(false);
  const r = Number(remote);
  const l = Number(local);
  const ok = r >= 1 && r <= 65535 && l >= 0 && l <= 65535 && Number.isInteger(r) && Number.isInteger(l);
  const start = async () => {
    setBusy(true);
    try {
      onStarted(await devops.portForward(context, row.namespace ?? "default", kind, row.name, l, r));
    } catch (e) {
      toast("error", errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Port forward to ${row.name}`}
      icon={<ArrowRightLeft size={14} color={PALETTE.violet} />}
      width={420}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} disabled={!ok} onClick={start}>Start</Button></>}
    >
      <div className="grid grid-cols-2 gap-3">
        <Field label={`Port on the ${kind.replace(/s$/, "")}`}><Input type="number" value={remote} onChange={(e) => setRemote(e.target.value)} autoFocus /></Field>
        <Field label="Local port" hint="0 picks a free port"><Input type="number" value={local} onChange={(e) => setLocal(e.target.value)} /></Field>
      </div>
      <p className="mt-2 text-[11.5px] text-muted">Listens on 127.0.0.1 only. Runs until you stop it or close Qubit.</p>
    </Modal>
  );
}
