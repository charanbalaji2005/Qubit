import clsx from "clsx";
import { open as openFile } from "@tauri-apps/plugin-dialog";
import { CheckCircle2, CircleAlert, FolderOpen, Loader2, Stethoscope } from "lucide-react";
import { useEffect, useState } from "react";
import { api, errorMessage, type AuthMethod, type ConnectionProfile, type DoctorStep, type EnvLabel } from "../lib/api";
import { useApp } from "../store/app";
import { Button, Field, Input, Modal, Select } from "./ui";

const AUTH: { id: AuthMethod; label: string }[] = [
  { id: "password", label: "Password" },
  { id: "privateKey", label: "Private key" },
  { id: "agent", label: "SSH agent" },
  { id: "keyboardInteractive", label: "Interactive / MFA" },
];

export function DoctorSteps({ steps, running }: { steps: DoctorStep[] | null; running: boolean }) {
  if (!steps && !running) return null;
  return (
    <div className="mt-3 rounded-xl border border-line bg-black/[0.015] p-3">
      <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-faint">Connection doctor</div>
      {running && !steps && (
        <div className="flex items-center gap-2 text-[12.5px] text-mute"><Loader2 size={13} className="anim-spin" /> Testing…</div>
      )}
      <ol className="space-y-1.5">
        {steps?.map((s, i) => (
          <li key={i} className="flex items-start gap-2 text-[12.5px]">
            {s.ok ? <CheckCircle2 size={15} className="mt-px shrink-0 text-ok" /> : <CircleAlert size={15} className="mt-px shrink-0 text-bad" />}
            <div className="min-w-0">
              <span className="font-medium">{s.name}</span>
              {s.ms != null && <span className="ml-2 font-mono text-[11px] text-faint">{s.ms.toFixed(1)} ms</span>}
              <div className="break-words font-mono text-[11.5px] text-mute">{s.detail}</div>
            </div>
          </li>
        ))}
      </ol>
      {steps && steps.length === 3 && steps.every((s) => s.ok) && (
        <div className="mt-2 text-[11.5px] text-mute">The server speaks SSH. Credentials are checked when you connect.</div>
      )}
    </div>
  );
}

