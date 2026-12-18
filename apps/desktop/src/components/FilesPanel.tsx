import clsx from "clsx";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { ask, open as openFile, save as saveFile } from "@tauri-apps/plugin-dialog";
import { ArrowUp, CheckCircle2, ChevronRight, Download, Eye, EyeOff, File, FileCode, Folder, FolderPlus, Home, Link2, Loader2, Pencil, RefreshCw, ShieldCheck, Trash2, Upload, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, errorMessage, type RemoteEntry } from "../lib/api";
import { bytes, joinPath, mode, parentPath } from "../lib/format";
import { useActivePane, useApp } from "../store/app";
import { promptText } from "./PromptHost";
import { Button, Empty, IconButton, Modal } from "./ui";

interface Transfer {
  id: string;
  name: string;
  dir: "up" | "down";
  done: number;
  total: number | null;
  speed: number;
  state: "running" | "done" | "failed" | "cancelled";
  verified?: boolean | null;
  error?: string;
}

const tid = () => `x${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

export function FilesPanel() {
  const pane = useActivePane();
  const sid = pane?.spec.type === "ssh" && pane.status === "open" ? pane.sessionId : null;
  if (!sid || !pane) {
    return (
      <Empty icon={<Folder size={18} />} title="No remote files">
        Open an SSH session and its SFTP file browser appears here, following the active tab.
      </Empty>
    );
  }
  return <Browser key={sid} sid={sid} host={pane.title} />;
}

function Browser({ sid, host }: { sid: string; host: string }) {
  const toast = useApp((s) => s.toast);
  const [path, setPath] = useState("");
  const [entries, setEntries] = useState<RemoteEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showHidden, setShowHidden] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [transfers, setTransfers] = useState<Transfer[]>([]);
  const [editing, setEditing] = useState<{ path: string; text: string; original: string } | null>(null);
  const [dropping, setDropping] = useState(false);
  const pathRef = useRef(path);
  pathRef.current = path;

  const load = useCallback(
    async (p: string) => {
      setLoading(true);
      setError(null);
      try {
        const list = await api.sftpList(sid, p);
        const resolved = p || (await api.sftpHome(sid));
        setEntries(list);
        setPath(list[0] ? parentPath(list[0].path) : resolved);
        if (!list[0]) setPath(resolved);
      } catch (e) {
        setError(errorMessage(e));
      } finally {
        setLoading(false);
      }
    },
    [sid],
  );

  useEffect(() => {
    load("");
  }, [load]);

  useEffect(() => {
    const un = listen<{ transferId: string; done: number; total: number | null; bytesPerSec: number }>("transfer://progress", (ev) => {
      setTransfers((ts) => ts.map((t) => (t.id === ev.payload.transferId ? { ...t, done: ev.payload.done, total: ev.payload.total, speed: ev.payload.bytesPerSec } : t)));
    });
    return () => {
      un.then((f) => f());
    };
  }, []);

  const upload = useCallback(
    async (localPaths: string[]) => {
      for (const local of localPaths) {
        const name = local.split(/[\\/]/).pop() ?? "file";
        const id = tid();
        const dest = joinPath(pathRef.current, name);
        setTransfers((t) => [{ id, name, dir: "up" as const, done: 0, total: null, speed: 0, state: "running" as const }, ...t].slice(0, 20));
        try {
          const r = await api.sftpUpload(sid, id, local, dest, true);
          setTransfers((t) => t.map((x) => (x.id === id ? { ...x, state: "done", done: r.bytes, total: r.bytes, verified: r.verified } : x)));
        } catch (e) {
          const cancelled = (e as { code?: string }).code === "cancelled";
          setTransfers((t) => t.map((x) => (x.id === id ? { ...x, state: cancelled ? "cancelled" : "failed", error: errorMessage(e) } : x)));
        }
      }
      load(pathRef.current);
    },
    [sid, load],
  );

  // Drag files from the OS onto the panel to upload them.
  useEffect(() => {
    const un = getCurrentWebview().onDragDropEvent((ev) => {
      if (ev.payload.type === "enter" || ev.payload.type === "over") setDropping(true);
      else if (ev.payload.type === "leave") setDropping(false);
      else if (ev.payload.type === "drop") {
        setDropping(false);
        if (ev.payload.paths.length) upload(ev.payload.paths);
      }
    });
    return () => {
      un.then((f) => f());
    };
  }, [upload]);

  const download = async (e: RemoteEntry) => {
    const local = await saveFile({ defaultPath: e.name, title: `Download ${e.name}` });
    if (!local) return;
    const id = tid();
    setTransfers((t) => [{ id, name: e.name, dir: "down" as const, done: 0, total: e.size, speed: 0, state: "running" as const }, ...t].slice(0, 20));
    try {
      const r = await api.sftpDownload(sid, id, e.path, local, true);
      setTransfers((t) => t.map((x) => (x.id === id ? { ...x, state: "done", done: r.bytes, verified: r.verified } : x)));
    } catch (err) {
      const cancelled = (err as { code?: string }).code === "cancelled";
      setTransfers((t) => t.map((x) => (x.id === id ? { ...x, state: cancelled ? "cancelled" : "failed", error: errorMessage(err) } : x)));
    }
  };

  const act = async (fn: () => Promise<unknown>, ok?: string) => {
    try {
      await fn();
      if (ok) toast("success", ok);
      load(path);
    } catch (e) {
      toast("error", errorMessage(e));
    }
  };

  const visible = entries.filter((e) => showHidden || !e.hidden);
  const crumbs = path.split("/").filter(Boolean);

  return (
    <div className="relative flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-0.5 px-2 pt-2">
        <IconButton label="Up" onClick={() => load(parentPath(path))}><ArrowUp size={14} /></IconButton>
        <IconButton label="Home" onClick={() => load("")}><Home size={14} /></IconButton>
        <IconButton label="Refresh" onClick={() => load(path)}>{loading ? <Loader2 size={14} className="anim-spin" /> : <RefreshCw size={14} />}</IconButton>
        <div className="flex-1" />
        <IconButton label={showHidden ? "Hide hidden files" : "Show hidden files"} onClick={() => setShowHidden(!showHidden)}>{showHidden ? <Eye size={14} /> : <EyeOff size={14} />}</IconButton>
        <IconButton
          label="New folder"
          onClick={async () => {
            const name = await promptText("New folder", "", "Folder name");
            if (name) act(() => api.sftpMkdir(sid, joinPath(path, name)));
          }}
        >
          <FolderPlus size={14} />
        </IconButton>
        <IconButton
          label="Upload files"
          onClick={async () => {
            const f = await openFile({ multiple: true, title: `Upload to ${path}` });
            if (f) upload(Array.isArray(f) ? f : [f]);
          }}
        >
          <Upload size={14} />
        </IconButton>
      </div>
      <div className="scroll-thin flex items-center gap-0.5 overflow-x-auto px-3 py-1.5 font-mono text-[11.5px] text-mute">
        <button className="hover:text-ink" onClick={() => load("/")}>/</button>
        {crumbs.map((c, i) => (
          <span key={i} className="flex shrink-0 items-center gap-0.5">
            {i > 0 && <ChevronRight size={11} className="text-faint" />}
            <button className="hover:text-ink" onClick={() => load("/" + crumbs.slice(0, i + 1).join("/"))}>{c}</button>
          </span>
        ))}
      </div>
      {error && <div className="mx-2 mb-1 rounded-lg bg-red-500/[0.06] px-2.5 py-1.5 text-[12px] text-red-800">{error}</div>}
      <div className="scroll-thin min-h-0 flex-1 overflow-y-auto px-1.5">
        {visible.map((e) => (
          <div
            key={e.path}
            onClick={() => setSelected(e.path)}
            onDoubleClick={() => (e.kind === "dir" || e.kind === "symlink" ? load(e.path) : download(e))}
            className={clsx("group flex h-8 cursor-default items-center gap-2 rounded-md px-2 text-[12.5px]", selected === e.path ? "bg-black/[0.06]" : "hover:bg-black/[0.035]")}
            title={`${e.path}\n${mode(e.mode, e.kind === "dir")} ${e.owner ?? e.uid ?? ""}:${e.group ?? e.gid ?? ""}`}
          >
            <span className="shrink-0 text-mute">
              {e.kind === "dir" ? (
                <Folder size={16} className="text-amber-500" fill="#fbbf2455" />
              ) : e.kind === "symlink" ? (
                <Link2 size={15} className="text-teal-600" />
              ) : /\.(sh|py|js|ts|json|ya?ml|toml|conf|ini|env|rs|go)$/.test(e.name) ? (
                <FileCode size={15} className="text-blue-600" />
              ) : /\.(log|txt|md)$/.test(e.name) ? (
                <File size={15} className="text-slate-500" />
              ) : (
                <File size={15} className="text-violet-500" />
              )}
            </span>
            <span className={clsx("min-w-0 flex-1 truncate", e.hidden && "text-mute")}>{e.name}</span>
            <span className="shrink-0 font-mono text-[10.5px] text-faint group-hover:hidden">{e.kind === "dir" ? mode(e.mode, true).slice(1, 4) : bytes(e.size)}</span>
            <span className="hidden shrink-0 items-center gap-0.5 group-hover:flex">
              {e.kind === "file" && (
                <>
                  <button aria-label="Download" title="Download" className="rounded p-0.5 hover:bg-black/[0.07]" onClick={(ev) => { ev.stopPropagation(); download(e); }}><Download size={13} /></button>
                  {e.size < 2 * 1024 * 1024 && (
                    <button
                      aria-label="Edit"
                      title="Edit"
                      className="rounded p-0.5 hover:bg-black/[0.07]"
                      onClick={async (ev) => {
                        ev.stopPropagation();
                        try {
                          const text = await api.sftpReadText(sid, e.path);
                          setEditing({ path: e.path, text, original: text });
                        } catch (err) {
                          toast("error", errorMessage(err));
                        }
                      }}
                    >
                      <Pencil size={13} />
                    </button>
                  )}
                </>
              )}
              <button
                aria-label="Rename"
                title="Rename / move"
                className="rounded p-0.5 hover:bg-black/[0.07]"
                onClick={async (ev) => {
                  ev.stopPropagation();
                  const to = await promptText(`Rename ${e.name}`, e.name, "New name or absolute path");
                  if (to && to !== e.name) act(() => api.sftpRename(sid, e.path, to.startsWith("/") ? to : joinPath(path, to)));
                }}
              >
                <span className="font-mono text-[10px] font-bold">Aa</span>
              </button>
              <button
                aria-label="Permissions"
                title="Change permissions"
                className="rounded p-0.5 hover:bg-black/[0.07]"
                onClick={async (ev) => {
                  ev.stopPropagation();
                  const cur = e.mode != null ? (e.mode & 0o777).toString(8) : "644";
                  const v = await promptText(`Permissions for ${e.name}`, cur, "Octal, e.g. 644 or 755");
                  if (v && /^[0-7]{3,4}$/.test(v)) act(() => api.sftpChmod(sid, e.path, parseInt(v, 8)));
                }}
              >
                <ShieldCheck size={13} />
              </button>
              <button
                aria-label="Delete"
                title="Delete"
                className="rounded p-0.5 text-bad hover:bg-red-500/10"
                onClick={async (ev) => {
                  ev.stopPropagation();
                  const ok = await ask(`Delete ${e.kind === "dir" ? "the folder" : ""} ${e.path}${e.kind === "dir" ? " and everything in it" : ""} on ${host}?`, { title: "Delete", kind: "warning", okLabel: "Delete" });
                  if (ok) act(() => api.sftpRemove(sid, e.path), `Deleted ${e.name}`);
                }}
              >
                <Trash2 size={13} />
              </button>
            </span>
          </div>
        ))}
        {!loading && visible.length === 0 && !error && <div className="px-3 py-6 text-center text-[12px] text-faint">Empty folder</div>}
      </div>
      {transfers.length > 0 && (
        <div className="max-h-[38%] shrink-0 overflow-y-auto border-t border-line px-2 py-1.5 scroll-thin">
          <div className="flex items-center justify-between px-1 pb-1 text-[10.5px] font-semibold uppercase tracking-wider text-faint">
            Transfers
            <button className="normal-case tracking-normal hover:text-ink" onClick={() => setTransfers((t) => t.filter((x) => x.state === "running"))}>Clear</button>
          </div>
          {transfers.map((t) => {
            const pctv = t.total ? Math.min(100, (t.done / t.total) * 100) : t.state === "done" ? 100 : 0;
            return (
              <div key={t.id} className="rounded-md px-1 py-1 text-[11.5px]">
                <div className="flex items-center gap-1.5">
                  {t.dir === "up" ? <Upload size={11} className="text-mute" /> : <Download size={11} className="text-mute" />}
                  <span className="min-w-0 flex-1 truncate">{t.name}</span>
                  {t.state === "running" && <span className="font-mono text-faint">{bytes(t.speed)}/s</span>}
                  {t.state === "done" && (t.verified ? <span className="flex items-center gap-0.5 text-ok" title="SHA-256 matches on both sides"><CheckCircle2 size={12} /> verified</span> : <span className="text-faint">done</span>)}
                  {t.state === "failed" && <span className="text-bad" title={t.error}>failed</span>}
                  {t.state === "cancelled" && <span className="text-faint">cancelled</span>}
                  {t.state === "running" && <button aria-label="Cancel transfer" className="rounded p-0.5 hover:bg-black/[0.07]" onClick={() => api.cancelTransfer(t.id)}><X size={11} /></button>}
                </div>
                {t.state === "running" && (
                  <div className="mt-1 h-1 overflow-hidden rounded-full bg-black/[0.06]">
                    <div className="h-full rounded-full bg-ink transition-[width]" style={{ width: `${pctv}%` }} />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
      {dropping && (
        <div className="pointer-events-none absolute inset-2 z-10 flex items-center justify-center rounded-xl border-2 border-dashed border-ink/30 bg-white/80 text-[13px] font-medium">
          Drop to upload to {path}
        </div>
      )}
      {editing && (
        <Modal
          open
          onOpenChange={(o) => !o && setEditing(null)}
          title={editing.path.split("/").pop()}
          description={`${host}:${editing.path}`}
          width={820}
          footer={
            <>
              <span className="mr-auto self-center text-[11.5px] text-mute">{editing.text !== editing.original ? "Unsaved changes" : "No changes"}</span>
              <Button variant="ghost" onClick={() => setEditing(null)}>Close</Button>
              <Button
                variant="primary"
                disabled={editing.text === editing.original}
                onClick={async () => {
                  try {
                    // Conflict check: refuse to overwrite if the file changed since it was opened.
                    const current = await api.sftpReadText(sid, editing.path);
                    if (current !== editing.original) {
                      const ok = await ask("The file changed on the server since you opened it. Overwrite anyway?", { title: "Conflict", kind: "warning", okLabel: "Overwrite" });
                      if (!ok) return;
                    }
                    await api.sftpWriteText(sid, editing.path, editing.text);
                    setEditing({ ...editing, original: editing.text });
                    toast("success", "Saved");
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
          <textarea
            spellCheck={false}
            value={editing.text}
            onChange={(e) => setEditing({ ...editing, text: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === "Tab") {
                e.preventDefault();
                const el = e.currentTarget;
                const s = el.selectionStart;
                const v = editing.text.slice(0, s) + "  " + editing.text.slice(el.selectionEnd);
                setEditing({ ...editing, text: v });
                requestAnimationFrame(() => el.setSelectionRange(s + 2, s + 2));
              }
            }}
            className="h-[52vh] w-full resize-none rounded-lg border border-line bg-black/[0.015] p-3 font-mono text-[12.5px] leading-5 outline-none focus:border-ink/30"
          />
        </Modal>
      )}
    </div>
  );
}
