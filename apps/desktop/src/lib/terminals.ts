// Registry of xterm.js instances, kept outside React so terminals survive
// re-layout (splits, tab moves) without losing scrollback or sessions.
import { Channel } from "@tauri-apps/api/core";
import { ask } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { WebglAddon } from "@xterm/addon-webgl";
import { Terminal, type ITheme } from "@xterm/xterm";
import { api, isApiError, type TermMsg } from "./api";
import { decodeBase64 } from "./format";
import { paneIds } from "./layout";
import { useApp } from "../store/app";

export const LIGHT: ITheme = {
  background: "#ffffff",
  foreground: "#111114",
  cursor: "#111114",
  cursorAccent: "#ffffff",
  selectionBackground: "#2563eb33",
  black: "#1f2328", red: "#cf222e", green: "#116329", yellow: "#7d4e00", blue: "#0550ae", magenta: "#8250df", cyan: "#1b7c83", white: "#6e7781",
  brightBlack: "#57606a", brightRed: "#a40e26", brightGreen: "#1a7f37", brightYellow: "#633c01", brightBlue: "#218bff", brightMagenta: "#a475f9", brightCyan: "#3192aa", brightWhite: "#8c959f",
};

export const DARK: ITheme = {
  background: "#0c0c0e",
  foreground: "#e6e6e8",
  cursor: "#f5f5f5",
  cursorAccent: "#0c0c0e",
  selectionBackground: "#ffffff30",
  black: "#1c1c1f", red: "#ff6b6b", green: "#5bd98a", yellow: "#f6c560", blue: "#6aa8ff", magenta: "#c792ea", cyan: "#5fd7d7", white: "#d4d4d8",
  brightBlack: "#6b6b73", brightRed: "#ff8787", brightGreen: "#7ee2a3", brightYellow: "#ffd479", brightBlue: "#8cbcff", brightMagenta: "#d7aefb", brightCyan: "#8de6e6", brightWhite: "#ffffff",
};

interface Entry {
  term: Terminal;
  fit: FitAddon;
  search: SearchAddon;
  host: HTMLDivElement;
  webgl: WebglAddon | null;
  openedAttempt: number;
  resizeTimer: number | null;
}

const entries = new Map<string, Entry>();

function theme() {
  return useApp.getState().settings.terminalTheme === "dark" ? DARK : LIGHT;
}

function tabOf(paneId: string) {
  return useApp.getState().tabs.find((t) => paneIds(t.layout).includes(paneId));
}

/** Send keyboard input to this pane, or to every pane in the tab when broadcasting. */
function sendInput(paneId: string, data: string) {
  const s = useApp.getState();
  const tab = tabOf(paneId);
  const targets = tab?.broadcast ? paneIds(tab.layout) : [paneId];
  for (const id of targets) {
    const sid = s.panes[id]?.sessionId;
    if (sid && s.panes[id]?.status === "open") api.write(sid, data).catch(() => {});
  }
}

async function guardedPaste(paneId: string, text: string) {
  const e = entries.get(paneId);
  if (!e) return;
  const pane = useApp.getState().panes[paneId];
  const lines = text.split(/\r?\n/).filter((l) => l.length).length;
  const prod = pane?.spec.type === "ssh" && pane.spec.profile.env === "production";
  if (lines > 1 && prod) {
    const ok = await ask(`Paste ${lines} lines into the production server "${pane.title}"? Each line may run as a command.`, {
      title: "Multi-line paste",
      kind: "warning",
      okLabel: "Paste",
      cancelLabel: "Cancel",
    });
    if (!ok) return;
  }
  e.term.paste(text);
}

