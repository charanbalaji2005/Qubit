// User plugins: typed commands (src-tauri/src/plugins.rs), the permission-checked
// bridge that answers panel messages, and plugin commands.
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { create } from "zustand";
import { activePane, useApp, type PaneState } from "../store/app";
import { api, errorMessage, isApiError, type ApiError } from "./api";
import { xml } from "./xml";
import { devops, type Engine } from "./devops";

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(cmd, args);
  } catch (e) {
    if (isApiError(e)) throw e;
    throw { code: "error", message: errorMessage(e) } satisfies ApiError;
  }
}

export interface PluginCommand { id: string; title: string; send?: string }
export interface Manifest {
  id: string;
  name: string;
  version: string;
  description: string;
  author: string;
  apiVersion: number;
  panel: string | null;
  permissions: string[];
  commands: PluginCommand[];
}
export interface PluginInfo {
  id: string;
  manifest: Manifest | null;
  error: string | null;
  enabled: boolean;
  granted: string[];
  needsConsent: boolean;
  path: string;
}
export interface PluginList { dir: string; apiVersion: number; plugins: PluginInfo[]; permissions: [string, string][] }
export interface TemplateInfo { id: string; name: string; description: string; permissions: string[] }

export const pluginApi = {
  list: () => call<PluginList>("plugins_list"),
  setEnabled: (id: string, enabled: boolean) => call<PluginInfo>("plugins_set_enabled", { id, enabled }),
  templates: () => call<TemplateInfo[]>("plugins_templates"),
  create: (template: string, id: string, name: string) => call<PluginInfo>("plugins_create", { template, id, name }),
  install: (source: string, replace: boolean) => call<PluginInfo>("plugins_install", { source, replace }),
  remove: (id: string) => call<void>("plugins_remove", { id }),
  reveal: (id?: string) => call<void>("plugins_reveal", { id: id ?? null }),
  storageGet: (id: string, key: string) => call<unknown>("plugin_storage_get", { id, key }),
  storageSet: (id: string, key: string, value: unknown) => call<void>("plugin_storage_set", { id, key, value }),
};

/** URL of a file in an enabled plugin, served by the qubitplugin protocol. */
export function pluginUrl(id: string, file: string): string {
  // convertFileSrc gives "http://qubitplugin.localhost/" on Windows and
  // "qubitplugin://localhost/" elsewhere.
  const base = convertFileSrc("", "qubitplugin");
  return base + encodeURIComponent(id) + "/" + file.split("/").map(encodeURIComponent).join("/");
}

/** "some-plugin" from "Some plugin". */
export function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

// ---------------------------------------------------------------- store --

interface QueuedCommand { pluginId: string; command: string }

interface PluginStore {
  list: PluginList | null;
  loading: boolean;
  /** Plugin whose panel is shown on the Plugins page. */
  openId: string | null;
  queue: QueuedCommand[];
  load(): Promise<void>;
  open(id: string | null): void;
  take(pluginId: string): string[];
}

export const usePlugins = create<PluginStore>((set, get) => ({
  list: null,
  loading: false,
  openId: null,
  queue: [],
  async load() {
    set({ loading: true });
    try {
      set({ list: await pluginApi.list() });
    } catch (e) {
      useApp.getState().toast("error", errorMessage(e));
    } finally {
      set({ loading: false });
    }
  },
  open: (openId) => set({ openId }),
  take(pluginId) {
    const mine = get().queue.filter((q) => q.pluginId === pluginId).map((q) => q.command);
    if (mine.length) set((s) => ({ queue: s.queue.filter((q) => q.pluginId !== pluginId) }));
    return mine;
  },
}));

export function enabledPlugins(): PluginInfo[] {
  return (usePlugins.getState().list?.plugins ?? []).filter((p) => p.enabled && p.manifest);
}

/** The terminal a plugin acts on: the focused pane, else the last tab's. */
function targetPane(): PaneState | null {
  const p = activePane();
  if (p) return p;
  const s = useApp.getState();
  const tab = s.tabs[s.tabs.length - 1];
  return tab ? s.panes[tab.activePane] ?? null : null;
}

/** Run a manifest command from the palette or the Plugins menu. */
export async function runPluginCommand(plugin: PluginInfo, command: PluginCommand) {
  const app = useApp.getState();
  try {
    if (!plugin.enabled) throw new Error(`${plugin.manifest?.name ?? plugin.id} is turned off`);
    if (command.send !== undefined) {
      need(plugin, "terminal.send");
      await sendToTerminal(command.send);
      return;
    }
    usePlugins.setState((s) => ({ queue: [...s.queue, { pluginId: plugin.id, command: command.id }], openId: plugin.id }));
    app.setView("plugins");
  } catch (e) {
    app.toast("error", errorMessage(e));
  }
}

async function sendToTerminal(text: string) {
  const pane = targetPane();
  if (!pane?.sessionId || pane.status !== "open") throw new Error("Open a terminal first");
  await api.write(pane.sessionId, text);
}

// --------------------------------------------------------------- bridge --

const THEME_VARS: [string, string][] = [
  ["--q-bg", "--color-bg"],
  ["--q-panel", "--color-panel"],
  ["--q-raised", "--color-raised"],
  ["--q-hover", "--color-hover"],
  ["--q-border", "--color-border"],
  ["--q-fg", "--color-fg"],
  ["--q-muted", "--color-muted"],
  ["--q-accent", "--color-accent"],
  ["--q-ok", "--color-ok"],
  ["--q-warn", "--color-warn"],
  ["--q-bad", "--color-bad"],
  ["--q-font", "--font-sans"],
  ["--q-mono", "--font-mono"],
];

