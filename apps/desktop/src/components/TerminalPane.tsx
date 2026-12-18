import clsx from "clsx";
import * as Menu from "@radix-ui/react-dropdown-menu";
import { AlertTriangle, ChevronDown, ChevronUp, Columns2, Copy, Eraser, KeyRound, Loader2, Lock, MoreVertical, RotateCw, Rows2, Search, ShieldAlert, ShieldCheck, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, errorMessage } from "../lib/api";
import { ensureTerminal, fitPane, getEntry, openSession, searchPane } from "../lib/terminals";
import { useApp, type PaneState } from "../store/app";
import { Button, Input, Toggle } from "./ui";
import { PaneIcon } from "./Workspace";

export function TerminalPane({ paneId, active, multi }: { paneId: string; active: boolean; multi: boolean }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const pane = useApp((s) => s.panes[paneId]);
  const dark = useApp((s) => s.settings.terminalTheme === "dark");
  const searchOpen = useApp((s) => s.searchOpenFor === paneId);
  const view = useApp((s) => s.view);

  // Attach the persistent xterm element to this container.
  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const entry = ensureTerminal(paneId);
    el.appendChild(entry.host);
    const ro = new ResizeObserver(() => fitPane(paneId));
    ro.observe(el);
    requestAnimationFrame(() => fitPane(paneId));
    return () => {
      ro.disconnect();
      if (entry.host.parentElement === el) el.removeChild(entry.host);
    };
  }, [paneId]);

  useEffect(() => {
    if (pane) openSession(paneId);
  }, [paneId, pane?.attempt]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (active && view === "terminal") {
      requestAnimationFrame(() => {
        fitPane(paneId);
        ensureTerminal(paneId).term.focus();
      });
    }
  }, [active, view, paneId]);

  if (!pane) return null;
  return (
    <div
      className={clsx(
        "relative flex h-full w-full flex-col overflow-hidden rounded-2xl transition-shadow",
        dark ? "term-dark bg-[#0c0c0e]" : "bg-white ring-1 ring-line",
        multi && active && "shadow-[0_0_0_2px_rgba(59,130,246,0.55)]",
        !multi && "shadow-[0_18px_40px_-24px_rgba(0,0,0,0.55)]",
      )}
      onMouseDown={() => useApp.getState().focusPane(paneId)}
    >
      <PaneHeader pane={pane} dark={dark} multi={multi} />
      <div ref={hostRef} className="min-h-0 w-full flex-1" />
      {searchOpen && <SearchBar paneId={paneId} />}
      <Overlay pane={pane} dark={dark} />
    </div>
  );
}

function PaneHeader({ pane, dark, multi }: { pane: PaneState; dark: boolean; multi: boolean }) {
  const { setSearchOpenFor, retryPane, closePane, splitActive, focusPane, toast } = useApp.getState();
  const btn = clsx("rounded-lg p-1.5 transition-colors", dark ? "text-white/60 hover:bg-white/10 hover:text-white" : "text-ink-2 hover:bg-black/[0.06]");
  const item = "flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-[12.5px] outline-none data-[highlighted]:bg-black/[0.05]";
  const copy = () => {
    const t = getEntry(pane.id)?.term;
    if (!t) return;
    let text = t.getSelection();
    if (!text) {
      const b = t.buffer.active;
      const lines: string[] = [];
      for (let i = b.viewportY; i < b.viewportY + t.rows; i++) lines.push(b.getLine(i)?.translateToString(true) ?? "");
      text = lines.join("\n").trimEnd();
    }
    navigator.clipboard.writeText(text).then(() => toast("success", "Copied to clipboard"));
  };
  return (
    <div className={clsx("flex h-10 shrink-0 items-center gap-2 px-3", dark ? "border-b border-white/[0.06]" : "border-b border-line")}>
      {multi && (
        <>
          <PaneIcon p={pane} size={18} />
          <span className={clsx("truncate text-[12.5px] font-medium", dark ? "text-white/80" : "text-ink")}>{pane.title}</span>
        </>
      )}
      {!multi && pane.spec.type === "ssh" && (
        <span className={clsx("truncate font-mono text-[11.5px]", dark ? "text-white/45" : "text-mute")}>
          {pane.spec.profile.username}@{pane.spec.profile.host}
          {pane.spec.profile.port !== 22 ? `:${pane.spec.profile.port}` : ""}
        </span>
      )}
      <div className="flex-1" />
      <button aria-label="Copy" title="Copy selection (or visible screen)" className={btn} onClick={copy}><Copy size={15} /></button>
      <button aria-label="Find" title="Find (Ctrl+Shift+F)" className={btn} onClick={() => setSearchOpenFor(pane.id)}><Search size={15} /></button>
      <Menu.Root>
        <Menu.Trigger asChild>
          <button aria-label="More" className={btn}><MoreVertical size={15} /></button>
        </Menu.Trigger>
        <Menu.Portal>
          <Menu.Content align="end" sideOffset={6} className="anim-pop z-50 min-w-[190px] rounded-xl border border-line bg-white p-1 shadow-pop">
            <Menu.Item className={item} onSelect={() => getEntry(pane.id)?.term.clear()}><Eraser size={14} /> Clear scrollback</Menu.Item>
            <Menu.Item className={item} onSelect={() => retryPane(pane.id)}><RotateCw size={14} /> {pane.spec.type === "ssh" ? "Reconnect" : "Restart"}</Menu.Item>
            <Menu.Separator className="my-1 h-px bg-line" />
            <Menu.Item className={item} onSelect={() => { focusPane(pane.id); splitActive("row"); }}><Columns2 size={14} /> Split right</Menu.Item>
            <Menu.Item className={item} onSelect={() => { focusPane(pane.id); splitActive("col"); }}><Rows2 size={14} /> Split down</Menu.Item>
            <Menu.Separator className="my-1 h-px bg-line" />
            <Menu.Item className={clsx(item, "text-bad")} onSelect={() => closePane(pane.id)}><X size={14} /> Close pane</Menu.Item>
          </Menu.Content>
        </Menu.Portal>
      </Menu.Root>
    </div>
  );
}

