import clsx from "clsx";
import { Activity, Calculator, CheckCircle2, CircleAlert, Globe, Network, Radar, Stethoscope } from "lucide-react";
import { useEffect, useState } from "react";
import { DoctorSteps } from "../components/ConnectionDialog";
import { AppIcon, PALETTE, ViewHeader } from "../components/icons";
import { SnippetsPanel } from "../components/Snippets";
import { TunnelsView } from "./TunnelsView";
import { Connections, HttpTls, Traceroute, WakeAndIp, Whois } from "./NetworkStudio";
import { Button, Check, Field, Input, Section, Select, Tabs } from "../components/ui";
import { api, errorMessage, type DnsAnswer, type DoctorStep, type InterfaceInfo, type PingSummary, type PortResult, type SubnetInfo } from "../lib/api";
import { bytes } from "../lib/format";

function useRun<T>() {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<T>) => {
    setBusy(true);
    setError(null);
    try {
      setData(await fn());
    } catch (e) {
      setError(errorMessage(e));
      setData(null);
    } finally {
      setBusy(false);
    }
  };
  return { data, error, busy, run };
}

function Err({ text }: { text: string | null }) {
  return text ? <div className="mt-2 rounded-[2px] border border-bad/50 bg-bad/10 px-2.5 py-1.5 text-[12px] text-[#ffb4b0]">{text}</div> : null;
}

function Ping() {
  const [host, setHost] = useState("");
  const [port, setPort] = useState(443);
  const r = useRun<PingSummary>();
  return (
    <Section title={<span className="flex items-center gap-1.5"><Activity size={14} color={PALETTE.green} /> TCP ping</span>}>
      <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); r.run(() => api.ping(host, port, 5)); }}>
        <Field label="Host" className="flex-1"><Input value={host} placeholder="example.com" onChange={(e) => setHost(e.target.value)} /></Field>
        <Field label="Port" className="w-24"><Input type="number" value={port} onChange={(e) => setPort(Number(e.target.value))} /></Field>
        <Button variant="primary" type="submit" loading={r.busy} disabled={!host}>Ping</Button>
      </form>
      <p className="mt-1.5 text-[11px] text-faint">Measures TCP handshake time, which needs no admin rights (ICMP ping does).</p>
      <Err text={r.error} />
      {r.data && (
        <div className="mt-3 font-mono text-[11.5px]">
          {r.data.results.map((x) => (
            <div key={x.seq} className={x.ms == null ? "text-bad" : "text-fg-2"}>
              seq={x.seq} {x.addr ?? ""} {x.ms != null ? `time=${x.ms.toFixed(1)} ms` : x.error}
            </div>
          ))}
          <div className="mt-1.5 font-sans text-[12px] text-muted">
            {r.data.received}/{r.data.sent} received
            {r.data.avgMs != null && ` · min ${r.data.minMs!.toFixed(1)} / avg ${r.data.avgMs.toFixed(1)} / max ${r.data.maxMs!.toFixed(1)} ms`}
          </div>
        </div>
      )}
    </Section>
  );
}

function Dns() {
  const [name, setName] = useState("");
  const [type, setType] = useState("A");
  const r = useRun<DnsAnswer[] | string[]>();
  const isIp = /^[\d.]+$|:/.test(name.trim());
  return (
    <Section title={<span className="flex items-center gap-1.5"><Globe size={14} color={PALETTE.sky} /> DNS lookup</span>}>
      <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); r.run(() => (isIp ? api.reverseDns(name) : api.dns(name, type))); }}>
        <Field label="Name or IP (reverse)" className="flex-1"><Input value={name} placeholder="example.com or 8.8.8.8" onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Type" className="w-24">
          <Select value={isIp ? "PTR" : type} disabled={isIp} onChange={(e) => setType(e.target.value)}>
            {["A", "AAAA", "CNAME", "MX", "TXT", "NS", "SOA", "SRV", "CAA", "PTR"].map((t) => <option key={t}>{t}</option>)}
          </Select>
        </Field>
        <Button variant="primary" type="submit" loading={r.busy} disabled={!name}>Look up</Button>
      </form>
      <Err text={r.error} />
      {r.data && (
        <div className="mt-3 space-y-1 font-mono text-[11.5px]">
          {r.data.length === 0 && <div className="font-sans text-[12px] text-muted">No records.</div>}
          {r.data.map((a, i) =>
            typeof a === "string" ? (
              <div key={i}>{a}</div>
            ) : (
              <div key={i} className="flex gap-3"><span className="w-12 text-faint">{a.recordType}</span><span className="w-14 text-faint">{a.ttl}s</span><span className="break-all">{a.value}</span></div>
            ),
          )}
        </div>
      )}
    </Section>
  );
}