export function pluginTheme() {
  const css = getComputedStyle(document.documentElement);
  const vars: Record<string, string> = {};
  for (const [to, from] of THEME_VARS) {
    const v = css.getPropertyValue(from).trim();
    if (v) vars[to] = v;
  }
  return { mode: useApp.getState().settings.appearance, vars };
}

class Denied extends Error {}

function need(plugin: PluginInfo, permission: string) {
  if (!plugin.granted.includes(permission) || !plugin.manifest?.permissions.includes(permission)) {
    throw new Denied(`Permission "${permission}" was not granted to this plugin`);
  }
}

/** Simple per-plugin rate limit, so a runaway panel cannot flood the app. */
const recent = new Map<string, number[]>();
function limit(plugin: PluginInfo, what: string, max: number, windowMs: number) {
  const key = `${plugin.id}:${what}`;
  const now = Date.now();
  const hits = (recent.get(key) ?? []).filter((t) => now - t < windowMs);
  if (hits.length >= max) throw new Error(`Too many ${what} calls; slow down`);
  hits.push(now);
  recent.set(key, hits);
}

const str = (v: unknown, max: number, what: string): string => {
  if (typeof v !== "string") throw new Error(`${what} must be text`);
  if (v.length > max) throw new Error(`${what} is longer than ${max} characters`);
  return v;
};

/** Answer one call from a plugin panel. Throwing rejects the panel's promise. */
export async function handlePluginCall(plugin: PluginInfo, method: string, params: Record<string, unknown>): Promise<unknown> {
  const app = useApp.getState();
  const m = plugin.manifest!;
  switch (method) {
    case "init":
      return {
        plugin: { id: m.id, name: m.name, version: m.version, permissions: plugin.granted },
        theme: pluginTheme(),
        app: { apiVersion: 1 },
      };
    case "terminal.active": {
      const p = targetPane();
      return p ? { title: p.title, kind: p.spec.type, connected: p.status === "open" } : null;
    }
    case "terminal.send":
      need(plugin, "terminal.send");
      limit(plugin, "terminal.send", 20, 10_000);
      await sendToTerminal(str(params.text, 4096, "text"));
      return null;
    case "ssh.exec": {
      need(plugin, "ssh.exec");
      limit(plugin, "ssh.exec", 30, 10_000);
      const p = targetPane();
      if (!p?.sessionId || p.spec.type !== "ssh" || p.status !== "open") throw new Error("There is no active SSH connection");
      return api.sshExec(p.sessionId, str(params.command, 8192, "command"));
    }
    case "notify": {
      need(plugin, "notify");
      limit(plugin, "notify", 5, 10_000);
      const tone = params.tone === "success" || params.tone === "error" ? params.tone : "info";
      app.toast(tone, `${m.name}: ${str(params.message, 300, "message")}`);
      return null;
    }
    case "storage.get":
      need(plugin, "storage");
      return pluginApi.storageGet(plugin.id, str(params.key, 128, "key"));
    case "storage.set":
      need(plugin, "storage");
      limit(plugin, "storage.set", 50, 10_000);
      await pluginApi.storageSet(plugin.id, str(params.key, 128, "key"), params.value ?? null);
      return null;
    case "clipboard.write":
      need(plugin, "clipboard.write");
      await navigator.clipboard.writeText(str(params.text, 1_000_000, "text"));
      return null;
    case "open.url": {
      need(plugin, "open.url");
      limit(plugin, "open.url", 3, 10_000);
      const url = new URL(str(params.url, 2048, "url"));
      if (url.protocol !== "https:") throw new Error("Only https:// links can be opened");
      await openUrl(url.toString());
      return null;
    }
    case "devops.containers": {
      need(plugin, "devops.read");
      const engine = params.engine === "podman" ? "podman" : "docker";
      return api.containers(engine as Engine);
    }
    case "devops.kubeContexts":
      need(plugin, "devops.read");
      return devops.kubeConfig();
    case "devops.pods": {
      need(plugin, "devops.read");
      const context = str(params.context, 253, "context");
      const ns = params.namespace == null ? null : str(params.namespace, 63, "namespace");
      const rows = await devops.kubeList(context, ns, "pods");
      return rows.map((r) => ({
        name: r.name,
        namespace: r.namespace,
        status: r.status,
        tone: r.tone,
        ready: r.cells.find(([k]) => k === "Ready")?.[1] ?? "",
        restarts: Number(r.cells.find(([k]) => k === "Restarts")?.[1] ?? 0),
        age: r.cells.find(([k]) => k === "Age")?.[1] ?? "",
        containers: r.containers,
      }));
    }
    // XML engine: pure computation on text the plugin already holds, so no
    // permission is needed; rate- and size-limited like everything else.
    case "xml.check":
    case "xml.format":
    case "xml.minify":
    case "xml.toJson":
    case "xml.query": {
      limit(plugin, "xml", 20, 10_000);
      const text = str(params.text, 8 * 1024 * 1024, "text");
      if (method === "xml.check") return xml.check(text);
      if (method === "xml.query") return xml.query(text, str(params.expr, 4096, "expr"));
      if (method === "xml.toJson") return xml.toJson(text);
      if (method === "xml.minify") return xml.minify(text, params.keepComments === true);
      const o = (params.options ?? {}) as Record<string, unknown>;
      const indent = o.indent === null ? null : typeof o.indent === "string" && /^[ \t]{0,16}$/.test(o.indent) ? o.indent : "  ";
      return xml.format(text, {
        indent,
        collapseEmpty: o.collapseEmpty === true,
        keepComments: o.keepComments !== false,
        wrapWidth: typeof o.wrapWidth === "number" && o.wrapWidth >= 0 ? Math.floor(o.wrapWidth) : 0,
      });
    }
    default:
      throw new Error(`Unknown method "${method}"`);
  }
}
