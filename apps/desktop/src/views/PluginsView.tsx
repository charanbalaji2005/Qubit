import { ask, open as pickFolder } from "@tauri-apps/plugin-dialog";
import clsx from "clsx";
import { AlertTriangle, FolderInput, FolderOpen, PanelTop, Play, Plus, Puzzle, RefreshCw, RotateCw, ShieldCheck, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { LiveDot, PALETTE } from "../components/icons";
import { Badge, Button, Empty, Field, Input, Modal, Section, Toggle } from "../components/ui";
import { errorMessage } from "../lib/api";
import { handlePluginCall, pluginApi, pluginTheme, pluginUrl, runPluginCommand, slugify, usePlugins, type PluginInfo, type TemplateInfo } from "../lib/plugins";
import { useApp } from "../store/app";

export function PluginsView() {
  const { list, loading, openId, load, open } = usePlugins();
  const toast = useApp((s) => s.toast);
  const [selected, setSelected] = useState<string | null>(openId);
  const [creating, setCreating] = useState(false);
  const [consent, setConsent] = useState<PluginInfo | null>(null);
  const [removing, setRemoving] = useState<PluginInfo | null>(null);

  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => {
    if (openId) setSelected(openId);
  }, [openId]);

  const plugins = list?.plugins ?? [];
  const current = plugins.find((p) => p.id === selected) ?? null;
  const permissionText = useMemo(() => new Map(list?.permissions ?? []), [list]);

  const enable = async (p: PluginInfo, on: boolean) => {
    if (on && (p.manifest?.permissions.length ?? 0) > 0 && !consent) {
      setConsent(p);
      return;
    }
    try {
      await pluginApi.setEnabled(p.id, on);
      if (!on && openId === p.id) open(null);
      await load();
    } catch (e) {
      toast("error", errorMessage(e));
    }
  };

  const install = async () => {
    const dir = await pickFolder({ directory: true, title: "Choose a plugin folder (with plugin.json)" });
    if (typeof dir !== "string") return;
    try {
      let info: PluginInfo;
      try {
        info = await pluginApi.install(dir, false);
      } catch (e) {
        if ((e as { code?: string }).code !== "exists") throw e;
        // Replacing deletes the installed copy (and any local edits to it).
        const ok = await ask(`${errorMessage(e)}\n\nReplace the installed plugin with the one in ${dir}? The installed files are deleted.`, {
          title: "Replace plugin",
          kind: "warning",
          okLabel: "Replace",
        });
        if (!ok) return;
        info = await pluginApi.install(dir, true);
      }
      await load();
      setSelected(info.id);
      toast("success", `Installed ${info.manifest?.name ?? info.id}. Review its permissions to turn it on.`);
      if (info.manifest) setConsent(info);
    } catch (e) {
      toast("error", errorMessage(e));
    }
  };

  return (
    <div className="flex h-full min-h-0">
      <aside className="flex w-[280px] shrink-0 flex-col border-r border-border bg-panel">
        <div className="flex h-[38px] shrink-0 items-center gap-2 border-b border-border px-3">
          <Puzzle size={16} color={PALETTE.violet} />
          <span className="flex-1 text-[13px] font-semibold">Plugins</span>
          <Button size="sm" variant="ghost" icon={<RefreshCw size={12} className={loading ? "anim-spin" : ""} />} onClick={load} title="Reload plugins" aria-label="Reload plugins" />
        </div>
        <div className="flex gap-1.5 border-b border-border p-2">
          <Button size="sm" variant="primary" icon={<Plus size={12} />} onClick={() => setCreating(true)}>New plugin</Button>
          <Button size="sm" icon={<FolderInput size={12} />} onClick={install}>Install…</Button>
          <Button size="sm" variant="ghost" icon={<FolderOpen size={12} />} onClick={() => pluginApi.reveal().catch((e) => toast("error", errorMessage(e)))} title="Open the plugins folder" aria-label="Open the plugins folder" />
        </div>
        <div className="scroll-thin min-h-0 flex-1 overflow-y-auto py-1">
          {plugins.length === 0 && !loading && <p className="px-3 py-4 text-[12px] text-muted">No plugins yet. Create one from a template or install a plugin folder.</p>}
          {plugins.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => setSelected(p.id)}
              className={clsx("flex w-full items-center gap-2.5 px-3 py-2 text-left", selected === p.id ? "bg-select" : "hover:bg-hover")}
            >
              <LiveDot tone={p.error ? "bad" : p.needsConsent ? "warn" : p.enabled ? "ok" : "idle"} size={7} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[12.5px] font-medium">{p.manifest?.name ?? p.id}</div>
                <div className="truncate text-[11px] text-muted">
                  {p.error ? "Error in plugin.json" : p.needsConsent ? "Needs your approval" : p.enabled ? `Enabled · v${p.manifest?.version}` : "Off"}
                </div>
              </div>
              {p.manifest?.panel && <PanelTop size={13} className="text-muted" />}
            </button>
          ))}
        </div>
        {list && <div className="truncate border-t border-border px-3 py-1.5 text-[11px] text-faint" title={list.dir}>{list.dir}</div>}
      </aside>

      <main className="min-w-0 flex-1">
        {current ? (
          openId === current.id && current.enabled && current.manifest?.panel ? (
            <PanelFrame plugin={current} onClose={() => open(null)} />
          ) : (
            <Details plugin={current} permissionText={permissionText} onEnable={(on) => enable(current, on)} onOpen={() => open(current.id)} onRemove={() => setRemoving(current)} />
          )
        ) : (
          <div className="flex h-full items-center justify-center p-6">
            <Empty icon={<Puzzle size={22} />} title="Extend Qubit with plugins">
              Plugins add panels and commands. Each one runs in a sandbox and can only do what you allow.
            </Empty>
          </div>
        )}
      </main>

      {creating && <CreateDialog onClose={() => setCreating(false)} onCreated={async (p) => { setCreating(false); await load(); setSelected(p.id); if (p.manifest?.panel) open(p.id); }} permissionText={permissionText} />}
      {consent && (
        <Modal
          open
          onOpenChange={(o) => !o && setConsent(null)}
          title={`Turn on ${consent.manifest?.name ?? consent.id}?`}
          icon={<ShieldCheck size={14} color={PALETTE.green} />}
          footer={
            <>
              <Button onClick={() => setConsent(null)}>Cancel</Button>
              <Button variant="primary" onClick={async () => { const p = consent; setConsent(null); try { await pluginApi.setEnabled(p.id, true); await load(); } catch (e) { toast("error", errorMessage(e)); } }}>Allow and turn on</Button>
            </>
          }
        >
          <p className="mb-2 text-[12.5px]">This plugin asks to:</p>
          <PermissionList perms={consent.manifest?.permissions ?? []} text={permissionText} />
          <p className="mt-3 text-[11.5px] text-muted">Only turn on plugins you trust. You can turn it off at any time. If a later version asks for more, Qubit asks you again.</p>
        </Modal>
      )}
      {removing && (
        <Modal
          open
          onOpenChange={(o) => !o && setRemoving(null)}
          title={`Remove ${removing.manifest?.name ?? removing.id}?`}
          footer={
            <>
              <Button onClick={() => setRemoving(null)}>Cancel</Button>
              <Button variant="danger" onClick={async () => { const p = removing; setRemoving(null); try { await pluginApi.remove(p.id); if (openId === p.id) open(null); setSelected(null); await load(); } catch (e) { toast("error", errorMessage(e)); } }}>Remove</Button>
            </>
          }
        >
          <p className="text-[12.5px]">This deletes the folder <span className="font-mono text-[11.5px]">{removing.path}</span> and the plugin's stored data.</p>
        </Modal>
      )}
    </div>
  );
}