export function ensureTerminal(paneId: string): Entry {
  const existing = entries.get(paneId);
  if (existing) return existing;
  const { settings } = useApp.getState();
  const host = document.createElement("div");
  host.style.width = "100%";
  host.style.height = "100%";
  const term = new Terminal({
    allowProposedApi: true,
    fontFamily: '"JetBrains Mono", "Cascadia Code", "SF Mono", Consolas, monospace',
    fontSize: settings.fontSize,
    lineHeight: 1.25,
    scrollback: settings.scrollback,
    cursorBlink: !settings.lowResource,
    cursorStyle: "bar",
    theme: theme(),
    macOptionIsMeta: true,
    rightClickSelectsWord: false,
  });
  const fit = new FitAddon();
  const search = new SearchAddon();
  term.loadAddon(fit);
  term.loadAddon(search);
  const uni = new Unicode11Addon();
  term.loadAddon(uni);
  term.unicode.activeVersion = "11";
  term.loadAddon(new WebLinksAddon((_e, uri) => openUrl(uri).catch(() => {})));
  term.open(host);


  term.onData((d) => sendInput(paneId, d));
  term.onBinary((d) => sendInput(paneId, d));
  term.onSelectionChange(() => {
    const sel = term.getSelection();
    if (sel) navigator.clipboard.writeText(sel).catch(() => {});
  });
  term.attachCustomKeyEventHandler((ev) => {
    if (ev.type !== "keydown") return true;
    const mod = ev.ctrlKey || ev.metaKey;
    if (mod && ev.shiftKey && ev.code === "KeyC") {
      const sel = term.getSelection();
      if (sel) navigator.clipboard.writeText(sel).catch(() => {});
      return false;
    }
    if (mod && ev.shiftKey && ev.code === "KeyV") {
      navigator.clipboard.readText().then((t) => guardedPaste(paneId, t)).catch(() => {});
      return false;
    }
    if (mod && ev.shiftKey && ev.code === "KeyF") {
      useApp.getState().setSearchOpenFor(paneId);
      return false;
    }
    return true;
  });
  host.addEventListener("contextmenu", (ev) => {
    ev.preventDefault();
    navigator.clipboard.readText().then((t) => guardedPaste(paneId, t)).catch(() => {});
  });
  host.addEventListener("focusin", () => useApp.getState().focusPane(paneId));

  const entry: Entry = { term, fit, search, host, webgl: null, openedAttempt: -1, resizeTimer: null };
  if (!settings.lowResource) attachWebgl(entry);
  entries.set(paneId, entry);
  return entry;
}

/** GPU renderer with automatic fallback to the DOM renderer. */
function attachWebgl(e: Entry) {
  try {
    const gl = new WebglAddon();
    gl.onContextLoss(() => {
      gl.dispose();
      if (e.webgl === gl) e.webgl = null;
    });
    e.term.loadAddon(gl);
    e.webgl = gl;
  } catch {
    e.webgl = null;
  }
}

export function getEntry(paneId: string) {
  return entries.get(paneId);
}

export function fitPane(paneId: string) {
  const e = entries.get(paneId);
  if (!e || !e.host.isConnected || e.host.clientWidth < 20 || e.host.clientHeight < 20) return;
  try {
    e.fit.fit();
  } catch {
    return;
  }
  if (e.resizeTimer) window.clearTimeout(e.resizeTimer);
  e.resizeTimer = window.setTimeout(() => {
    const sid = useApp.getState().panes[paneId]?.sessionId;
    if (sid) api.resize(sid, e.term.cols, e.term.rows).catch(() => {});
  }, 60);
}

function markActivity(paneId: string) {
  const s = useApp.getState();
  const p = s.panes[paneId];
  if (!p || p.activity) return;
  const tab = s.tabs.find((t) => t.id === s.activeTab);
  const visible = s.view === "terminal" && tab?.activePane === paneId;
  if (!visible) s.updatePane(paneId, { activity: true });
}

const pad = (t: string, n: number) => (t.length > n ? t.slice(0, n - 1) + "…" : t + " ".repeat(n - t.length));

/** Qubit's dotted "Q" mark, drawn procedurally (orange → amber gradient). */
export function qubitArt(): string[] {
  const rows: string[] = [];
  const R = 4.6;
  for (let y = -5; y <= 6; y++) {
    let line = "";
    for (let x = -11; x <= 12; x++) {
      const fx = x / 2.1;
      const r = Math.hypot(fx, y);
      const ring = Math.abs(r - R) < 0.75 && !(fx > 1.2 && y > 1.2 && Math.abs(fx - y) < 1.4);
      const tail = fx > 1.4 && y > 1.4 && Math.abs(fx - y) < 0.7 && r < R + 2.4;
      const orbit = Math.abs(fx * 0.28 + y * 0.95 - 0) < 0.45 && r < R - 1.2;
      line += ring || tail ? "⣿" : orbit ? "⠶" : " ";
    }
    const c = [208, 208, 209, 209, 214, 214, 215, 215, 220, 220, 221, 221][y + 5];
    rows.push(`\x1b[38;5;${c}m${line}\x1b[0m`);
  }
  return rows;
}

