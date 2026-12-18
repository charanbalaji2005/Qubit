import clsx from "clsx";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { ask, open as openFile, save as saveFile } from "@tauri-apps/plugin-dialog";
import { ArrowUp, CheckCircle2, Download, Eye, EyeOff, File, FileCode, Folder, FolderPlus, Home, Link2, Loader2, Pencil, RefreshCw, ShieldCheck, TextCursorInput, Trash2, Upload, X } from "lucide-react";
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
      <Empty icon={<Folder size={22} />} title="No SFTP session">
        Connect to an SSH server and its files appear here, following the active tab.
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
  const [pathInput, setPathInput] = useState("");
  const pathRef = useRef(path);
  pathRef.current = path;
  useEffect(() => setPathInput(path), [path]);
  const selectedEntry = entries.find((e) => e.path === selected) ?? null;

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

  const visible = entries
    .filter((e) => showHidden || !e.hidden)
    .sort((a, b) => Number(b.kind === "dir") - Number(a.kind === "dir") || a.name.localeCompare(b.name));
  const crumbs = path.split("/").filter(Boolean);
  const rowBtn = "rounded-[2px] p-0.5 text-fg-2 hover:bg-hover hover:text-fg";

  return (
    <div className="relative flex h-full min-h-0 flex-1 flex-col">
      <div className="flex h-[26px] shrink-0 items-center gap-0.5 border-b border-border px-1">
        <IconButton label="Parent folder" onClick={() => load(parentPath(path))}><ArrowUp size={14} /></IconButton>
        <IconButton label="Home folder" onClick={() => load("")}><Home size={14} /></IconButton>
        <IconButton label="Refresh" onClick={() => load(path)}>{loading ? <Loader2 size={14} className="anim-spin" /> : <RefreshCw size={13} />}</IconButton>
        <span className="mx-0.5 h-4 w-px bg-border" />
        <IconButton
          label="Upload files"
          onClick={async () => {
            const f = await openFile({ multiple: true, title: `Upload to ${path}` });
            if (f) upload(Array.isArray(f) ? f : [f]);
          }}
        >
          <Upload size={13} className="text-ok" />
        </IconButton>
        <IconButton label="Download selected file" disabled={!selectedEntry || selectedEntry.kind !== "file"} onClick={() => selectedEntry && download(selectedEntry)}>
          <Download size={13} className="text-info" />
        </IconButton>
        <IconButton
          label="New folder"
          onClick={async () => {
            const name = await promptText("New folder", "", "Folder name");
            if (name) act(() => api.sftpMkdir(sid, joinPath(path, name)));
          }}
        >
          <FolderPlus size={13} className="text-[#f2c443]" />
        </IconButton>
        <div className="flex-1" />
        <IconButton label={showHidden ? "Hide hidden files" : "Show hidden files"} active={showHidden} onClick={() => setShowHidden(!showHidden)}>
          {showHidden ? <Eye size={13} /> : <EyeOff size={13} />}
        </IconButton>
      </div>
      <form
        className="shrink-0 border-b border-border p-1"
        onSubmit={(e) => {
          e.preventDefault();
          load(pathInput.trim() || "/");
        }}
      >
        <input
          value={pathInput}
          spellCheck={false}
          onChange={(e) => setPathInput(e.target.value)}
          title={crumbs.length ? path : "/"}
          className="h-[22px] w-full rounded-[2px] border border-border-strong bg-[#1b1b1c] px-1.5 font-mono text-[11.5px] text-fg outline-none focus:border-accent"
        />
      </form>
      {error && <div className="shrink-0 border-b border-border px-2 py-1.5 text-[11.5px] text-bad">{error}</div>}
      <div className="flex h-[20px] shrink-0 items-center border-b border-border bg-chrome px-2 text-[11px] text-muted">
        <span className="flex-1">Name</span>
        <span className="w-[64px] text-right">Size</span>
        <span className="w-[74px] pl-2">Perms</span>
      </div>
      <div className="scroll-thin min-h-0 flex-1 overflow-y-auto">
        {visible.map((e) => (
          <div
            key={e.path}
            onClick={() => setSelected(e.path)}
            onDoubleClick={() => (e.kind === "dir" || e.kind === "symlink" ? load(e.path) : download(e))}
            className={clsx("group flex h-[21px] cursor-default items-center gap-1.5 px-2", selected === e.path ? "bg-select" : "hover:bg-raised")}
            title={`${e.path}\n${mode(e.mode, e.kind === "dir")}  ${e.owner ?? e.uid ?? ""}:${e.group ?? e.gid ?? ""}${e.mtime ? `\nModified ${new Date(e.mtime * 1000).toLocaleString()}` : ""}`}
          >
            <span className="shrink-0">
              {e.kind === "dir" ? (
                <Folder size={14} color="#f2c443" fill="#f2c44333" />
              ) : e.kind === "symlink" ? (
                <Link2 size={14} className="text-[#2ec4b6]" />
              ) : /\.(sh|py|js|ts|json|ya?ml|toml|conf|ini|env|rs|go|c|h|cpp|java|rb|php)$/.test(e.name) ? (
                <FileCode size={14} className="text-info" />
              ) : (
                <File size={14} className="text-muted" />
              )}
            </span>
            <span className={clsx("min-w-0 flex-1 truncate", e.hidden && "text-muted")}>{e.name}</span>
            <span className="hidden shrink-0 items-center gap-0.5 group-hover:flex">
              {e.kind === "file" && e.size < 2 * 1024 * 1024 && (
                <button
                  aria-label="Edit"
                  title="Edit"
                  className={rowBtn}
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
                  <Pencil size={12} />
                </button>
              )}
              <button
                aria-label="Rename"
                title="Rename / move"
                className={rowBtn}
                onClick={async (ev) => {
                  ev.stopPropagation();
                  const to = await promptText(`Rename ${e.name}`, e.name, "New name or absolute path");
                  if (to && to !== e.name) act(() => api.sftpRename(sid, e.path, to.startsWith("/") ? to : joinPath(path, to)));
                }}
              >
                <TextCursorInput size={12} />
              </button>
              <button
                aria-label="Permissions"
                title="Change permissions"
                className={rowBtn}
                onClick={async (ev) => {
                  ev.stopPropagation();
                  const cur = e.mode != null ? (e.mode & 0o777).toString(8) : "644";
                  const v = await promptText(`Permissions for ${e.name}`, cur, "Octal, e.g. 644 or 755");
                  if (v && /^[0-7]{3,4}$/.test(v)) act(() => api.sftpChmod(sid, e.path, parseInt(v, 8)));
                }}
              >
                <ShieldCheck size={12} />
              </button>
              <button
                aria-label="Delete"
                title="Delete"
                className="rounded-[2px] p-0.5 text-bad hover:bg-hover"
                onClick={async (ev) => {
                  ev.stopPropagation();
                  const ok = await ask(`Delete ${e.kind === "dir" ? "the folder" : ""} ${e.path}${e.kind === "dir" ? " and everything in it" : ""} on ${host}?`, { title: "Delete", kind: "warning", okLabel: "Delete" });
                  if (ok) act(() => api.sftpRemove(sid, e.path), `Deleted ${e.name}`);
                }}
              >
                <Trash2 size={12} />
              </button>
            </span>
            <span className="w-[64px] shrink-0 text-right font-mono text-[10.5px] text-muted group-hover:hidden">{e.kind === "dir" ? "" : bytes(e.size)}</span>
            <span className="w-[74px] shrink-0 pl-2 font-mono text-[10.5px] text-faint group-hover:hidden">{mode(e.mode, e.kind === "dir")}</span>
          </div>
        ))}
        {!loading && visible.length === 0 && !error && <div className="px-3 py-4 text-center text-[12px] text-faint">Empty folder</div>}
      </div>
      {transfers.length > 0 && (
        <div className="scroll-thin max-h-[38%] shrink-0 overflow-y-auto border-t border-border">
          <div className="flex h-[20px] items-center justify-between bg-chrome px-2 text-[11px] text-muted">
            Transfers
            <button className="hover:text-fg" onClick={() => setTransfers((t) => t.filter((x) => x.state === "running"))}>Clear finished</button>
          </div>
          {transfers.map((t) => {
            const pctv = t.total ? Math.min(100, (t.done / t.total) * 100) : t.state === "done" ? 100 : 0;
            return (
              <div key={t.id} className="border-b border-border px-2 py-1 text-[11.5px] last:border-0">
                <div className="flex items-center gap-1.5">
                  {t.dir === "up" ? <Upload size={11} className="text-ok" /> : <Download size={11} className="text-info" />}
                  <span className="min-w-0 flex-1 truncate">{t.name}</span>
                  {t.state === "running" && <span className="font-mono text-muted">{bytes(t.speed)}/s</span>}
                  {t.state === "done" && (t.verified ? <span className="flex items-center gap-0.5 text-ok" title="SHA-256 matches on both sides"><CheckCircle2 size={11} /> verified</span> : <span className="text-muted">done</span>)}
                  {t.state === "failed" && <span className="text-bad" title={t.error}>failed</span>}
                  {t.state === "cancelled" && <span className="text-muted">cancelled</span>}
                  {t.state === "running" && <button aria-label="Cancel transfer" className={rowBtn} onClick={() => api.cancelTransfer(t.id)}><X size={11} /></button>}
                </div>
                {t.state === "running" && (
                  <div className="mt-1 h-[4px] border border-border bg-bg">
                    <div className="h-full bg-accent transition-[width]" style={{ width: `${pctv}%` }} />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
      {dropping && (
        <div className="pointer-events-none absolute inset-1 z-10 flex items-center justify-center border-2 border-dashed border-accent bg-panel/90 text-[12px]">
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
              <span className="mr-auto self-center text-[11.5px] text-muted">{editing.text !== editing.original ? "Unsaved changes" : "No changes"}</span>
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
            className="h-[56vh] w-full resize-none rounded-[2px] border border-border-strong bg-[#141414] p-2 font-mono text-[12.5px] leading-5 text-fg outline-none focus:border-accent"
          />
        </Modal>
      )}
    </div>
  );
}
