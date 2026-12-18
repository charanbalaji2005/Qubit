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
import { api, isApiError, type OpenSpec, type TermMsg } from "./api";
import { ABOUT_URI, HELP_URI, renderBanner } from "./banner";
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
  background: "#141414",
  foreground: "#e6e6e6",
  cursor: "#f0f0f0",
  cursorAccent: "#141414",
  selectionBackground: "#2f80ed66",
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

/** Open a terminal link on Ctrl/Cmd+click; plain clicks keep selecting text. */
export function activateLink(ev: MouseEvent, uri: string) {
  if (!(ev.ctrlKey || ev.metaKey)) return;
  if (uri === HELP_URI) useApp.getState().setHelpDialog("shortcuts");
  else if (uri === ABOUT_URI) useApp.getState().setHelpDialog("about");
  else if (/^https?:\/\//i.test(uri)) openUrl(uri).catch(() => {});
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
    fontFamily: '"JetBrains Mono", "Cascadia Mono", Consolas, "SF Mono", Menlo, monospace',
    fontSize: settings.fontSize,
    lineHeight: 1.15,
    scrollback: settings.scrollback,
    cursorBlink: !settings.lowResource,
    cursorStyle: "block",
    theme: theme(),
    macOptionIsMeta: true,
    rightClickSelectsWord: false,
    // OSC 8 links (the banner's help/website links, and programs that print
    // hyperlinks). Like plain URLs they open on Ctrl/Cmd+click only.
    linkHandler: { activate: (ev, uri) => activateLink(ev, uri), allowNonHttpProtocols: true },
  });
  const fit = new FitAddon();
  const search = new SearchAddon();
  term.loadAddon(fit);
  term.loadAddon(search);
  const uni = new Unicode11Addon();
  term.loadAddon(uni);
  term.unicode.activeVersion = "11";
  term.loadAddon(new WebLinksAddon((ev, uri) => activateLink(ev, uri)));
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

let appVersion: Promise<string | null> | null = null;
let windowsBuild: Promise<number | undefined> | null = null;

const isWindows = typeof navigator !== "undefined" && /Windows/i.test(navigator.userAgent);
const STREAM_PROTOCOLS = ["serial", "telnet", "rlogin", "raw"];

/** Sessions the backend runs in a Windows pseudo console (ConPTY). */
export function usesConpty(spec: OpenSpec, windows = isWindows): boolean {
  if (!windows || spec.type === "ssh") return false;
  return !(spec.type === "client" && STREAM_PROTOCOLS.includes(spec.protocol));
}

/** Windows build number from the kernel field ("26100", or "10.0.26100"). */
export function parseWindowsBuild(kernel: string | null | undefined): number | undefined {
  const runs = kernel?.match(/\d{4,}/g);
  const n = runs ? Number(runs[runs.length - 1]) : NaN;
  return Number.isFinite(n) ? n : undefined;
}

/**
 * Tell xterm the pane is fed by ConPTY. ConPTY keeps its screen anchored to
 * the top when the pane grows and repaints after a resize; without this hint
 * xterm pulls scrollback into view on every resize (splits, closing a split,
 * resizing the window) and the prompt lands on the wrong rows.
 */
async function applyPtyHints(e: Entry, spec: OpenSpec) {
  if (!usesConpty(spec)) return;
  windowsBuild ??= api.systemSummary().then((s) => parseWindowsBuild(s.kernel), () => undefined);
  const buildNumber = await windowsBuild;
  e.term.options.windowsPty = buildNumber ? { backend: "conpty", buildNumber } : { backend: "conpty" };
}

/**
 * Welcome box for local and WSL sessions. Every value is read from the system
 * at open time; nothing is invented.
 */
async function writeBanner(e: Entry, pane: { title: string; spec: OpenSpec }) {
  try {
    appVersion ??= api.appInfo().then((i) => i.version, () => null);
    const [s, version] = await Promise.all([api.systemSummary(), appVersion]);
    const spec = pane.spec;
    const shells = useApp.getState().shells;
    const shell = spec.type === "local" ? (shells.find((x) => x.id === spec.shellId) ?? shells.find((x) => x.isDefault)) : undefined;
    const lines = renderBanner({
      version,
      kind: spec.type === "wsl" ? "wsl" : "local",
      shell: pane.title,
      program: shell?.program.split(/[\\/]/).pop() ?? null,
      distro: spec.type === "wsl" ? spec.name : undefined,
      ...s,
    }, e.term.cols);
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
  await applyPtyHints(e, pane.spec);
  if (attempt > 0) e.term.write("\r\n");
  const bannered = pane.spec.type === "local" || (pane.spec.type === "wsl" && !pane.spec.install);
  if (attempt === 0 && bannered && s.settings.banner) {
    const os = await writeBanner(e, pane);
    if (os && pane.spec.type === "local") useApp.getState().updatePane(paneId, { os });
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
    const spec = pane.spec;
    const install = spec.type === "wsl" && spec.install ? spec.name :
      spec.type === "linux" && !(await api.containers(spec.engine)).some(c => c.name.split(",").includes("qubit-" + spec.distroId)) ? spec.distroId : null;
    if (install) {
      const approved = await ask(`Set up ${install} on this computer? This may download a Linux image and use disk space. You can keep using remote sessions without installing it.`,
        { title: "Optional local environment", okLabel: "Set up", cancelLabel: "Skip" });
      const current = useApp.getState().panes[paneId];
      if (!current || current.attempt !== attempt) return;
      if (!approved) {
        e.term.write("Setup skipped. No environment was installed.\r\n");
        useApp.getState().updatePane(paneId, { status: "exited", sessionId: null });
        return;
      }
    }
    const opened = await api.open(spec, cols, rows, channel, pane.credentials);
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
    if (pane.spec.type === "ssh") {
      useApp.getState().refreshConnections();
      // Like classic SSH suites, show the remote file browser once logged in.
      const st = useApp.getState();
      if (st.settings.followSftp && st.settings.sidebar && !pane.spec.shareSessionId && st.sideTab === "sessions") st.setSideTab("sftp");
    }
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
  const opts = { caseSensitive: false, decorations: { matchOverviewRuler: "#e5a33a", activeMatchColorOverviewRuler: "#2f80ed", matchBackground: "#7a5a1a", activeMatchBackground: "#2f80ed" } };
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
