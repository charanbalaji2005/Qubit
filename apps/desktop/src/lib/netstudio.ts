// Typed wrappers for the Network Studio commands (src-tauri/src/netstudio.rs,
// engine in crates/qubit-net).
import { Channel, invoke } from "@tauri-apps/api/core";
import { errorMessage, isApiError, type ApiError } from "./api";

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(cmd, args);
  } catch (e) {
    if (isApiError(e)) throw e;
    throw { code: "error", message: errorMessage(e) } satisfies ApiError;
  }
}

export interface Timings { dnsMs: number; connectMs: number; tlsMs: number | null; ttfbMs: number | null; totalMs: number }
export interface CertInfo {
  subject: string;
  issuer: string;
  serial: string;
  notBefore: string;
  notAfter: string;
  daysLeft: number;
  expired: boolean;
  notYetValid: boolean;
  sans: string[];
  signatureAlgorithm: string;
  publicKey: string;
  sha256: string;
  isCa: boolean;
  selfSigned: boolean;
}
export interface TlsInfo { version: string; cipher: string; trusted: boolean; trustError: string | null; chain: CertInfo[] }
export interface TlsReport { host: string; port: number; address: string; tls: TlsInfo; timings: Timings }
export interface HttpHop {
  url: string;
  address: string;
  httpVersion: string;
  status: number;
  reason: string;
  headers: [string, string][];
  location: string | null;
  timings: Timings;
  tls: TlsInfo | null;
}
export interface HttpProbe { hops: HttpHop[]; error: string | null }
export interface RdapResult {
  kind: "domain" | "ip" | "autnum";
  query: string;
  source: string;
  handle: string | null;
  name: string | null;
  status: string[];
  events: [string, string][];
  entities: { roles: string[]; name: string; handle: string }[];
  nameservers: string[];
  range: string | null;
  country: string | null;
  raw: string;
}
export interface SocketEntry {
  protocol: "TCP" | "UDP";
  localAddr: string;
  localPort: number;
  remoteAddr: string | null;
  remotePort: number | null;
  state: string;
  pid: number | null;
  process: string | null;
}
export interface Hop { hop: number; addresses: string[]; rtts: string[] }
export type TraceEvent =
  | { kind: "started"; program: string }
  | { kind: "line"; text: string; hop: Hop | null }
  | { kind: "done"; code: number | null }
  | { kind: "error"; message: string };

export const netStudio = {
  tls: (target: string) => call<TlsReport>("net_tls", { target }),
  http: (url: string, method: "HEAD" | "GET", follow: boolean) => call<HttpProbe>("net_http", { url, method, follow }),
  rdap: (query: string) => call<RdapResult>("net_rdap", { query }),
  wol: (mac: string, broadcast: string | null, port: number) => call<string>("net_wol", { mac, broadcast, port }),
  sockets: () => call<SocketEntry[]>("net_sockets"),
  publicIp: () => call<string>("net_public_ip"),
  traceStart: (host: string, maxHops: number, onEvent: (e: TraceEvent) => void) => {
    const channel = new Channel<TraceEvent>();
    channel.onmessage = onEvent;
    return call<string>("net_traceroute_start", { host, maxHops, channel });
  },
  traceStop: (id: string) => call<void>("net_traceroute_stop", { id }),
};

/** Filters socket rows by free text over address, port, state and process. */
export function filterSockets(rows: SocketEntry[], text: string, listeningOnly: boolean): SocketEntry[] {
  const q = text.trim().toLowerCase();
  return rows.filter((r) => {
    if (listeningOnly && !(r.state === "Listen" || r.protocol === "UDP")) return false;
    if (!q) return true;
    const hay = `${r.protocol} ${r.localAddr}:${r.localPort} ${r.remoteAddr ?? ""}:${r.remotePort ?? ""} ${r.state} ${r.process ?? ""} ${r.pid ?? ""}`.toLowerCase();
    return q.split(/\s+/).every((w) => hay.includes(w));
  });
}
