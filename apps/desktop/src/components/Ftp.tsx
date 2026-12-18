import { invoke } from "@tauri-apps/api/core";
import { ask } from "@tauri-apps/plugin-dialog";
import { useEffect, useState } from "react";
import { decodeBase64 } from "../lib/format";
import { Button, Field, Input, Modal } from "./ui";

export function FtpHost(){
  const [target,setTarget]=useState<{host:string;port:number}>();
  useEffect(()=>{
    const show=(e:Event)=>setTarget((e as CustomEvent).detail);
    window.addEventListener("qubit:ftp",show);
    return ()=>window.removeEventListener("qubit:ftp",show);
  },[]);
  return target ? <Ftp {...target} close={()=>setTarget(undefined)}/> : null;
}

function Ftp({host,port,close}:{host:string;port:number;close:()=>void}){
  const [user,setUser]=useState("anonymous");
  const [password,setPassword]=useState("");
  const [path,setPath]=useState("/");
  const [names,setNames]=useState<string[]>([]);
  const [busy,setBusy]=useState(false);
  const [status,setStatus]=useState("FTP is unencrypted. Use SFTP for sensitive data.");
  const join=(name:string)=>name.startsWith("/") ? name : path.replace(/\/$/,"")+"/"+name;
  async function run(action:"list"|"get"|"put",name:string,file?:File){
    if(busy)return;
    setBusy(true);
    try{
      let data;
      if(file){
        if(file.size>16*1024*1024)throw new Error("Maximum file size is 16 MiB.");
        if(!await ask("Upload to "+name+"? This replaces any existing file.",{title:"FTP upload",kind:"warning"}))return;
        const bytes=new Uint8Array(await file.arrayBuffer());
        const chunks:string[]=[];
        for(let i=0;i<bytes.length;i+=8192) chunks.push(String.fromCharCode(...bytes.subarray(i,i+8192)));
        data=btoa(chunks.join(""));
      }
      const result=await invoke<string>("ftp_transfer",{request:{host,port,user,password,path:name,action,data}});
      if(action==="list"){
        const rows=result.split(/\r?\n/).filter(s=>s&&s!=="."&&s!=="..");
        setNames(rows);setPath(name);setStatus(rows.length+" entries");
      }else if(action==="get"){
        const a=document.createElement("a");
        a.href=URL.createObjectURL(new Blob([new Uint8Array(decodeBase64(result))]));
        a.download=name.split("/").pop()||"download";
        a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
        setStatus("Download requested");
      }else setStatus("Upload complete. Refresh to see changes.");
    }catch(e){setStatus(String(e));}finally{setBusy(false);}
  }
  return <Modal open onOpenChange={o=>{if(!o)close();}} title={"FTP · "+host+":"+port} width={680}>
    <fieldset disabled={busy}>
      <form className="flex items-end gap-2" onSubmit={e=>{e.preventDefault();void run("list",path);}}>
        <Field label="User"><Input value={user} onChange={e=>setUser(e.target.value)}/></Field>
        <Field label="Password"><Input type="password" value={password} onChange={e=>setPassword(e.target.value)}/></Field>
        <Field label="Remote directory"><Input value={path} onChange={e=>{setPath(e.target.value);setNames([]);}}/></Field>
        <Button type="submit">Refresh</Button>
      </form>
      <div className="my-3 flex items-center justify-between">
        <Button onClick={()=>run("list",path.replace(/\/?[^/]+\/?$/,"")||"/")}>Parent directory</Button>
        <label>Upload (16 MiB max) <input type="file" onChange={e=>{const f=e.target.files?.[0];if(f)void run("put",join(f.name),f);e.target.value="";}}/></label>
      </div>
      <div className="h-64 overflow-auto border border-border bg-bg">
        {names.map(name=><div key={name} className="flex items-center gap-2 border-b border-border p-1">
          <span className="flex-1 truncate">{name}</span>
          <Button onClick={()=>run("list",join(name))}>Open directory</Button>
          <Button onClick={()=>run("get",join(name))}>Download</Button>
        </div>)}
      </div>
    </fieldset>
    <p role="status" className="mt-2">{busy?"Transferring…":status}</p>
  </Modal>;
}
