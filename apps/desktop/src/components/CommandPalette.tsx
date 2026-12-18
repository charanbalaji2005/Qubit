import * as Dialog from "@radix-ui/react-dialog";
import clsx from "clsx";
import { Box, Braces, Columns2, GitBranch, House, Keyboard, Layers, Moon, Plus, Puzzle, Rows2, ScrollText, Search, Server, Settings, Ship, SquareTerminal, Star, Sun, Waypoints, Wrench } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { api, newProfile, type Distro } from "../lib/api";
import { runPluginCommand, usePlugins } from "../lib/plugins";
import { useApp } from "../store/app";

interface Action {
  id: string;
  group: string;
  label: string;
  hint?: string;
  icon: React.ReactNode;
  run: () => void;
}

/** Simple subsequence fuzzy score: higher is better, -1 = no match. */
export function fuzzy(q: string, text: string): number {
  if (!q) return 0;
  const t = text.toLowerCase();
  const s = q.toLowerCase();
  const direct = t.indexOf(s);
  if (direct >= 0) return 1000 - direct;
  let ti = 0;
  let score = 0;
  for (const ch of s) {
    const i = t.indexOf(ch, ti);
    if (i < 0) return -1;
    score += i === ti ? 3 : 1;
    ti = i + 1;
  }
  return score;
}

