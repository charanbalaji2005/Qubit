import { create } from "zustand";
import { api, type ConnectionProfile, type Credentials, type OpenSpec, type ShellInfo } from "../lib/api";
import { paneIds, removePane, resizeAt, splitPane, type Dir, type LayoutNode } from "../lib/layout";

export type View = "terminal" | "sessions" | "local" | "remote" | "servers" | "containers" | "cloud" | "linux" | "tunnels" | "tools" | "macros" | "kubernetes" | "devops" | "plugins" | "devtools";
/** Tabs of the left side panel. */
export type SideTab = "sessions" | "sftp" | "tools" | "macros" | "monitor";
export type HelpDialog = "shortcuts" | "about" | null;
/** Tool windows opened from the toolbar (network servers, SSH tunnel manager). */
export type Manager = "servers" | "tunnels" | null;
export type PaneStatus = "connecting" | "open" | "exited" | "error";

export interface PaneState {
  id: string;
  spec: OpenSpec;
  title: string;
  status: PaneStatus;
  sessionId: string | null;
  /** Incremented to force the pane to (re)open its session. */
  attempt: number;
  credentials?: Credentials;
  error?: import("../lib/api").ApiError;
  exitCode?: number | null;
  /** OS reported by the session (remote metrics or local system), for icons. */
  os?: string | null;
  /** Output arrived while the pane was not focused. */
  activity?: boolean;
}

export interface Notice {
  id: number;
  kind: "info" | "success" | "error";
  text: string;
  at: number;
}

export interface Tab {
  id: string;
  layout: LayoutNode;
  activePane: string;
  broadcast: boolean;
}

export interface Toast {
  id: number;
  kind: "info" | "success" | "error";
  text: string;
}

export interface Settings {
  terminalTheme: "light" | "dark";
  appearance: "light" | "dark";
  fontSize: number;
  lowResource: boolean;
  metricsInterval: number;
  scrollback: number;
  sidebar: boolean;
  toolbar: boolean;
  banner: boolean;
  /** Switch the side panel to the SFTP browser when an SSH session logs in. */
  followSftp: boolean;
  /** Ask before closing tabs or the window while sessions are still running. */
  confirmClose: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  terminalTheme: "dark",
  appearance: "dark",
  fontSize: 13,
  lowResource: false,
  metricsInterval: 3,
  scrollback: 10000,
  sidebar: true,
  toolbar: true,
  banner: true,
  followSftp: true,
  confirmClose: true,
};

const RECOVER_KEY = "session.last";

/** A pane spec with anything session-specific (shared connection ids) removed, safe to store. */
function storableSpec(spec: OpenSpec): OpenSpec | null {
  switch (spec.type) {
    case "ssh":
      return { type: "ssh", profile: spec.profile };
    case "wsl":
      return spec.install ? null : spec;
    default:
      return spec;
  }
}

let seq = 0;
const uid = (p: string) => `${p}${Date.now().toString(36)}${(seq++).toString(36)}`;

export function specTitle(spec: OpenSpec, shells: ShellInfo[]): string {
  switch (spec.type) {
    case "client":
      return spec.protocol.toUpperCase() + " · " + spec.host;
    case "local":
      return shells.find((s) => s.id === spec.shellId)?.name ?? shells.find((s) => s.isDefault)?.name ?? "Local";
    case "ssh":
      return spec.profile.name || `${spec.profile.username}@${spec.profile.host}`;
    case "linux":
      return spec.distroId;
    case "container":
      return spec.label;
    case "wsl":
      return spec.install ? `Install ${spec.name}` : spec.name;
    case "kube":
      return `${spec.pod} · ${spec.namespace}`;
  }
}

interface AppStore {
  view: View;
  sideTab: SideTab;
  settings: Settings;
  shells: ShellInfo[];
  connections: ConnectionProfile[];
  tabs: Tab[];
  activeTab: string | null;
  panes: Record<string, PaneState>;
  toasts: Toast[];
  paletteOpen: boolean;
  editing: ConnectionProfile | null;
  searchOpenFor: string | null;
  notices: Notice[];
  unread: number;
  newSessionOpen: boolean;
  sessionPreset: "ssh" | "x11" | "local";
  remoteDialog: { protocol: "rdp" | "vnc"; host?: string } | null;
  focusMode: boolean;
  settingsOpen: boolean;
  helpDialog: HelpDialog;
  manager: Manager;
  /** Tabs that were open when the app last ran, for "Recover previous sessions". Emptied once recovered. */
  lastSessions: OpenSpec[];

