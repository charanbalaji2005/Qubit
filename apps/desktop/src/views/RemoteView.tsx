import { MonitorSmartphone, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { AppIcon, ViewHeader } from "../components/icons";
import { launchRemote, loadRemoteBookmarks, type RemoteBookmark } from "../components/SessionDialogs";
import { Badge, Button, Empty, Section } from "../components/ui";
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
      <div className="mx-auto max-w-[980px] space-y-4 p-5">
        <ViewHeader
          icon="remote"
          title="Remote desktops"
          subtitle="RDP and VNC sessions, opened in your system's remote desktop client."
          actions={
            <>
              <Button icon={<Plus size={13} />} onClick={() => setRemoteDialog({ protocol: "vnc" })}>New VNC…</Button>
              <Button variant="primary" icon={<Plus size={13} />} onClick={() => setRemoteDialog({ protocol: "rdp" })}>New RDP…</Button>
            </>
          }
        />
        <Section title={`Recent remote desktops (${list.length})`}>
          {list.length === 0 ? (
            <Empty icon={<MonitorSmartphone size={22} />} title="No remote desktops yet">Open an RDP or VNC host and it stays here for one-click access.</Empty>
          ) : (
            <div className="rounded-[2px] border border-border bg-bg">
              {list.map((r) => (
                <button key={`${r.protocol}${r.host}${r.port}`} onClick={() => launchRemote(r)} className="flex h-[28px] w-full items-center gap-2 border-b border-border px-2 text-left last:border-0 hover:bg-raised">
                  <AppIcon id="remote" size={14} />
                  <span className="font-medium">{r.host}</span>
                  <Badge tone={r.protocol === "rdp" ? "info" : "neutral"}>{r.protocol.toUpperCase()}</Badge>
                  <span className="ml-auto text-[11.5px] text-muted">port {r.port}{r.username ? ` · ${r.username}` : ""} · {ago(r.at)}</span>
                </button>
              ))}
            </div>
          )}
        </Section>
        <p className="text-[11.5px] text-muted">An embedded RDP/VNC viewer is planned; today Qubit hands sessions to Remote Desktop Connection, Screen Sharing, FreeRDP, Remmina or TigerVNC.</p>
      </div>
    </div>
  );
}