function PermissionList({ perms, text }: { perms: string[]; text: Map<string, string> }) {
  if (!perms.length) return <p className="text-[12px] text-muted">No permissions. It can only show its own panel.</p>;
  return (
    <ul className="space-y-1">
      {perms.map((p) => (
        <li key={p} className="flex items-baseline gap-2 text-[12.5px]">
          <code className="w-[118px] shrink-0 font-mono text-[11.5px] text-info">{p}</code>
          <span className="text-fg-2">{text.get(p) ?? p}</span>
        </li>
      ))}
    </ul>
  );
}

function Details({ plugin, permissionText, onEnable, onOpen, onRemove }: { plugin: PluginInfo; permissionText: Map<string, string>; onEnable: (on: boolean) => void; onOpen: () => void; onRemove: () => void }) {
  const m = plugin.manifest;
  const toast = useApp((s) => s.toast);
  return (
    <div className="scroll-thin h-full overflow-y-auto">
      <div className="mx-auto max-w-[860px] space-y-4 p-5">
        <div className="flex items-start gap-3 border-b border-border pb-3">
          <Puzzle size={26} color={PALETTE.violet} strokeWidth={1.7} />
          <div className="min-w-0 flex-1">
            <h1 className="text-[16px] font-semibold leading-tight">{m?.name ?? plugin.id}</h1>
            <p className="mt-0.5 text-[12px] text-muted">
              {m ? <>v{m.version}{m.author && <> · {m.author}</>} · <span className="font-mono">{m.id}</span></> : plugin.id}
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            {m?.panel && plugin.enabled && <Button variant="primary" icon={<PanelTop size={12} />} onClick={onOpen}>Open panel</Button>}
            {m && <Toggle checked={plugin.enabled} onChange={onEnable} label={plugin.enabled ? "On" : "Off"} />}
          </div>
        </div>

        {plugin.error && (
          <div className="flex items-start gap-2 rounded-[2px] border border-bad/50 bg-bad/10 px-3 py-2 text-[12.5px]">
            <AlertTriangle size={14} className="mt-0.5 shrink-0 text-bad" />
            <div>
              <div className="font-semibold">This plugin cannot load</div>
              <div className="text-fg-2">{plugin.error}</div>
            </div>
          </div>
        )}
        {plugin.needsConsent && (
          <div className="flex items-center gap-2 rounded-[2px] border border-warn/50 bg-warn/10 px-3 py-2 text-[12.5px]">
            <ShieldCheck size={14} className="shrink-0 text-warn" />
            <span className="flex-1">The plugin asks for permissions you have not approved yet, so it is off.</span>
            <Button size="sm" onClick={() => onEnable(true)}>Review</Button>
          </div>
        )}

        {m?.description && <p className="text-[13px] text-fg-2">{m.description}</p>}

        {m && (
          <Section title="Permissions">
            <PermissionList perms={m.permissions} text={permissionText} />
          </Section>
        )}

        {m && m.commands.length > 0 && (
          <Section title={`Commands (${m.commands.length})`}>
            <div className="rounded-[2px] border border-border bg-bg">
              {m.commands.map((c) => (
                <div key={c.id} className="flex items-center gap-2 border-b border-border px-2.5 py-1.5 last:border-b-0">
                  <span className="flex-1 text-[12.5px]">{c.title}</span>
                  {c.send !== undefined ? <code className="max-w-[300px] truncate font-mono text-[11px] text-muted">{c.send.replace(/\r/g, "⏎")}</code> : <Badge tone="info">Panel</Badge>}
                  <Button size="sm" icon={<Play size={11} />} disabled={!plugin.enabled} onClick={() => runPluginCommand(plugin, c)}>Run</Button>
                </div>
              ))}
            </div>
            <p className="mt-1.5 text-[11.5px] text-muted">Also in the command palette (Ctrl+K).</p>
          </Section>
        )}

        <Section title="Files">
          <div className="flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-fg-2" title={plugin.path}>{plugin.path}</span>
            <Button size="sm" icon={<FolderOpen size={12} />} onClick={() => pluginApi.reveal(plugin.id).catch((e) => toast("error", errorMessage(e)))}>Open folder</Button>
            <Button size="sm" variant="ghost" icon={<Trash2 size={12} />} onClick={onRemove}>Remove</Button>
          </div>
        </Section>
      </div>
    </div>
  );
}

