import clsx from "clsx";
import * as Menu from "@radix-ui/react-dropdown-menu";
import { AlertTriangle, ChevronDown, ChevronUp, Columns2, Copy, Eraser, KeyRound, Loader2, Lock, MoreVertical, RotateCw, Rows2, Search, ShieldAlert, ShieldCheck, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, errorMessage } from "../lib/api";
import { ensureTerminal, fitPane, getEntry, openSession, searchPane } from "../lib/terminals";
import { useApp, type PaneState } from "../store/app";
import { Button, Check, Input, menuContent, menuIcon, menuItem, menuSep } from "./ui";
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
        "relative flex h-full w-full flex-col overflow-hidden",
        dark ? "term-dark bg-[#141414]" : "term-light bg-white",
        multi && "outline outline-1 -outline-offset-1",
        multi && (active ? "outline-accent" : "outline-transparent"),
      )}
      onMouseDown={() => useApp.getState().focusPane(paneId)}
    >
      {multi && <PaneHeader pane={pane} active={active} />}
      <div ref={hostRef} className="min-h-0 w-full flex-1" />
      {searchOpen && <SearchBar paneId={paneId} />}
      <Overlay pane={pane} dark={dark} />
    </div>
  );
}

/** Title row shown on each pane of a split tab. */
function PaneHeader({ pane, active }: { pane: PaneState; active: boolean }) {
  const { setSearchOpenFor, retryPane, closePane, splitActive, focusPane } = useApp.getState();
  const btn = "rounded-[2px] p-0.5 text-mutedd hover:bg-hover hover:text-fg";
  return (
    <div className={clsx("flex h-[22px] shrink-0 items-center gap-1.5 border-b border-border px-1.5", active ? "bg-raised" : "bg-chrome")}>
      <PaneIcon p={pane} size={13} />
      <span className={clsx("min-w-0 flex-1 truncate text-[11.5px]", active ? "text-fg" : "text-mutedd")}>
        {pane.title}
        {pane.spec.type === "ssh" && <span className="ml-1.5 font-mono text-[10.5px] text-faint">{pane.spec.profile.username}@{pane.spec.profile.host}</span>}
      </span>
      <button aria-label="Find" title="Find (Ctrl+Shift+F)" className={btn} onClick={() => setSearchOpenFor(pane.id)}><Search size={12} /></button>
      <Menu.Root modal={false}>
        <Menu.Trigger asChild>
          <button aria-label="Pane menu" title="Pane menu" className={btn}><MoreVertical size={12} /></button>
        </Menu.Trigger>
        <Menu.Portal>
          <Menu.Content align="end" sideOffset={2} className={menuContent}>
            <Menu.Item className={menuItem} onSelect={() => copyPane(pane.id)}><Copy size={13} className={menuIcon} /> Copy screen or selection</Menu.Item>
            <Menu.Item className={menuItem} onSelect={() => getEntry(pane.id)?.term.clear()}><Eraser size={13} className={menuIcon} /> Clear scrollback</Menu.Item>
            <Menu.Item className={menuItem} onSelect={() => retryPane(pane.id)}><RotateCw size={13} className={menuIcon} /> {pane.spec.type === "ssh" ? "Reconnect" : "Restart"}</Menu.Item>
            <Menu.Separator className={menuSep} />
            <Menu.Item className={menuItem} onSelect={() => { focusPane(pane.id); splitActive("row"); }}><Columns2 size={13} className={menuIcon} /> Split right</Menu.Item>
            <Menu.Item className={menuItem} onSelect={() => { focusPane(pane.id); splitActive("col"); }}><Rows2 size={13} className={menuIcon} /> Split down</Menu.Item>
            <Menu.Separator className={menuSep} />
            <Menu.Item className={clsx(menuItem, "text-bad")} onSelect={() => closePane(pane.id)}><X size={13} className={menuIcon} /> Close pane</Menu.Item>
          </Menu.Content>
        </Menu.Portal>
      </Menu.Root>
      <button aria-label="Close pane" title="Close pane" className={btn} onClick={() => closePane(pane.id)}><X size={12} /></button>
    </div>
  );
}

function copyPane(paneId: string) {
  const t = getEntry(paneId)?.term;
  if (!t) return;
  let text = t.getSelection();
  if (!text) {
    const b = t.buffer.active;
    const lines: string[] = [];
    for (let i = b.viewportY; i < b.viewportY + t.rows; i++) lines.push(b.getLine(i)?.translateToString(true) ?? "");
    text = lines.join("\n").trimEnd();
  }
  navigator.clipboard.writeText(text).then(() => useApp.getState().toast("success", "Copied to clipboard"));
}