  setView(v: View): void;
  goHome(): void;
  setSideTab(t: SideTab): void;
  setSettings(p: Partial<Settings>): void;
  loadInitial(): Promise<void>;
  refreshConnections(): Promise<void>;
  openTab(spec: OpenSpec): string;
  splitActive(dir: Dir, spec?: OpenSpec): void;
  closePane(paneId: string): void;
  closeTab(tabId: string): void;
  focusPane(paneId: string): void;
  setActiveTab(id: string): void;
  resizeSplit(tabId: string, path: number[], sizes: number[]): void;
  updatePane(id: string, patch: Partial<PaneState>): void;
  retryPane(id: string, credentials?: Credentials): void;
  toggleBroadcast(tabId: string): void;
  toast(kind: Toast["kind"], text: string): void;
  dismissToast(id: number): void;
  setPalette(open: boolean): void;
  editConnection(p: ConnectionProfile | null): void;
  setSearchOpenFor(paneId: string | null): void;
  markRead(): void;
  setNewSession(open: boolean, preset?: "ssh" | "x11" | "local"): void;
  setRemoteDialog(d: { protocol: "rdp" | "vnc"; host?: string } | null): void;
  setFocusMode(on: boolean): void;
  setSettingsOpen(open: boolean): void;
  setHelpDialog(d: HelpDialog): void;
  setManager(m: Manager): void;
  recoverSessions(): void;
}