function Ports() {
  const [host, setHost] = useState("");
  const [ports, setPorts] = useState("22,80,443");
  const [authorized, setAuthorized] = useState(false);
  const r = useRun<PortResult[]>();
  return (
    <Section title={<span className="flex items-center gap-1.5"><Radar size={14} color={PALETTE.red} /> Port check</span>}>
      <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); r.run(() => api.ports(host, ports, authorized)); }}>
        <Field label="Host" className="flex-1"><Input value={host} placeholder="your-server.example" onChange={(e) => setHost(e.target.value)} /></Field>
        <Field label="Ports" className="w-40"><Input value={ports} onChange={(e) => setPorts(e.target.value)} /></Field>
        <Button variant="primary" type="submit" loading={r.busy} disabled={!host || !authorized}>Check</Button>
      </form>
      <Check className="mt-2" checked={authorized} onChange={setAuthorized} label="I own this host or am authorized to test it" />
      <Err text={r.error} />
      {r.data && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {r.data.map((p) => (
            <span key={p.port} className={clsx("rounded-[2px] px-2 py-1 font-mono text-[11.5px]", p.open ? "border border-ok/40 text-ok" : "bg-bg text-muted")} title={p.detail}>
              {p.port} {p.open ? "open" : p.detail}
            </span>
          ))}
        </div>
      )}
    </Section>
  );
}

function Subnet() {
  const [input, setInput] = useState("10.0.0.0/24");
  const r = useRun<SubnetInfo>();
  useEffect(() => {
    const t = setTimeout(() => input && r.run(() => api.subnet(input)), 200);
    return () => clearTimeout(t);
  }, [input]); // eslint-disable-line react-hooks/exhaustive-deps
  const rows: [string, string | null | undefined][] = r.data
    ? [["Network", r.data.cidr], ["Netmask", r.data.netmask], ["Wildcard", r.data.wildcard], ["Broadcast", r.data.broadcast], ["First host", r.data.firstHost], ["Last host", r.data.lastHost], ["Usable hosts", r.data.usableHosts], ["Total addresses", r.data.totalAddresses], ["Scope", r.data.isPrivate ? "Private / local" : "Public"]]
    : [];
  return (
    <Section title={<span className="flex items-center gap-1.5"><Calculator size={14} color={PALETTE.violet} /> Subnet calculator</span>}>
      <Field label="CIDR, IP + mask, or IPv6 prefix"><Input value={input} onChange={(e) => setInput(e.target.value)} /></Field>
      <Err text={r.error} />
      {r.data && (
        <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 text-[12px]">
          {rows.filter(([, v]) => v).map(([k, v]) => (
            <div key={k} className="flex justify-between gap-2 border-b border-border py-1"><dt className="text-muted">{k}</dt><dd className="truncate font-mono">{v}</dd></div>
          ))}
        </dl>
      )}
    </Section>
  );
}

function Doctor() {
  const [host, setHost] = useState("");
  const [port, setPort] = useState(22);
  const r = useRun<DoctorStep[]>();
  return (
    <Section title={<span className="flex items-center gap-1.5"><Stethoscope size={14} color={PALETTE.pink} /> SSH connection doctor</span>}>
      <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); r.run(() => api.doctor(host, port)); }}>
        <Field label="Host" className="flex-1"><Input value={host} placeholder="203.0.113.10" onChange={(e) => setHost(e.target.value)} /></Field>
        <Field label="Port" className="w-24"><Input type="number" value={port} onChange={(e) => setPort(Number(e.target.value))} /></Field>
        <Button variant="primary" type="submit" loading={r.busy} disabled={!host}>Diagnose</Button>
      </form>
      <p className="mt-1.5 text-[11px] text-faint">Checks name resolution, TCP reachability and the SSH banner step by step, so you know whether a failure is DNS, firewall or the server.</p>
      <Err text={r.error} />
      <DoctorSteps steps={r.data} running={r.busy} />
    </Section>
  );
}

