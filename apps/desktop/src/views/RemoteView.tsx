import { MonitorSmartphone, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { IconTile, ViewHeader } from "../components/icons";
import { launchRemote, loadRemoteBookmarks, type RemoteBookmark } from "../components/SessionDialogs";
import { Button, Empty } from "../components/ui";
import { ago } from "../lib/format";
import { useApp } from "../store/app";

export function RemoteView() {
  const { setRemoteDialog } = useApp.getState();
  const [list, setList] = useState<RemoteBookmark[]>([]);
  useEffect(() => {
    const load = () => loadRemoteBookmarks().then(setList);
    load();
    window.addEventListener("qubit:remote-changed", load);
    return () => window.removeEventListener("qubit:remote-changed", load);
  }, []);
  return (
    <div className="scroll-thin h-full overflow-y-auto">
      <div className="mx-auto max-w-[980px] p-7">
        <ViewHeader
          icon="remote"
          title="Remote Desktops"
          subtitle="RDP and VNC sessions, opened in your system's remote desktop client."
          actions={
            <>
              <Button icon={<Plus size={15} />} onClick={() => setRemoteDialog({ protocol: "vnc" })}>VNC</Button>
              <Button variant="primary" icon={<Plus size={15} />} onClick={() => setRemoteDialog({ protocol: "rdp" })}>RDP</Button>
            </>
          }
        />
        <div className="glass rounded-3xl p-4">
          {list.length === 0 ? (
            <Empty icon={<MonitorSmartphone size={18} />} title="No remote desktops yet">Open an RDP or VNC host and it stays here for one-click access.</Empty>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              {list.map((r) => (
                <button key={`${r.protocol}${r.host}${r.port}`} onClick={() => launchRemote(r)} className="q-hover flex items-center gap-3 rounded-2xl border border-line bg-white/80 p-3 text-left hover:-translate-y-0.5 hover:shadow-md">
                  <IconTile icon={MonitorSmartphone} tone={r.protocol === "rdp" ? "blue" : "violet"} size={36} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13.5px] font-semibold">{r.host}</span>
                    <span className="block text-[11.5px] text-mute">{r.protocol.toUpperCase()} · port {r.port}{r.username ? ` · ${r.username}` : ""} · {ago(r.at)}</span>
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
        <p className="mt-3 text-[11.5px] text-faint">An embedded RDP/VNC viewer (IronRDP) is planned; today Qubit hands sessions to Remote Desktop Connection, Screen Sharing, FreeRDP, Remmina or TigerVNC.</p>
      </div>
    </div>
  );
}
