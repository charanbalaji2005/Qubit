// Commands shared by the menu bar, the toolbar, the command palette and the
// keyboard shortcuts, so every entry point behaves the same way.
import { getCurrentWindow } from "@tauri-apps/api/window";
import { activePane, useApp } from "../store/app";
import { newProfile } from "./api";
import { getEntry } from "./terminals";

const st = () => useApp.getState();

export const commands = {
  newLocalTerminal: () => st().openTab({ type: "local" }),
  newSession: () => st().setNewSession(true),
  duplicate() {
    const p = activePane();
    if (!p || (p.spec.type === "wsl" && p.spec.install)) return;
    st().openTab(p.spec.type === "ssh" ? { type: "ssh", profile: p.spec.profile } : p.spec);
  },
  saveScrollback() {
    const p = activePane();
    const buffer = p && getEntry(p.id)?.term.buffer.active;
    if (!buffer) return;
    const lines: string[] = [];
    for (let i = 0; i < buffer.length; i++) {
      const line = buffer.getLine(i);
      if (!line) continue;
      if (line.isWrapped && lines.length) lines[lines.length - 1] += line.translateToString(true);
      else lines.push(line.translateToString(true));
    }
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/plain" }));
    link.download = "Qubit-" + Date.now() + ".txt";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  },
  newSshConnection: () => st().editConnection(newProfile()),
  closeActivePane() {
    const p = activePane();
    if (p) st().closePane(p.id);
  },
  splitRight: () => st().splitActive("row"),
  splitDown: () => st().splitActive("col"),
  toggleMultiExec() {
    const s = st();
    if (s.activeTab) s.toggleBroadcast(s.activeTab);
  },
  findInTerminal() {
    const p = activePane();
    if (p) st().setSearchOpenFor(p.id);
  },
  clearScrollback() {
    const p = activePane();
    if (p) getEntry(p.id)?.term.clear();
  },
  reconnect() {
    const p = activePane();
    if (p) st().retryPane(p.id);
  },
  copyScreen() {
    const p = activePane();
    const t = p ? getEntry(p.id)?.term : null;
    if (!t) return;
    let text = t.getSelection();
    if (!text) {
      const b = t.buffer.active;
      const lines: string[] = [];
      for (let i = b.viewportY; i < b.viewportY + t.rows; i++) lines.push(b.getLine(i)?.translateToString(true) ?? "");
      text = lines.join("\n").trimEnd();
    }
    navigator.clipboard.writeText(text).then(() => st().toast("success", "Copied to clipboard"));
  },
  toggleSidebar: () => st().setSettings({ sidebar: !st().settings.sidebar }),
  toggleToolbar: () => st().setSettings({ toolbar: !st().settings.toolbar }),
  toggleFocusMode: () => st().setFocusMode(!st().focusMode),
  toggleTerminalTheme: () => st().setSettings({ terminalTheme: st().settings.terminalTheme === "dark" ? "light" : "dark" }),
  fontBigger: () => st().setSettings({ fontSize: Math.min(24, st().settings.fontSize + 1) }),
  fontSmaller: () => st().setSettings({ fontSize: Math.max(9, st().settings.fontSize - 1) }),
  fontReset: () => st().setSettings({ fontSize: 13 }),
  openSettings: () => st().setSettingsOpen(true),
  openPalette: () => st().setPalette(true),
  goHome: () => st().goHome(),
  exit: () => getCurrentWindow().close(),
};