/**
 * MobaXterm-style welcome box for local sessions. Every value is read from the
 * system at open time; nothing is invented.
 */
async function writeBanner(e: Entry, title: string) {
  try {
    const s = await api.systemSummary();
    const up = s.uptimeSecs >= 3600 ? `${Math.floor(s.uptimeSecs / 3600)}h ${Math.floor((s.uptimeSecs % 3600) / 60)}m` : `${Math.floor(s.uptimeSecs / 60)} min`;
    const ok = (b: boolean) => (b ? "\x1b[32m✔\x1b[0m" : "\x1b[2m✘\x1b[0m");
    const rows: [string, string][] = [
      ["Session", title],
      ["OS", s.os ?? "unknown"],
      ["Kernel", s.kernel ?? "unknown"],
      ["Host", `${s.username ?? "?"}@${s.hostname ?? "?"}`],
      ["Uptime", up],
    ];
    const w = 46;
    const K = 10;
    const line = "─".repeat(w + 2);
    const out: string[] = [];
    out.push(`\x1b[38;5;244m╭${line}╮\x1b[0m`);
    out.push(`\x1b[38;5;244m│\x1b[0m \x1b[1;38;5;208m${pad("• Qubit Terminal •", w)}\x1b[0m \x1b[38;5;244m│\x1b[0m`);
    out.push(`\x1b[38;5;244m│\x1b[0m \x1b[2m${pad("Terminal · SSH · SFTP · tunnels · local Linux", w)}\x1b[0m \x1b[38;5;244m│\x1b[0m`);
    out.push(`\x1b[38;5;244m├${line}┤\x1b[0m`);
    for (const [k, v] of rows) out.push(`\x1b[38;5;244m│\x1b[0m \x1b[38;5;214m${pad(k, K)}\x1b[0m${pad(v, w - K)} \x1b[38;5;244m│\x1b[0m`);
    out.push(`\x1b[38;5;244m│\x1b[0m \x1b[38;5;214m${pad("SSH agent", K)}\x1b[0m${ok(s.sshAgent)}${" ".repeat(w - K - 1)} \x1b[38;5;244m│\x1b[0m`);
    out.push(`\x1b[38;5;244m│\x1b[0m \x1b[38;5;214m${pad("Tunnels", K)}\x1b[0m\x1b[35m${pad(String(s.activeTunnels) + " active", w - K)}\x1b[0m \x1b[38;5;244m│\x1b[0m`);
    out.push(`\x1b[38;5;244m╰${line}╯\x1b[0m`);
    // Put the mark beside the box when the terminal is wide enough.
    const art = qubitArt();
    const wide = e.term.cols >= 24 + 3 + w + 4;
    const lines = wide
      ? out.map((l, i) => `${art[i] ?? " ".repeat(24)}   ${l}`)
      : out;
    e.term.write("\r\n" + lines.join("\r\n") + "\r\n\r\n");
    return s.os;
  } catch {
    return null;
  }
}