function SearchBar({ paneId }: { paneId: string }) {
  const [q, setQ] = useState("");
  const [miss, setMiss] = useState(false);
  const close = () => useApp.getState().setSearchOpenFor(null);
  const go = (dir: "next" | "prev") => setMiss(!searchPane(paneId, q, dir));
  return (
    <div className="glass anim-pop absolute right-3 top-12 z-10 flex items-center gap-1 rounded-lg p-1">
      <Input
        autoFocus
        value={q}
        placeholder="Find in terminal"
        className={clsx("h-7 w-52", miss && "border-bad/60")}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") go(e.shiftKey ? "prev" : "next");
          if (e.key === "Escape") close();
        }}
      />
      <button className="rounded p-1 hover:bg-black/5" onClick={() => go("prev")} aria-label="Previous match"><ChevronUp size={14} /></button>
      <button className="rounded p-1 hover:bg-black/5" onClick={() => go("next")} aria-label="Next match"><ChevronDown size={14} /></button>
      <button className="rounded p-1 hover:bg-black/5" onClick={close} aria-label="Close search"><X size={14} /></button>
    </div>
  );
}

function Card({ children, tone = "neutral" }: { children: React.ReactNode; tone?: "neutral" | "bad" }) {
  return (
    <div className="absolute inset-0 z-20 flex items-center justify-center bg-white/55 p-6 backdrop-blur-[3px]">
      <div className={clsx("anim-pop w-full max-w-[460px] rounded-2xl border bg-white p-5 shadow-pop", tone === "bad" ? "border-bad/30" : "border-line")}>{children}</div>
    </div>
  );
}