export const useApp = create<AppStore>((set, get) => ({
  view: "terminal",
  sideTab: "sessions",
  settings: DEFAULT_SETTINGS,
  shells: [],
  connections: [],
  tabs: [],
  activeTab: null,
  panes: {},
  toasts: [],
  paletteOpen: false,
  editing: null,
  searchOpenFor: null,
  notices: [],
  unread: 0,
  newSessionOpen: false,
  sessionPreset: "ssh",
  remoteDialog: null,
  focusMode: false,
  settingsOpen: false,
  helpDialog: null,
  manager: null,
  lastSessions: [],

  setView: (view) => set({ view }),
  goHome: () => set({ view: "terminal", activeTab: null }),
  setSideTab(sideTab) {
    set({ sideTab });
    if (!get().settings.sidebar) get().setSettings({ sidebar: true });
  },
  setSettings(p) {
    const settings = { ...get().settings, ...p };
    set({ settings });
    api.setSetting("ui", settings).catch(() => {});
  },

  async loadInitial() {
    const [shells, connections, stored] = await Promise.all([
      api.shells().catch(() => [] as ShellInfo[]),
      api.connections().catch(() => [] as ConnectionProfile[]),
      api.settings().catch(() => ({}) as Record<string, unknown>),
    ]);
    const ui = (stored.ui ?? {}) as Partial<Settings>;
    const last = Array.isArray(stored[RECOVER_KEY]) ? (stored[RECOVER_KEY] as OpenSpec[]) : [];
    set({ shells, connections, settings: { ...DEFAULT_SETTINGS, ...ui }, lastSessions: last });
  },

  async refreshConnections() {
    try {
      set({ connections: await api.connections() });
    } catch (e) {
      get().toast("error", String((e as { message?: string }).message ?? e));
    }
  },

  openTab(spec) {
    const paneId = uid("p");
    const tabId = uid("t");
    const pane: PaneState = { id: paneId, spec, title: specTitle(spec, get().shells), status: "connecting", sessionId: null, attempt: 0 };
    set((s) => ({
      panes: { ...s.panes, [paneId]: pane },
      tabs: [...s.tabs, { id: tabId, layout: { type: "pane", paneId }, activePane: paneId, broadcast: false }],
      activeTab: tabId,
      view: "terminal",
    }));
    return paneId;
  },

  splitActive(dir, spec) {
    const { tabs, activeTab, panes } = get();
    const tab = tabs.find((t) => t.id === activeTab);
    if (!tab) {
      get().openTab(spec ?? { type: "local" });
      return;
    }
    const current = panes[tab.activePane];
    // Default: duplicate the active pane's target (a second shell on the same server,
    // sharing its authenticated SSH connection when it is open).
    let newSpec: OpenSpec = spec ?? current?.spec ?? { type: "local" };
    if (!spec && current?.spec.type === "ssh") {
      newSpec = { ...current.spec, shareSessionId: current.status === "open" && current.sessionId ? current.sessionId : undefined };
    }
    const paneId = uid("p");
    const pane: PaneState = { id: paneId, spec: newSpec, title: specTitle(newSpec, get().shells), status: "connecting", sessionId: null, attempt: 0, credentials: current?.credentials };
    set((s) => ({
      panes: { ...s.panes, [paneId]: pane },
      tabs: s.tabs.map((t) => (t.id === tab.id ? { ...t, layout: splitPane(t.layout, t.activePane, paneId, dir), activePane: paneId } : t)),
    }));
  },

  closePane(paneId) {
    const p = get().panes[paneId];
    if (p?.sessionId) api.close(p.sessionId).catch(() => {});
    set((s) => {
      const panes = { ...s.panes };
      delete panes[paneId];
      const tabs: Tab[] = [];
      for (const t of s.tabs) {
        if (!paneIds(t.layout).includes(paneId)) {
          tabs.push(t);
          continue;
        }
        const layout = removePane(t.layout, paneId);
        if (layout) {
          const ids = paneIds(layout);
          tabs.push({ ...t, layout, activePane: ids.includes(t.activePane) ? t.activePane : ids[ids.length - 1] });
        }
      }
      let activeTab = s.activeTab;
      if (activeTab && !tabs.find((t) => t.id === activeTab)) activeTab = tabs.length ? tabs[tabs.length - 1].id : null;
      return { panes, tabs, activeTab };
    });
  },

  closeTab(tabId) {
    const t = get().tabs.find((x) => x.id === tabId);
    if (!t) return;
    for (const id of paneIds(t.layout)) get().closePane(id);
  },

  focusPane(paneId) {
    set((s) => ({
      tabs: s.tabs.map((t) => (paneIds(t.layout).includes(paneId) ? { ...t, activePane: paneId } : t)),
      panes: s.panes[paneId]?.activity ? { ...s.panes, [paneId]: { ...s.panes[paneId], activity: false } } : s.panes,
    }));
  },

  setActiveTab: (id) =>
    set((s) => {
      const tab = s.tabs.find((t) => t.id === id);
      const panes = { ...s.panes };
      if (tab) for (const pid of paneIds(tab.layout)) if (panes[pid]?.activity) panes[pid] = { ...panes[pid], activity: false };
      return { activeTab: id, view: "terminal", panes };
    }),

  resizeSplit(tabId, path, sizes) {
    set((s) => ({ tabs: s.tabs.map((t) => (t.id === tabId ? { ...t, layout: resizeAt(t.layout, path, sizes) } : t)) }));
  },

  updatePane(id, patch) {
    set((s) => (s.panes[id] ? { panes: { ...s.panes, [id]: { ...s.panes[id], ...patch } } } : s));
  },

  retryPane(id, credentials) {
    const p = get().panes[id];
    if (!p) return;
    if (p.sessionId) api.close(p.sessionId).catch(() => {});
    get().updatePane(id, { attempt: p.attempt + 1, status: "connecting", error: undefined, sessionId: null, credentials: credentials ?? p.credentials });
  },

  toggleBroadcast(tabId) {
    set((s) => ({ tabs: s.tabs.map((t) => (t.id === tabId ? { ...t, broadcast: !t.broadcast } : t)) }));
    const t = get().tabs.find((x) => x.id === tabId);
    if (t?.broadcast) {
      const names = paneIds(t.layout).map((id) => get().panes[id]?.title ?? id);
      api.broadcastAudit(names, "(broadcast enabled)").catch(() => {});
    }
  },

  toast(kind, text) {
    const id = Date.now() + Math.random();
    set((s) => ({
      toasts: [...s.toasts.slice(-3), { id, kind, text }],
      notices: [{ id, kind, text, at: Date.now() }, ...s.notices].slice(0, 30),
      unread: s.unread + 1,
    }));
    setTimeout(() => get().dismissToast(id), kind === "error" ? 7000 : 3500);
  },
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
  setPalette: (paletteOpen) => set({ paletteOpen }),
  editConnection: (editing) => set({ editing }),
  setSearchOpenFor: (searchOpenFor) => set({ searchOpenFor }),
  markRead: () => set({ unread: 0 }),
  setNewSession: (newSessionOpen, sessionPreset = "ssh") => set({ newSessionOpen, sessionPreset }),
  setRemoteDialog: (remoteDialog) => set({ remoteDialog }),
  setFocusMode: (focusMode) => set({ focusMode }),
  setSettingsOpen: (settingsOpen) => set({ settingsOpen }),
  setHelpDialog: (helpDialog) => set({ helpDialog }),
  setManager: (manager) => set({ manager }),

  recoverSessions() {
    const { lastSessions, connections, openTab } = get();
    // One-shot: the list describes the previous run, so don't reopen it twice.
    set({ lastSessions: [] });
    for (const spec of lastSessions) {
      // Use the current saved profile so edits made since then apply.
      if (spec.type === "ssh" && spec.profile.id) {
        const current = connections.find((c) => c.id === spec.profile.id);
        if (current) openTab({ type: "ssh", profile: current });
        continue;
      }
      openTab(spec);
    }
  },
}));

// Remember the open tabs (first pane of each) so they can be recovered after a
// restart. An empty set is never saved, so closing every tab keeps the last set.
// Only storage is updated: `lastSessions` keeps describing the previous run
// until it is recovered.
let rememberTimer: number | undefined;
useApp.subscribe((s, prev) => {
  if (s.tabs === prev.tabs) return;
  window.clearTimeout(rememberTimer);
  rememberTimer = window.setTimeout(() => {
    const st = useApp.getState();
    const specs = st.tabs
      .map((t) => st.panes[paneIds(t.layout)[0]]?.spec)
      .filter((x): x is OpenSpec => !!x)
      .map(storableSpec)
      .filter((x): x is OpenSpec => !!x);
    if (specs.length === 0) return;
    api.setSetting(RECOVER_KEY, specs).catch(() => {});
  }, 800);
});

export function activePane(): PaneState | null {
  const s = useApp.getState();
  const tab = s.tabs.find((t) => t.id === s.activeTab);
  return tab ? s.panes[tab.activePane] ?? null : null;
}

export function useActivePane(): PaneState | null {
  return useApp((s) => {
    const tab = s.tabs.find((t) => t.id === s.activeTab);
    return tab ? s.panes[tab.activePane] ?? null : null;
  });
}
