// Macros (saved command snippets): the full manager and the compact side-panel list.
import clsx from "clsx";
import { Play, Plus, ScrollText, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api, errorMessage, type Snippet } from "../lib/api";
import { paneIds } from "../lib/layout";
import { useActivePane, useApp } from "../store/app";
import { Button, Empty, Input } from "./ui";

const CHANGED = "qubit:snippets-changed";

/** Send a snippet to the active pane, or to every pane of the tab when MultiExec is on. */
export function runSnippet(s: Snippet, enter: boolean) {
  const st = useApp.getState();
  const tab = st.tabs.find((t) => t.id === st.activeTab);
  if (!tab) return st.toast("error", "Open a terminal first");
  const targets = tab.broadcast ? paneIds(tab.layout) : [tab.activePane];
  let sent = 0;
  for (const id of targets) {
    const p = st.panes[id];
    if (p?.sessionId && p.status === "open") {
      api.write(p.sessionId, s.command + (enter ? "\r" : ""));
      sent++;
    }
  }
  if (tab.broadcast) api.broadcastAudit(targets.map((id) => st.panes[id]?.title ?? id), s.command);
  if (!sent) st.toast("error", "No open session in the active tab");
  else st.toast("success", `Sent "${s.name}" to ${sent} pane${sent > 1 ? "s" : ""}`);
}

function useSnippets() {
  const [list, setList] = useState<Snippet[]>([]);
  const load = useCallback(() => {
    api.snippets().then(setList).catch((e) => useApp.getState().toast("error", errorMessage(e)));
  }, []);
  useEffect(() => {
    load();
    window.addEventListener(CHANGED, load);
    return () => window.removeEventListener(CHANGED, load);
  }, [load]);
  return list;
}

const changed = () => window.dispatchEvent(new Event(CHANGED));

/** Full macro manager (Tools → Macros). */
export function SnippetsPanel() {
  const list = useSnippets();
  const [draft, setDraft] = useState<Snippet | null>(null);
  const toast = useApp((s) => s.toast);
  const pane = useActivePane();

  return (
    <div className="flex min-h-0 flex-col">
      <div className="flex items-center justify-between pb-2">
        <span className="text-[12px] text-muted">{pane ? `Runs in the active tab: ${pane.title}` : "Open a terminal to run macros."}</span>
        <Button size="sm" icon={<Plus size={12} />} onClick={() => setDraft({ id: "", name: "", command: "", description: "" })}>New macro</Button>
      </div>
      {draft && (
        <form
          className="mb-3 space-y-2 rounded-[3px] border border-border bg-bg p-2.5"
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await api.saveSnippet(draft);
              setDraft(null);
              changed();
            } catch (err) {
              toast("error", errorMessage(err));
            }
          }}
        >
          <Input autoFocus placeholder="Name (e.g. Disk usage)" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
          <textarea
            placeholder="Command, e.g. df -h"
            value={draft.command}
            spellCheck={false}
            onChange={(e) => setDraft({ ...draft, command: e.target.value })}
            className="h-20 w-full resize-none rounded-[2px] border border-border-strong bg-[#1b1b1c] p-1.5 font-mono text-[12px] text-fg outline-none focus:border-accent"
          />
          <div className="flex justify-end gap-1.5">
            <Button size="sm" variant="ghost" onClick={() => setDraft(null)}>Cancel</Button>
            <Button size="sm" variant="primary" type="submit" disabled={!draft.name.trim() || !draft.command.trim()}>Save</Button>
          </div>
        </form>
      )}
      {list.length === 0 && !draft && <Empty icon={<ScrollText size={22} />} title="No macros yet">Save commands you run often, then send them to one pane or to every pane with MultiExec.</Empty>}
      {list.length > 0 && (
        <table className="w-full text-[12px]">
          <thead>
            <tr className="border-b border-border text-left text-[11px] text-muted">
              <th className="py-1 pr-3 font-normal">Name</th>
              <th className="py-1 pr-3 font-normal">Command</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {list.map((s) => (
              <tr key={s.id} className="group border-b border-border last:border-0 hover:bg-raised">
                <td className="w-48 py-1.5 pr-3 font-medium">{s.name}</td>
                <td className="max-w-0 truncate py-1.5 pr-3 font-mono text-[11.5px] text-fg-2" title={s.command}>{s.command}</td>
                <td className="w-44 py-1 text-right">
                  <div className="flex justify-end gap-1">
                    <Button size="sm" variant="ghost" onClick={() => runSnippet(s, false)} title="Type without pressing Enter">Insert</Button>
                    <Button size="sm" variant="ghost" icon={<Trash2 size={12} />} aria-label="Delete" title="Delete" onClick={() => api.deleteSnippet(s.id).then(changed)} />
                    <Button size="sm" variant="primary" icon={<Play size={11} />} onClick={() => runSnippet(s, true)}>Run</Button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

/** Compact list for the side panel: double-click a macro to run it. */
export function MacrosList() {
  const list = useSnippets();
  const [sel, setSel] = useState<string | null>(null);
  if (list.length === 0) {
    return (
      <Empty icon={<ScrollText size={20} />} title="No macros">
        <button className="text-info hover:underline" onClick={() => useApp.getState().setView("macros")}>Create a macro</button> to replay commands in one click.
      </Empty>
    );
  }
  return (
    <div className="py-1">
      {list.map((s) => (
        <div
          key={s.id}
          tabIndex={0}
          onClick={() => setSel(s.id)}
          onDoubleClick={() => runSnippet(s, true)}
          onKeyDown={(e) => e.key === "Enter" && runSnippet(s, true)}
          title={`${s.command}\n\nDouble-click to run`}
          className={clsx("group flex h-[22px] items-center gap-1.5 px-2 outline-none", sel === s.id ? "bg-select" : "hover:bg-raised")}
        >
          <ScrollText size={13} className="shrink-0 text-[#e0679a]" />
          <span className="min-w-0 flex-1 truncate">{s.name}</span>
          <button aria-label={`Run ${s.name}`} title="Run" className="hidden rounded-[2px] p-0.5 text-ok hover:bg-hover group-hover:block" onClick={(e) => { e.stopPropagation(); runSnippet(s, true); }}>
            <Play size={11} />
          </button>
        </div>
      ))}
    </div>
  );
}