function Overlay({ pane, dark }: { pane: PaneState; dark: boolean }) {
  const { retryPane, closePane, toast } = useApp.getState();
  const [secret, setSecret] = useState("");
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState(false);

  if (pane.status === "connecting" && pane.spec.type === "ssh") {
    return (
      <div className={clsx("pointer-events-none absolute bottom-3 right-3 z-10 flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-[12px]", dark ? "bg-white/10 text-white/80" : "bg-black/[0.04] text-mute")}>
        <Loader2 size={13} className="anim-spin" /> Negotiating SSH…
      </div>
    );
  }

  if (pane.status === "exited") {
    const canRestart = pane.spec.type !== "wsl" || !pane.spec.install;
    return (
      <div className="absolute bottom-3 left-1/2 z-10 -translate-x-1/2">
        <div className="glass anim-pop flex items-center gap-2 rounded-xl px-3 py-2 text-[12.5px]">
          <span className="text-mute">{pane.spec.type === "ssh" ? "Disconnected" : "Session ended"}</span>
          {canRestart && (
            <Button size="sm" variant="primary" icon={<RotateCw size={13} />} onClick={() => retryPane(pane.id)}>
              {pane.spec.type === "ssh" ? "Reconnect" : "Restart"}
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={() => closePane(pane.id)}>Close</Button>
        </div>
      </div>
    );
  }

  if (pane.status !== "error" || !pane.error) return null;
  const err = pane.error;

  if (err.code === "hostKeyUnknown" && err.hostKey) {
    const k = err.hostKey;
    return (
      <Card>
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-blue-500/10 text-info"><ShieldCheck size={18} /></div>
          <div className="min-w-0">
            <div className="text-[14px] font-semibold">Verify this server's identity</div>
            <p className="mt-1 text-[12.5px] text-mute">
              First connection to <b className="text-ink">{k.host}{k.port !== 22 ? `:${k.port}` : ""}</b>. Compare the fingerprint with the one shown by your provider's console or <code className="font-mono">ssh-keygen -lf</code> on the server.
            </p>
          </div>
        </div>
        <div className="mt-4 rounded-xl border border-line bg-black/[0.02] p-3 font-mono text-[12px]">
          <div className="text-mute">{k.algorithm}</div>
          <div className="mt-0.5 break-all text-ink">{k.fingerprint}</div>
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => closePane(pane.id)}>Cancel</Button>
          <Button
            variant="primary"
            loading={busy}
            icon={<ShieldCheck size={14} />}
            onClick={async () => {
              setBusy(true);
              try {
                await api.trustHostKey(k);
                retryPane(pane.id);
              } catch (e) {
                toast("error", errorMessage(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            Trust and connect
          </Button>
        </div>
      </Card>
    );
  }

  if (err.code === "hostKeyChanged" && err.hostKey) {
    const k = err.hostKey;
    return (
      <Card tone="bad">
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-red-500/10 text-bad"><ShieldAlert size={18} /></div>
          <div>
            <div className="text-[14px] font-semibold text-bad">Host key changed — connection blocked</div>
            <p className="mt-1 text-[12.5px] text-mute">
              The key presented by {k.host} differs from the one you trusted. This happens after a server rebuild, but it can also mean someone is intercepting the connection.
            </p>
          </div>
        </div>
        <div className="mt-3 rounded-xl border border-bad/20 bg-red-500/[0.03] p-3 font-mono text-[12px]">
          <div className="text-mute">New {k.algorithm} key</div>
          <div className="mt-0.5 break-all">{k.fingerprint}</div>
        </div>
        <p className="mt-3 text-[12px] text-mute">{err.message}</p>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="secondary" onClick={() => closePane(pane.id)}>Close</Button>
          <Button
            variant="danger"
            loading={busy}
            onClick={async () => {
              setBusy(true);
              try {
                const removed = await api.forgetHostKey(k.host, k.port);
                if (removed === 0) {
                  toast("error", "This key is recorded in ~/.ssh/known_hosts. Remove it with: ssh-keygen -R " + k.host);
                } else {
                  retryPane(pane.id);
                }
              } catch (e) {
                toast("error", errorMessage(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            I verified the new key — forget the old one
          </Button>
        </div>
      </Card>
    );
  }

  if (["needsPassword", "keyNeedsPassphrase", "auth"].includes(err.code) && pane.spec.type === "ssh") {
    const isPass = err.code === "keyNeedsPassphrase" || pane.spec.profile.auth === "privateKey";
    const p = pane.spec.profile;
    const canSave = !!p.id;
    const submit = () => retryPane(pane.id, isPass ? { passphrase: secret, remember: canSave && remember } : { password: secret, remember: canSave && remember });
    return (
      <Card>
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-black/[0.05]">{isPass ? <KeyRound size={17} /> : <Lock size={17} />}</div>
          <div>
            <div className="text-[14px] font-semibold">{isPass ? "Key passphrase" : "Password"} for {p.username}@{p.host}</div>
            {err.code === "auth" && <p className="mt-1 flex items-center gap-1 text-[12.5px] text-bad"><AlertTriangle size={13} /> {err.message}</p>}
          </div>
        </div>
        <form
          className="mt-4 space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          {(err.code !== "auth" || p.auth === "password" || p.auth === "keyboardInteractive" || isPass) && (
            <Input autoFocus type="password" value={secret} onChange={(e) => setSecret(e.target.value)} placeholder={isPass ? "Passphrase" : "Password"} />
          )}
          {canSave && (
            <label className="flex items-center gap-2 text-[12.5px] text-ink-2">
              <Toggle checked={remember} onChange={setRemember} /> Remember in the system keychain
            </label>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => closePane(pane.id)}>Cancel</Button>
            <Button type="submit" variant="primary">Connect</Button>
          </div>
        </form>
      </Card>
    );
  }

  return (
    <Card tone="bad">
      <div className="flex items-start gap-3">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-red-500/10 text-bad"><AlertTriangle size={18} /></div>
        <div className="min-w-0">
          <div className="text-[14px] font-semibold">Couldn't open this session</div>
          <p className="mt-1 break-words text-[12.5px] text-mute">{err.message}</p>
        </div>
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="ghost" onClick={() => closePane(pane.id)}>Close</Button>
        <Button variant="primary" icon={<RotateCw size={13} />} onClick={() => retryPane(pane.id)}>Try again</Button>
      </div>
    </Card>
  );
}