export function CommandPalette() {
  const open = useApp((s) => s.paletteOpen);
  const connections = useApp((s) => s.connections);
  const shells = useApp((s) => s.shells);
  const settings = useApp((s) => s.settings);
  const st = useApp.getState();
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const [distros, setDistros] = useState<Distro[]>([]);
  const plugins = usePlugins((s) => s.list?.plugins);

  useEffect(() => {
    if (open) {
      setQ("");
      setSel(0);
      api.distros().then(setDistros).catch(() => {});
      usePlugins.getState().load();
    }
  }, [open]);

  const actions: Action[] = useMemo(() => {
    const a: Action[] = [];
    for (const c of connections) a.push({ id: `c${c.id}`, group: "Servers", label: c.name, hint: `${c.username}@${c.host}`, icon: <Server size={14} />, run: () => st.openTab({ type: "ssh", profile: c }) });
    for (const s of shells) a.push({ id: `s${s.id}`, group: "Local", label: `Open ${s.name}`, hint: s.program, icon: <SquareTerminal size={14} />, run: () => st.openTab({ type: "local", shellId: s.id }) });
    for (const p of plugins ?? []) {
      if (!p.enabled || !p.manifest) continue;
      const m = p.manifest;
      if (m.panel) a.push({ id: `pp${p.id}`, group: "Plugins", label: `${m.name}: open panel`, icon: <Puzzle size={14} />, run: () => { usePlugins.getState().open(p.id); st.setView("plugins"); } });
      for (const c of m.commands) a.push({ id: `pc${p.id}/${c.id}`, group: "Plugins", label: `${m.name}: ${c.title}`, icon: <Puzzle size={14} />, run: () => runPluginCommand(p, c) });
    }
    for (const d of distros) a.push({ id: `d${d.id}`, group: "Linux", label: `${d.name} ${d.version}`, hint: d.description, icon: <Layers size={14} />, run: () => st.setView("linux") });
    a.push(
      { id: "new-conn", group: "Actions", label: "New SSH connection", icon: <Plus size={14} />, run: () => st.editConnection(newProfile()) },
      { id: "split-r", group: "Actions", label: "Split pane right", hint: "Ctrl+Shift+D", icon: <Columns2 size={14} />, run: () => st.splitActive("row") },
      { id: "split-d", group: "Actions", label: "Split pane down", hint: "Ctrl+Shift+E", icon: <Rows2 size={14} />, run: () => st.splitActive("col") },
      { id: "theme", group: "Actions", label: settings.terminalTheme === "dark" ? "Use light terminal" : "Use dark terminal", icon: settings.terminalTheme === "dark" ? <Sun size={14} /> : <Moon size={14} />, run: () => st.setSettings({ terminalTheme: settings.terminalTheme === "dark" ? "light" : "dark" }) },
      { id: "v-servers", group: "Go to", label: "Servers", icon: <Server size={14} />, run: () => st.setView("servers") },
      { id: "v-linux", group: "Go to", label: "Linux environments", icon: <Layers size={14} />, run: () => st.setView("linux") },
      { id: "v-tunnels", group: "Go to", label: "Tunnels", icon: <Waypoints size={14} />, run: () => st.setView("tunnels") },
      { id: "v-tools", group: "Go to", label: "Network tools", icon: <Wrench size={14} />, run: () => st.setView("tools") },
      { id: "v-sessions", group: "Go to", label: "Sessions overview", icon: <Star size={14} />, run: () => st.setView("sessions") },
      { id: "v-containers", group: "Go to", label: "Containers", icon: <Box size={14} />, run: () => st.setView("containers") },
      { id: "v-kubernetes", group: "Go to", label: "Kubernetes", icon: <Ship size={14} />, run: () => st.setView("kubernetes") },
      { id: "v-devops", group: "Go to", label: "DevOps: CI/CD and toolchain", icon: <GitBranch size={14} />, run: () => st.setView("devops") },
      ...([
        ["http", "Network: HTTP(S) and TLS certificate check"],
        ["trace", "Network: traceroute"],
        ["sockets", "Network: open ports and connections"],
        ["whois", "Network: WHOIS / RDAP lookup"],
        ["lan", "Network: Wake-on-LAN and public IP"],
      ] as const).map(([tab, label]) => ({
        id: `v-net-${tab}`,
        group: "Go to",
        label,
        icon: <Waypoints size={14} />,
        run: () => {
          localStorage.setItem("qubit.network.tab", tab);
          st.setView("tools");
          window.dispatchEvent(new CustomEvent("qubit:network-tab", { detail: tab }));
        },
      })),
      { id: "v-devtools", group: "Go to", label: "Developer tools: XML studio, JSON, Base64, hashes, JWT", icon: <Braces size={14} />, run: () => st.setView("devtools") },
      { id: "v-plugins", group: "Go to", label: "Plugins", icon: <Puzzle size={14} />, run: () => st.setView("plugins") },
      { id: "v-macros", group: "Go to", label: "Macros", icon: <ScrollText size={14} />, run: () => st.setView("macros") },
      { id: "v-home", group: "Go to", label: "Home", icon: <House size={14} />, run: () => st.goHome() },
      { id: "settings", group: "Actions", label: "Configuration…", icon: <Settings size={14} />, run: () => st.setSettingsOpen(true) },
      { id: "new-session", group: "Actions", label: "New session…", hint: "Ctrl+Shift+N", icon: <Plus size={14} />, run: () => st.setNewSession(true) },
      { id: "shortcuts", group: "Actions", label: "Keyboard shortcuts", icon: <Keyboard size={14} />, run: () => st.setHelpDialog("shortcuts") },
    );
    return a;
  }, [connections, shells, distros, plugins, settings.terminalTheme]); // eslint-disable-line react-hooks/exhaustive-deps

  const results = useMemo(() => {
    if (!q.trim()) return actions.slice(0, 40);
    return actions
      .map((a) => ({ a, s: Math.max(fuzzy(q, a.label), fuzzy(q, a.hint ?? "") - 200) }))
      .filter((x) => x.s >= 0)
      .sort((x, y) => y.s - x.s)
      .slice(0, 40)
      .map((x) => x.a);
  }, [q, actions]);

  const go = (a?: Action) => {
    if (!a) return;
    st.setPalette(false);
    a.run();
  };

  let lastGroup = "";
  return (
    <Dialog.Root open={open} onOpenChange={st.setPalette}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/35" />
        <Dialog.Content className="anim-pop fixed left-1/2 top-[12vh] z-50 w-[600px] max-w-[calc(100vw-32px)] -translate-x-1/2 overflow-hidden rounded-[4px] border border-border-strong bg-panel shadow-pop outline-none">
          <Dialog.Title className="sr-only">Command palette</Dialog.Title>
          <div className="flex items-center gap-2 border-b border-border px-3">
            <Search size={14} className="text-muted" />
            <input
              autoFocus
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setSel(0);
              }}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") { e.preventDefault(); setSel((s) => Math.min(results.length - 1, s + 1)); }
                if (e.key === "ArrowUp") { e.preventDefault(); setSel((s) => Math.max(0, s - 1)); }
                if (e.key === "Enter") go(results[sel]);
              }}
              placeholder="Connect to a server, open a shell, run an action…"
              className="h-[36px] flex-1 bg-transparent text-[13px] text-fg outline-none placeholder:text-faint"
            />
          </div>
          <div className="scroll-thin max-h-[50vh] overflow-y-auto py-1">
            {results.length === 0 && <div className="px-3 py-6 text-center text-[12px] text-muted">No matches</div>}
            {results.map((a, i) => {
              const header = a.group !== lastGroup ? a.group : null;
              lastGroup = a.group;
              return (
                <div key={a.id}>
                  {header && <div className="px-3 pb-0.5 pt-1.5 text-[11px] font-semibold text-muted">{header}</div>}
                  <button
                    onMouseEnter={() => setSel(i)}
                    onClick={() => go(a)}
                    className={clsx("flex h-[26px] w-full items-center gap-2 px-3 text-left text-[12px]", i === sel ? "bg-select text-fg" : "text-fg-2")}
                  >
                    <span className="text-muted">{a.icon}</span>
                    <span>{a.label}</span>
                    {a.hint && <span className="ml-auto truncate pl-4 font-mono text-[11px] text-muted">{a.hint}</span>}
                  </button>
                </div>
              );
            })}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