/** Open (or re-open) the backend session for a pane. Idempotent per attempt. */
export async function openSession(paneId: string) {
  const s = useApp.getState();
  const pane = s.panes[paneId];
  const e = entries.get(paneId);
  if (!pane || !e || e.openedAttempt === pane.attempt) return;
  e.openedAttempt = pane.attempt;
  const attempt = pane.attempt;
  fitPane(paneId);
  const cols = e.term.cols || 120;
  const rows = e.term.rows || 32;
  if (attempt > 0) e.term.write("\r\n");
  if (attempt === 0 && pane.spec.type === "local" && s.settings.banner) {
    const os = await writeBanner(e, pane.title);
    if (os) useApp.getState().updatePane(paneId, { os });
  }
  if (pane.spec.type === "ssh" && !pane.spec.shareSessionId) {
    const p = pane.spec.profile;
    e.term.write(`\x1b[2mConnecting to ${p.username}@${p.host}:${p.port}…\x1b[0m\r\n`);
  }

  const channel = new Channel<TermMsg>();
  // ConPTY can request a cursor report before the open IPC promise resolves.
  // Give xterm a writable session before processing those first bytes.
  const pending: TermMsg[] = [];
  channel.onmessage = (msg) => pending.push(msg);
  const receive = (msg: TermMsg) => {
    const current = useApp.getState().panes[paneId];
    if (!current || current.attempt !== attempt) return;
    if (msg.type === "data") {
      e.term.write(decodeBase64(msg.data));
      markActivity(paneId);
    } else {
      const code = msg.code;
      e.term.write(`\r\n\x1b[2m[${current.spec.type === "ssh" ? "connection closed" : "process exited"}${code != null ? ` with code ${code}` : ""}]\x1b[0m\r\n`);
      useApp.getState().updatePane(paneId, { status: "exited", exitCode: code, sessionId: null });
    }
  };

  try {
    const opened = await api.open(pane.spec, cols, rows, channel, pane.credentials);
    const now = useApp.getState().panes[paneId];
    if (!now || now.attempt !== attempt) {
      api.close(opened.sessionId).catch(() => {});
      return;
    }
    // Drop one-shot credentials from memory once the session is up.
    useApp.getState().updatePane(paneId, { status: "open", sessionId: opened.sessionId, credentials: undefined });
    channel.onmessage = receive;
    for (const msg of pending) receive(msg);
    if (useApp.getState().panes[paneId]?.status !== "open") return;
    api.resize(opened.sessionId, e.term.cols, e.term.rows).catch(() => {});
    if (useApp.getState().view === "terminal") e.term.focus();
    if (pane.spec.type === "ssh") useApp.getState().refreshConnections();
  } catch (err) {
    const error = isApiError(err) ? err : { code: "error", message: String(err) };
    // Keep typed credentials only across a host-key confirmation, so trusting the
    // key doesn't ask for the password again; otherwise drop them.
    const keep = error.code === "hostKeyUnknown" || error.code === "hostKeyChanged";
    useApp.getState().updatePane(paneId, { status: "error", error, credentials: keep ? useApp.getState().panes[paneId]?.credentials : undefined });
    if (!["hostKeyUnknown", "hostKeyChanged", "needsPassword", "keyNeedsPassphrase", "auth"].includes(error.code)) {
      e.term.write(`\x1b[31m${error.message}\x1b[0m\r\n`);
    }
  }
}

export function disposeTerminal(paneId: string) {
  const e = entries.get(paneId);
  if (!e) return;
  if (e.resizeTimer) window.clearTimeout(e.resizeTimer);
  e.term.dispose();
  e.host.remove();
  entries.delete(paneId);
}

export function searchPane(paneId: string, q: string, dir: "next" | "prev") {
  const e = entries.get(paneId);
  if (!e || !q) return false;
  const opts = { caseSensitive: false, decorations: { matchOverviewRuler: "#f59e0b", activeMatchColorOverviewRuler: "#2563eb", matchBackground: "#fde68a", activeMatchBackground: "#93c5fd" } };
  return dir === "next" ? e.search.findNext(q, opts) : e.search.findPrevious(q, opts);
}

// Keep xterm options in sync with settings, and free terminals of closed panes.
let started = false;
export function startTerminalSync() {
  if (started) return;
  started = true;
  useApp.subscribe((s, prev) => {
    if (s.settings !== prev.settings) {
      for (const [id, e] of entries) {
        e.term.options.theme = theme();
        e.term.options.fontSize = s.settings.fontSize;
        e.term.options.cursorBlink = !s.settings.lowResource;
        // Recreate the GPU renderer so existing rows repaint with the new colours,
        // and honour low-resource mode (DOM renderer) without a restart.
        if (s.settings.terminalTheme !== prev.settings.terminalTheme || s.settings.lowResource !== prev.settings.lowResource) {
          e.webgl?.dispose();
          e.webgl = null;
          if (!s.settings.lowResource) attachWebgl(e);
        }
        e.term.refresh(0, e.term.rows - 1);
        fitPane(id);
      }
    }
    if (s.panes !== prev.panes) {
      for (const id of entries.keys()) if (!s.panes[id]) disposeTerminal(id);
    }
  });
}