/** A plugin's panel in a sandboxed iframe, answering its SDK calls. */
function PanelFrame({ plugin, onClose }: { plugin: PluginInfo; onClose: () => void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [nonce, setNonce] = useState(0);
  const ready = useRef(false);
  const appearance = useApp((s) => s.settings.appearance);
  const queue = usePlugins((s) => s.queue);
  const m = plugin.manifest!;

  const post = (msg: unknown) => frame.current?.contentWindow?.postMessage(msg, "*");
  const flush = () => {
    for (const command of usePlugins.getState().take(pluginRef.current.id)) post({ qubit: 1, event: "command", command });
  };

  // The latest plugin info (permissions can change while the panel is open).
  // usePlugins().load() rebuilds these objects without reloading the iframe,
  // so the listener must not be re-created (and `ready` reset) on that.
  const pluginRef = useRef(plugin);
  useEffect(() => {
    pluginRef.current = plugin;
  }, [plugin]);

  // `ready` belongs to one loaded document: reset it only when the iframe
  // really reloads (Reload button, or another plugin or panel file).
  const src = pluginUrl(plugin.id, m.panel!);
  useEffect(() => {
    ready.current = false;
  }, [nonce, src]);

  useEffect(() => {
    const onMessage = async (ev: MessageEvent) => {
      const plugin = pluginRef.current;
      // Only the panel's own window may call; its origin is opaque ("null").
      if (!frame.current || ev.source !== frame.current.contentWindow) return;
      const msg = ev.data as { qubit?: number; id?: number; method?: string; params?: Record<string, unknown> };
      if (!msg || msg.qubit !== 1 || typeof msg.id !== "number" || typeof msg.method !== "string") return;
      try {
        const result = await handlePluginCall(plugin, msg.method, msg.params && typeof msg.params === "object" ? msg.params : {});
        post({ qubit: 1, id: msg.id, result: result ?? null });
        if (msg.method === "init") {
          ready.current = true;
          flush();
        }
      } catch (e) {
        post({ qubit: 1, id: msg.id, error: errorMessage(e) });
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (ready.current) flush();
  }, [queue]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    // Let the CSS variables settle before reading them.
    const t = setTimeout(() => ready.current && post({ qubit: 1, event: "theme", theme: pluginTheme() }), 50);
    return () => clearTimeout(t);
  }, [appearance]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-[32px] shrink-0 items-center gap-2 border-b border-border bg-chrome px-3">
        <PanelTop size={13} color={PALETTE.violet} />
        <span className="text-[12.5px] font-semibold">{m.name}</span>
        <span className="text-[11.5px] text-muted">v{m.version}</span>
        <span className="flex-1" />
        <Button size="sm" variant="ghost" icon={<RotateCw size={12} />} onClick={() => setNonce((n) => n + 1)}>Reload</Button>
        <Button size="sm" variant="ghost" icon={<X size={12} />} onClick={onClose} title="Close panel" aria-label="Close panel" />
      </div>
      <iframe
        key={nonce}
        ref={frame}
        title={m.name}
        src={src}
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
        className="min-h-0 w-full flex-1 border-0 bg-bg"
      />
    </div>
  );
}

function CreateDialog({ onClose, onCreated, permissionText }: { onClose: () => void; onCreated: (p: PluginInfo) => void; permissionText: Map<string, string> }) {
  const toast = useApp((s) => s.toast);
  const [templates, setTemplates] = useState<TemplateInfo[]>([]);
  const [template, setTemplate] = useState("panel");
  const [name, setName] = useState("My plugin");
  const [id, setId] = useState("my-plugin");
  const [idEdited, setIdEdited] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    pluginApi.templates().then(setTemplates).catch((e) => toast("error", errorMessage(e)));
  }, [toast]);
  const t = templates.find((x) => x.id === template);
  const idOk = /^[a-z0-9][a-z0-9-]{1,47}$/.test(id);

  const create = async () => {
    setBusy(true);
    try {
      onCreated(await pluginApi.create(template, id, name.trim()));
      toast("success", `Created ${name.trim()}. Edit its files and press Reload to see changes.`);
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
      title="New plugin"
      icon={<Puzzle size={14} color={PALETTE.violet} />}
      width={600}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={busy} disabled={!idOk || !name.trim()} onClick={create}>Create plugin</Button>
        </>
      }
    >
      <div className="mb-3 grid grid-cols-2 gap-2">
        {templates.map((x) => (
          <button
            key={x.id}
            type="button"
            onClick={() => setTemplate(x.id)}
            className={clsx("rounded-[3px] border px-3 py-2 text-left", template === x.id ? "border-accent bg-select" : "border-border bg-bg hover:bg-raised")}
          >
            <div className="text-[12.5px] font-semibold">{x.name}</div>
            <div className="mt-0.5 text-[11.5px] leading-snug text-muted">{x.description}</div>
          </button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Name">
          <Input value={name} maxLength={64} onChange={(e) => { setName(e.target.value); if (!idEdited) setId(slugify(e.target.value)); }} />
        </Field>
        <Field label="ID (folder name)" hint={idOk ? undefined : "2–48 characters: a–z, 0–9 and -"}>
          <Input value={id} maxLength={48} className="font-mono" onChange={(e) => { setId(e.target.value.toLowerCase()); setIdEdited(true); }} />
        </Field>
      </div>
      {t && (
        <div className="mt-3">
          <div className="mb-1 text-[11.5px] font-semibold text-muted">The plugin gets these permissions</div>
          <PermissionList perms={t.permissions} text={permissionText} />
        </div>
      )}
    </Modal>
  );
}
