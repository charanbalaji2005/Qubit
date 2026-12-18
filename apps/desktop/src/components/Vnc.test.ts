import { expect, test, vi } from "vitest";
import { api } from "../lib/api";
import { DesktopChannel } from "./Vnc";
import { invoke } from "@tauri-apps/api/core";

vi.mock("@tauri-apps/api/core",()=>({Channel:class {}, invoke:vi.fn().mockResolvedValue(undefined)}));

test("VNC delivers early binary data after open and preserves outgoing frames", async ()=>{
  vi.spyOn(api,"open").mockImplementation(async (_,__,___,channel)=>{
    channel.onmessage({type:"data",data:btoa("\0\xff")});
    return {sessionId:"v",title:"v",kind:"stream"};
  });
  const closed=vi.spyOn(api,"close").mockResolvedValue(undefined);
  const channel=new DesktopChannel();
  const seen:number[]=[];
  channel.onopen=()=>seen.push(1);
  channel.onmessage=e=>seen.push(...new Uint8Array(e.data));
  await channel.connect({host:"localhost",port:5900});
  expect(seen).toEqual([1,0,255]);
  const data=new Uint8Array([255,0]);
  channel.send(data);
  data.fill(5);
  await Promise.resolve();
  expect(invoke).toHaveBeenCalledWith("stream_write",{sessionId:"v",bytes:[255,0]});
  channel.close();
  channel.close();
  expect(closed).toHaveBeenCalledTimes(1);
  vi.restoreAllMocks();
});