function SearchBar({ paneId }: { paneId: string }) {
  const [q, setQ] = useState("");
  const [miss, setMiss] = useState(false);
  const close = () => useApp.getState().setSearchOpenFor(null);
  const go = (dir: "next" | "prev") => setMiss(!searchPane(paneId, q, dir));
  return (
    <div className="anim-pop absolute right-4 top-1 z-10 flex items-center gap-0.5 rounded-[3px] border border-border-strong bg-panel p-1 shadow-pop">
      <Input
        autoFocus
        value={q}
        placeholder="Find in terminal"
        className={clsx("w-52", miss && "!border-bad")}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") go(e.shiftKey ? "prev" : "next");
          if (e.key === "Escape") close();
        }}
      />
      <button className="rounded-[2px] p-1 text-fg-2 hover:bg-hover" onClick={() => go("prev")} aria-label="Previous match" title="Previous (Shift+Enter)"><ChevronUp size={14} /></button>
      <button className="rounded-[2px] p-1 text-fg-2 hover:bg-hover" onClick={() => go("next")} aria-label="Next match" title="Next (Enter)"><ChevronDown size={14} /></button>
      <button className="rounded-[2px] p-1 text-fg-2 hover:bg-hover" onClick={close} aria-label="Close search" title="Close (Esc)"><X size={14} /></button>
    </div>
  );
}

function Card({ children, tone = "neutral" }: { children: React.ReactNode; tone?: "neutral" | "bad" }) {
  return (
    <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/50 p-6">
      <div className={clsx("anim-pop w-full max-w-[480px] rounded-[4px] border bg-panel p-4 shadow-pop", tone === "bad" ? "border-bad/60" : "border-border-strong")}>{children}</div>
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
      <div className={clsx("pointer-events-none absolute bottom-2 right-3 z-10 flex items-center gap-2 rounded-[3px] border px-2 py-1 text-[11.5px]", dark ? "border-border bg-panel text-fg-2" : "border-black/10 bg-[#f3f3f3] text-[#555]")}>
        <Loader2 size={12} className="anim-spin" /> Negotiating SSH…
      </div>
    );
  }

  if (pane.status === "exited") {
    const canRestart = pane.spec.type !== "wsl" || !pane.spec.install;
    return (
      <div className="absolute bottom-3 left-1/2 z-10 -translate-x-1/2">
        <div className="anim-pop flex items-center gap-2 rounded-[3px] border border-border-strong bg-panel px-3 py-1.5 text-[12px] shadow-pop">
          <span className="text-fg-2">{pane.spec.type === "ssh" ? "Disconnected" : "Session ended"}</span>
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
          <ShieldCheck size={26} className="shrink-0 text-info" strokeWidth={1.6} />
          <div className="min-w-0">
            <div className="text-[13px] font-semibold">Verify this server's identity</div>
            <p className="mt-1 text-[12px] text-muteddd">
              First connection to <b className="text-fg">{k.host}{k.port !== 22 ? `:${k.port}` : ""}</b>. Compare the fingerprint with the one shown by your provider's console or <code className="font-mono">ssh-keygen -lf</code> on the server.
            </p>
          </div>
        </div>
        <div className="mt-4 rounded-[2px] border border-border bg-bg p-2.5 font-mono text-[12px]">
          <div className="text-muted">{k.algorithm}</div>
          <div className="mt-0.5 break-all text-fg">{k.fingerprint}</div>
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
          <ShieldAlert size={26} className="shrink-0 text-bad" strokeWidth={1.6} />
          <div>
            <div className="text-[13px] font-semibold text-bad">Host key changed — connection blocked</div>
            <p className="mt-1 text-[12px] text-muteddd">
              The key presented by {k.host} differs from the one you trusted. This happens after a server rebuild, but it can also mean someone is intercepting the connection.
            </p>
          </div>
        </div>
        <div className="mt-3 rounded-[2px] border border-bad/40 bg-bg p-2.5 font-mono text-[12px]">
          <div className="text-muted">New {k.algorithm} key</div>
          <div className="mt-0.5 break-all">{k.fingerprint}</div>
        </div>
        <p className="mt-3 text-[12px] text-mutedd">{err.message}</p>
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
          <span className="shrink-0 text-warn">{isPass ? <KeyRound size={24} strokeWidth={1.6} /> : <Lock size={24} strokeWidth={1.6} />}</span>
          <div>
            <div className="text-[13px] font-semibold">{isPass ? "Key passphrase" : "Password"} for {p.username}@{p.host}</div>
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
            <Check checked={remember} onChange={setRemember} label="Remember in the system keychain" />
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
        <AlertTriangle size={26} className="shrink-0 text-bad" strokeWidth={1.6} />
        <div className="min-w-0">
          <div className="text-[13px] font-semibold">Couldn't open this session</div>
          <p className="mt-1 break-words text-[12px] text-muteddd">{err.message}</p>
        </div>
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="ghost" onClick={() => closePane(pane.id)}>Close</Button>
        <Button variant="primary" icon={<RotateCw size={13} />} onClick={() => retryPane(pane.id)}>Try again</Button>
      </div>
    </Card>
  );
}