function Interfaces() {
  const [list, setList] = useState<InterfaceInfo[]>([]);
  useEffect(() => {
    api.interfaces().then(setList).catch(() => {});
  }, []);
  return (
    <Section title={<span className="flex items-center gap-1.5"><Network size={14} color={PALETTE.teal} /> Network interfaces</span>}>
      <div className="divide-y divide-border">
        {list.map((i) => (
          <div key={i.name} className="flex items-start gap-3 py-2 text-[12px]">
            {i.addresses.length ? <CheckCircle2 size={14} className="mt-0.5 text-ok" /> : <CircleAlert size={14} className="mt-0.5 text-faint" />}
            <div className="w-28 shrink-0 font-medium">{i.name}</div>
            <div className="min-w-0 flex-1 font-mono text-[11.5px] text-fg-2">{i.addresses.join("  ") || "no address"}</div>
            <div className="shrink-0 text-right font-mono text-[11px] text-faint">{i.mac}<br />↓ {bytes(i.rxBytes)} ↑ {bytes(i.txBytes)}</div>
          </div>
        ))}
      </div>
    </Section>
  );
}

type NetTab = "diag" | "http" | "trace" | "sockets" | "whois" | "lan";
const NET_TAB_KEY = "qubit.network.tab";

function NetworkTabs() {
  const [sub, setSub] = useState<NetTab>(() => (localStorage.getItem(NET_TAB_KEY) as NetTab) || "diag");
  const pick = (t: NetTab) => {
    localStorage.setItem(NET_TAB_KEY, t);
    setSub(t);
  };
  // The command palette can jump to a sub-tab while this view is open.
  useEffect(() => {
    const on = (e: Event) => setSub((e as CustomEvent<NetTab>).detail);
    window.addEventListener("qubit:network-tab", on);
    return () => window.removeEventListener("qubit:network-tab", on);
  }, []);
  return (
    <div className="space-y-4">
      <Tabs
        value={sub}
        onChange={pick}
        items={[
          { id: "diag", label: "Diagnostics" },
          { id: "http", label: "HTTP & TLS" },
          { id: "trace", label: "Traceroute" },
          { id: "sockets", label: "Ports & connections" },
          { id: "whois", label: "WHOIS / RDAP" },
          { id: "lan", label: "Wake-on-LAN & public IP" },
        ]}
      />
      {sub === "diag" && (
        <div className="grid grid-cols-2 gap-4">
          <Doctor />
          <Ping />
          <Dns />
          <Ports />
          <Subnet />
          <Interfaces />
        </div>
      )}
      {sub === "http" && <HttpTls />}
      {sub === "trace" && <Traceroute />}
      {sub === "sockets" && <Connections />}
      {sub === "whois" && <Whois />}
      {sub === "lan" && <WakeAndIp />}
    </div>
  );
}

export function ToolsView({ initial = "network" }: { initial?: "network" | "tunnels" | "snippets" }) {
  const [tab, setTab] = useState<"network" | "tunnels" | "snippets">(initial);
  return (
    <div className="scroll-thin h-full overflow-y-auto">
      <div className="mx-auto max-w-[1100px] p-5">
        <ViewHeader icon="tools" title="Tools" subtitle="Network diagnostics, SSH tunnels and macros — no administrator rights needed." />
        <Tabs
          value={tab}
          onChange={setTab}
          className="mb-4"
          items={[
            { id: "network", label: "Network", icon: <AppIcon id="network" size={13} /> },
            { id: "tunnels", label: "SSH tunnels", icon: <AppIcon id="tunnels" size={13} /> },
            { id: "snippets", label: "Macros", icon: <AppIcon id="macros" size={13} /> },
          ]}
        />
        {tab === "tunnels" && <TunnelsView embedded />}
        {tab === "snippets" && (
          <Section title="Macros">
            <SnippetsPanel />
          </Section>
        )}
        {tab === "network" && <NetworkTabs />}
      </div>
    </div>
  );
}
