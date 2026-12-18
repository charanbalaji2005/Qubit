// "One or more sessions are currently running" confirmation, shown before tabs
// or the whole window are closed while their sessions are still alive.
import * as Dialog from "@radix-ui/react-dialog";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { CircleCheck, CircleX, X } from "lucide-react";
import { useEffect, useState } from "react";
import { create } from "zustand";
import { paneIds } from "../lib/layout";
import { useApp, type PaneState } from "../store/app";

interface Ask {
  items: string[];
  quitting: boolean;
  resolve: (ok: boolean) => void;
}

const useAsk = create<{ current: Ask | null; set: (a: Ask | null) => void }>((set) => ({
  current: null,
  set: (current) => set({ current }),
}));

const KIND: Record<string, string> = { local: "Terminal", ssh: "SSH", wsl: "WSL", linux: "Linux", container: "Container" };

function running(p: PaneState | undefined): p is PaneState {
  return !!p && (p.status === "open" || p.status === "connecting");
}

/** "Terminal 2: user@host: ~" lines for every running pane in the given tabs (all tabs when omitted). */
export function runningSessions(tabIds?: string[]): string[] {
  const { tabs, panes } = useApp.getState();
  const out: string[] = [];
  tabs.forEach((t, i) => {
    if (tabIds && !tabIds.includes(t.id)) return;
    for (const id of paneIds(t.layout)) {
      const p = panes[id];
      if (running(p)) out.push(`${KIND[p.spec.type] ?? "Session"} ${i + 1}:  ${p.title}`);
    }
  });
  return out;
}

/** Ask the user to confirm; resolves true right away when nothing is running or confirmation is turned off. */
export function confirmClose(items: string[], quitting = false): Promise<boolean> {
  if (!items.length || !useApp.getState().settings.confirmClose) return Promise.resolve(true);
  useAsk.getState().current?.resolve(false);
  return new Promise((resolve) => useAsk.getState().set({ items, quitting, resolve }));
}

/** Close tabs, asking first when any of their sessions is still running. */
export async function closeTabsConfirmed(tabIds: string[]) {
  if (await confirmClose(runningSessions(tabIds))) for (const id of tabIds) useApp.getState().closeTab(id);
}

export function CloseConfirmHost() {
  const current = useAsk((s) => s.current);
  const [dontAsk, setDontAsk] = useState(false);

  useEffect(() => setDontAsk(false), [current]);

  // Window close (title-bar button, Alt+F4, Cmd+Q from the dock menu…).
  useEffect(() => {
    const win = getCurrentWindow();
    const un = win.onCloseRequested(async (e) => {
      e.preventDefault();
      if (await confirmClose(runningSessions(), true)) await win.destroy();
    });
    return () => {
      un.then((f) => f()).catch(() => {});
    };
  }, []);

  const finish = (ok: boolean) => {
    if (ok && dontAsk) useApp.getState().setSettings({ confirmClose: false });
    current?.resolve(ok);
    useAsk.getState().set(null);
  };

  if (!current) return null;
  return (
    <Dialog.Root open onOpenChange={(o) => !o && finish(false)}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/45" />
        <Dialog.Content
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            (document.getElementById("close-confirm-yes") as HTMLButtonElement | null)?.focus();
          }}
          className="anim-pop fixed left-1/2 top-1/2 z-50 w-[464px] max-w-[calc(100vw-32px)] -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-[6px] border border-border-strong bg-panel shadow-pop outline-none"
        >
          <div className="flex h-[30px] items-center pl-3 pr-1">
            <img src="/logo.png" alt="" className="mr-2 h-4 w-4" />
            <Dialog.Title className="flex-1 text-[12px]">Qubit</Dialog.Title>
            <Dialog.Close asChild>
              <button aria-label="Close" className="flex h-[24px] w-[30px] items-center justify-center rounded-[2px] text-fg-2 hover:bg-bad hover:text-white">
                <X size={14} />
              </button>
            </Dialog.Close>
          </div>
          <div className="flex gap-5 px-6 pb-3 pt-4">
            <img src="/logo.png" alt="" className="h-16 w-16 shrink-0 self-start" />
            <div className="min-w-0 flex-1 text-[12.5px] text-fg">
              <Dialog.Description asChild>
                <p>
                  One or more sessions are currently running.
                  <br />
                  {current.quitting ? "Do you want to quit Qubit and close them anyway?" : "Do you want to close the following tab(s) anyway?"}
                </p>
              </Dialog.Description>
              <ul className="scroll-thin mt-3 max-h-[140px] overflow-y-auto">
                {current.items.map((t, i) => (
                  <li key={i} className="truncate" title={t}>{t}</li>
                ))}
              </ul>
              <div className="mt-4 flex gap-14">
                <button
                  id="close-confirm-yes"
                  className="flex h-[30px] w-[66px] items-center justify-center gap-1.5 border border-[#95b6f0] bg-raised hover:bg-hover"
                  onClick={() => finish(true)}
                >
                  <CircleCheck size={16} fill="#43ae51" color="white" /> Yes
                </button>
                <button className="flex h-[30px] w-[74px] items-center justify-center gap-1.5 border border-border-strong bg-raised hover:bg-hover" onClick={() => finish(false)}>
                  <CircleX size={16} fill="#e5443f" color="white" /> No
                </button>
              </div>
            </div>
          </div>
          <label className="flex items-center gap-2 px-3 pb-3 text-[11.5px] text-fg-2">
            <input type="checkbox" checked={dontAsk} onChange={(e) => setDontAsk(e.target.checked)} className="h-3.5 w-3.5" />
            Do not ask me again
          </label>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
