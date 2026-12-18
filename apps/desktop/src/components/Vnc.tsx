import { Channel, invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import type RFB from "@novnc/novnc";
import { api, errorMessage, type TermMsg } from "../lib/api";
import { decodeBase64 } from "../lib/format";
import { Button, Input } from "./ui";

type Destination = { host:string; port:number; username?:string };

/** noVNC accepts a raw binary transport. No proxy or listening port needed. */
export class DesktopChannel {
  protocol = "";
  binaryType = "arraybuffer";
  readyState = 0;
  onerror: (e: Event) => void = () => {};
  onmessage: (e: MessageEvent) => void = () => {};
  onopen: () => void = () => {};
  onclose: (e: CloseEvent) => void = () => {};
  private id = "";
  private writes = Promise.resolve();

  async connect({ host, port }: Destination) {
    const channel = new Channel<TermMsg>();
    const early: TermMsg[] = [];
    const read = (m:TermMsg) => {
      if (this.readyState !== 1) return;
      if (m.type === "exit") this.close();
      else this.onmessage(new MessageEvent("message",{data:decodeBase64(m.data).buffer}));
    };
    channel.onmessage = m => early.push(m);
    const session = await api.open({type:"client",protocol:"raw",host,port,user:""},80,24,channel);
    if (this.readyState === 3) return api.close(session.sessionId);
    this.id = session.sessionId;
    this.readyState = 1;
    channel.onmessage = read;
    this.onopen();
    early.forEach(read);
  }
  send(data:Uint8Array) {
    const bytes = Array.from(data);
    this.writes = this.writes.then(async () => {
      if (this.readyState === 1) await invoke("stream_write",{sessionId:this.id,bytes});
    }).catch(() => this.close());
  }
  close() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    if (this.id) void api.close(this.id).catch(() => {});
    this.onclose(new CloseEvent("close"));
  }
}

export function VncHost() {
  const [destination,setDestination] = useState<Destination>();
  useEffect(()=>{
    const show = (event:Event) => setDestination((event as CustomEvent<Destination>).detail);
    window.addEventListener("qubit:vnc",show);
    return () => window.removeEventListener("qubit:vnc",show);
  },[]);
  return destination ? <Viewer target={destination} close={()=>setDestination(undefined)}/> : null;
}

function Viewer({target,close}:{target:Destination;close:()=>void}) {
  const screen=useRef<HTMLDivElement>(null);
  const viewer=useRef<RFB | null>(null);
  const [status,setStatus]=useState("Connecting…");
  const [auth,setAuth]=useState(false);
  const [username,setUsername]=useState(target.username ?? "");
  const [password,setPassword]=useState("");
  useEffect(()=>{
    const socket=new DesktopChannel();
    let live=true;
    void import("@novnc/novnc").then(async ({default:module})=>{
      if (!live || !screen.current) return;
      const Rfb = typeof module === "function" ? module : (module as {default:typeof RFB}).default;
      const rfb = new Rfb(screen.current,socket);
      viewer.current=rfb;
      rfb.scaleViewport=true;
      rfb.addEventListener("credentialsrequired",()=>setAuth(true));
      rfb.addEventListener("connect",()=>setStatus("Connected"));
      rfb.addEventListener("disconnect",()=>{if(live){setAuth(false);setStatus("Disconnected");}});
      await socket.connect(target);
    }).catch(e=>{if(live)setStatus(errorMessage(e));});
    return ()=>{live=false; viewer.current?.disconnect();viewer.current=null;socket.close();};
  },[target]);
  return <div role="dialog" aria-label="VNC desktop" className="fixed inset-x-0 top-[30px] bottom-0 z-[90] flex flex-col bg-bg">
    <div className="flex items-center gap-3 bg-chrome p-2">
      <strong>VNC · {target.host}:{target.port}</strong><span className="flex-1">{status}</span>
      <Button disabled={status!=="Connected"} onClick={()=>viewer.current?.sendCtrlAltDel()}>Ctrl + Alt + Del</Button>
      <Button onClick={close}>Close</Button>
    </div>
    {auth && <form className="mx-auto flex max-w-lg items-end gap-2 p-3" onSubmit={e=>{
      e.preventDefault();viewer.current?.sendCredentials({username,password});setPassword("");setAuth(false);
    }}>
      <label>Username<Input value={username} onChange={e=>setUsername(e.target.value)}/></label>
      <label>Password<Input autoFocus type="password" value={password} onChange={e=>setPassword(e.target.value)}/></label>
      <Button type="submit">Connect</Button>
    </form>}
    <div ref={screen} className="min-h-0 flex-1 overflow-hidden bg-black"/>
  </div>;
}