export function ConnectionDialog() {
  const editing = useApp((s) => s.editing);
  const connections = useApp((s) => s.connections);
  const { editConnection, refreshConnections, toast, openTab } = useApp.getState();
  const [p, setP] = useState<ConnectionProfile | null>(editing);
  const [password, setPassword] = useState("");
  const [passphrase, setPassphrase] = useState("");
  const [tags, setTags] = useState("");
  const [busy, setBusy] = useState(false);
  const [steps, setSteps] = useState<DoctorStep[] | null>(null);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setP(editing);
    setPassword("");
    setPassphrase("");
    setTags(editing?.tags.join(", ") ?? "");
    setSteps(null);
    setError(null);
  }, [editing]);

  if (!p) return null;
  const isNew = !p.id;
  const set = (patch: Partial<ConnectionProfile>) => setP({ ...p, ...patch });
  const folders = [...new Set(connections.map((c) => c.folder).filter(Boolean))] as string[];

  const save = async (connect: boolean) => {
    setBusy(true);
    setError(null);
    try {
      const secret: { password?: string; passphrase?: string } = {};
      if ((p.auth === "password" || p.auth === "keyboardInteractive") && password) secret.password = password;
      if (p.auth === "privateKey" && passphrase) secret.passphrase = passphrase;
      const saved = await api.saveConnection(
        { ...p, name: p.name.trim() || `${p.username}@${p.host}`, tags: tags.split(",").map((t) => t.trim()).filter(Boolean) },
        Object.keys(secret).length ? secret : undefined,
      );
      await refreshConnections();
      editConnection(null);
      toast("success", isNew ? `Saved ${saved.name}` : `Updated ${saved.name}`);
      if (connect) openTab({ type: "ssh", profile: saved });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const test = async () => {
    setTesting(true);
    setSteps(null);
    try {
      setSteps(await api.doctor(p.host.trim(), p.port));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setTesting(false);
    }
  };

  return (
    <Modal
      open
      onOpenChange={(o) => !o && editConnection(null)}
      title={isNew ? "New SSH connection" : `Edit ${p.name}`}
      description="Works with any server that runs SSH: cloud VPS, bare metal, home lab, Raspberry Pi."
      width={600}
      footer={
        <>
          <Button variant="ghost" icon={<Stethoscope size={14} />} loading={testing} disabled={!p.host.trim()} onClick={test} className="mr-auto">
            Test reachability
          </Button>
          <Button variant="secondary" loading={busy} onClick={() => save(false)}>Save</Button>
          <Button variant="primary" loading={busy} onClick={() => save(true)}>Save & connect</Button>
        </>
      }
    >
      <form
        className="grid grid-cols-6 gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          save(true);
        }}
      >
        <Field label="Host" className="col-span-4" hint="IPv4, IPv6 or DNS name">
          <Input autoFocus value={p.host} placeholder="203.0.113.10 or vps.example.com" onChange={(e) => set({ host: e.target.value })} />
        </Field>
        <Field label="Port" className="col-span-2">
          <Input type="number" min={1} max={65535} value={p.port} onChange={(e) => set({ port: Number(e.target.value) || 22 })} />
        </Field>
        <Field label="Username" className="col-span-3">
          <Input value={p.username} onChange={(e) => set({ username: e.target.value })} />
        </Field>
        <Field label="Display name" className="col-span-3">
          <Input value={p.name} placeholder={p.host ? `${p.username}@${p.host}` : "web-prod-1"} onChange={(e) => set({ name: e.target.value })} />
        </Field>

        <div className="col-span-6">
          <div className="mb-1 text-[11.5px] font-medium text-ink-2">Authentication</div>
          <div className="grid grid-cols-4 gap-1 rounded-lg bg-black/[0.04] p-1">
            {AUTH.map((a) => (
              <button
                type="button"
                key={a.id}
                onClick={() => set({ auth: a.id })}
                className={clsx("h-7 rounded-md text-[12px] font-medium transition-colors", p.auth === a.id ? "bg-white text-ink shadow-sm" : "text-mute hover:text-ink")}
              >
                {a.label}
              </button>
            ))}
          </div>
        </div>

        {(p.auth === "password" || p.auth === "keyboardInteractive") && (
          <Field
            label={p.auth === "password" ? "Password" : "Password (optional)"}
            className="col-span-6"
            hint={p.hasSecret ? "A password is saved in your system keychain. Type a new one to replace it." : "Stored in the OS keychain (Windows Credential Manager / macOS Keychain / Secret Service), never in Qubit's database. Leave empty to be asked each time."}
          >
            <Input type="password" value={password} placeholder={p.hasSecret ? "••••••••  (saved)" : ""} onChange={(e) => setPassword(e.target.value)} />
          </Field>
        )}
        {p.auth === "privateKey" && (
          <>
            <Field label="Private key file" className="col-span-4" hint="OpenSSH, PEM or PuTTY (.ppk) formats — RSA, Ed25519, ECDSA">
              <div className="flex gap-1.5">
                <Input value={p.keyPath ?? ""} placeholder="~/.ssh/id_ed25519" onChange={(e) => set({ keyPath: e.target.value })} />
                <Button
                  type="button"
                  variant="secondary"
                  icon={<FolderOpen size={14} />}
                  onClick={async () => {
                    const f = await openFile({ multiple: false, directory: false, title: "Choose a private key" });
                    if (typeof f === "string") set({ keyPath: f });
                  }}
                >
                  Browse
                </Button>
              </div>
            </Field>
            <Field label="Passphrase" className="col-span-2" hint={p.hasSecret ? "Saved in keychain" : "If the key is encrypted"}>
              <Input type="password" value={passphrase} onChange={(e) => setPassphrase(e.target.value)} />
            </Field>
          </>
        )}
        {p.auth === "agent" && (
          <div className="col-span-6 rounded-lg bg-black/[0.03] px-3 py-2 text-[12px] text-mute">
            Uses keys loaded in your running agent (<code className="font-mono">ssh-agent</code> via SSH_AUTH_SOCK, or the Windows OpenSSH Authentication Agent service).
          </div>
        )}

        <Field label="Jump host (ProxyJump)" className="col-span-3">
          <Select value={p.jumpId ?? ""} onChange={(e) => set({ jumpId: e.target.value || null })}>
            <option value="">None — connect directly</option>
            {connections.filter((c) => c.id !== p.id).map((c) => (
              <option key={c.id} value={c.id}>{c.name} ({c.host})</option>
            ))}
          </Select>
        </Field>
        <Field label="Environment" className="col-span-3" hint={p.env === "production" ? "Multi-line pastes and broadcasts are flagged." : undefined}>
          <Select value={p.env} onChange={(e) => set({ env: e.target.value as EnvLabel })}>
            <option value="none">No label</option>
            <option value="production">Production</option>
            <option value="staging">Staging</option>
            <option value="development">Development</option>
            <option value="research">Research</option>
          </Select>
        </Field>
        <Field label="Folder" className="col-span-2">
          <Input list="qubit-folders" value={p.folder ?? ""} placeholder="Cloud VPS" onChange={(e) => set({ folder: e.target.value || null })} />
          <datalist id="qubit-folders">{folders.map((f) => <option key={f} value={f} />)}</datalist>
        </Field>
        <Field label="Tags" className="col-span-2">
          <Input value={tags} placeholder="web, hetzner" onChange={(e) => setTags(e.target.value)} />
        </Field>
        <Field label="Keepalive (s)" className="col-span-2" hint="0 disables">
          <Input type="number" min={0} max={3600} value={p.keepaliveSecs} onChange={(e) => set({ keepaliveSecs: Math.max(0, Number(e.target.value) || 0) })} />
        </Field>
        <button type="submit" className="hidden" />
      </form>
      {error && <div className="mt-3 rounded-lg bg-red-500/[0.06] px-3 py-2 text-[12.5px] text-red-800">{error}</div>}
      <DoctorSteps steps={steps} running={testing} />
    </Modal>
  );
}
