import clsx from "clsx";
import { ArrowRight, Globe2, Lock, LockOpen, Power, RefreshCw, Route, ScanSearch, ShieldAlert, ShieldCheck, Square, Unplug } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { PALETTE } from "../components/icons";
import { Badge, Button, Check, Field, Input, Section, Select } from "../components/ui";
import { errorMessage } from "../lib/api";
import { filterSockets, netStudio, type CertInfo, type Hop, type HttpProbe, type RdapResult, type SocketEntry, type Timings, type TlsReport } from "../lib/netstudio";
import { useApp } from "../store/app";

function Err({ text }: { text: string | null }) {
  return text ? <div className="mt-2 rounded-[2px] border border-bad/50 bg-bad/10 px-2.5 py-1.5 text-[12px] text-[#ffb4b0]">{text}</div> : null;
}

const title = (icon: ReactNode, text: string) => (
  <span className="flex items-center gap-1.5">
    {icon} {text}
  </span>
);

// ------------------------------------------------------------ timings bar --

export function TimingBar({ t }: { t: Timings }) {
  const parts: [string, number, string][] = [
    ["DNS", t.dnsMs, PALETTE.violet],
    ["Connect", t.connectMs, PALETTE.sky],
    ["TLS", t.tlsMs ?? 0, PALETTE.green],
    ["Wait", t.ttfbMs ?? 0, PALETTE.orange],
  ];
  const total = Math.max(1, parts.reduce((a, [, v]) => a + v, 0));
  return (
    <div className="mt-1.5">
      <div className="flex h-[6px] overflow-hidden rounded-full bg-raised" aria-hidden>
        {parts.map(([k, v, c]) => v > 0 && <div key={k} style={{ width: `${(v / total) * 100}%`, background: c }} />)}
      </div>
      <div className="mt-1 flex flex-wrap gap-x-3 text-[11px] text-muted">
        {parts.map(([k, v, c]) => (v > 0 || k === "DNS") && (
          <span key={k}><span className="mr-1 inline-block h-[7px] w-[7px] rounded-full" style={{ background: c }} />{k} {v.toFixed(1)} ms</span>
        ))}
        <span className="text-fg-2">Total {t.totalMs.toFixed(1)} ms</span>
      </div>
    </div>
  );
}

// ------------------------------------------------------------ HTTP & TLS --

function Cert({ c, leaf }: { c: CertInfo; leaf: boolean }) {
  const tone = c.expired || c.notYetValid ? "bad" : c.daysLeft < 21 ? "warn" : "ok";
  return (
    <div className="rounded-[2px] border border-border p-2.5 text-[12px]">
      <div className="flex flex-wrap items-center gap-1.5">
        <b className="min-w-0 break-all">{c.subject || "(no subject)"}</b>
        {leaf ? <Badge tone="info">server</Badge> : c.isCa ? <Badge>CA</Badge> : null}
        {c.selfSigned && <Badge tone="warn">self-signed</Badge>}
        <Badge tone={tone}>{c.expired ? "expired" : c.notYetValid ? "not yet valid" : `${c.daysLeft} days left`}</Badge>
      </div>
      <dl className="mt-1.5 grid grid-cols-[110px_1fr] gap-x-2 gap-y-0.5 text-fg-2">
        <dt className="text-muted">Issuer</dt><dd className="break-all">{c.issuer}</dd>
        <dt className="text-muted">Valid</dt><dd>{c.notBefore} → {c.notAfter}</dd>
        <dt className="text-muted">Key</dt><dd>{c.publicKey} · {c.signatureAlgorithm}</dd>
        {c.sans.length > 0 && (<><dt className="text-muted">Names</dt><dd className="break-all font-mono text-[11px]">{c.sans.slice(0, 40).join(", ")}{c.sans.length > 40 ? ` … +${c.sans.length - 40}` : ""}</dd></>)}
        <dt className="text-muted">Serial</dt><dd className="break-all font-mono text-[11px]">{c.serial}</dd>
        <dt className="text-muted">SHA-256</dt><dd className="break-all font-mono text-[11px]">{c.sha256}</dd>
      </dl>
    </div>
  );
}

function TrustLine({ trusted, error, version, cipher }: { trusted: boolean; error: string | null; version: string; cipher: string }) {
  return (
    <div className={clsx("mt-2 flex items-start gap-2 rounded-[2px] border px-2.5 py-1.5 text-[12px]", trusted ? "border-ok/40" : "border-bad/50 bg-bad/10")}>
      {trusted ? <ShieldCheck size={15} className="shrink-0 text-ok" /> : <ShieldAlert size={15} className="shrink-0 text-bad" />}
      <span>
        <b className={trusted ? "text-ok" : "text-bad"}>{trusted ? "Trusted" : "Not trusted"}</b>
        {error && <span className="text-[#ffb4b0]"> — {error}</span>}
        <span className="ml-2 text-muted">{version} · {cipher}</span>
      </span>
    </div>
  );
}

export function HttpTls() {
  const [target, setTarget] = useState("");
  const [mode, setMode] = useState<"probe" | "tls">("probe");
  const [method, setMethod] = useState<"HEAD" | "GET">("HEAD");
  const [follow, setFollow] = useState(true);
  const [probe, setProbe] = useState<HttpProbe | null>(null);
  const [tls, setTls] = useState<TlsReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async () => {
    setBusy(true);
    setError(null);
    setProbe(null);
    setTls(null);
    try {
      if (mode === "tls") setTls(await netStudio.tls(target));
      else setProbe(await netStudio.http(target, method, follow));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const firstTls = probe?.hops.find((h) => h.tls)?.tls ?? null;
  return (
    <Section title={title(<Lock size={14} color={PALETTE.green} />, "HTTP(S) and TLS certificate check")}>
      <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); void run(); }}>
        <Field label={mode === "tls" ? "Host[:port]" : "URL"} className="min-w-[240px] flex-1">
          <Input value={target} onChange={(e) => setTarget(e.target.value)} placeholder={mode === "tls" ? "example.com or mail.example.com:993" : "https://example.com/health"} />
        </Field>
        <Field label="Check" className="w-[150px]">
          <Select value={mode} onChange={(e) => setMode(e.target.value as "probe" | "tls")}>
            <option value="probe">HTTP request</option>
            <option value="tls">TLS certificate only</option>
          </Select>
        </Field>
        {mode === "probe" && (
          <Field label="Method" className="w-[80px]">
            <Select value={method} onChange={(e) => setMethod(e.target.value as "HEAD" | "GET")}>
              <option>HEAD</option>
              <option>GET</option>
            </Select>
          </Field>
        )}
        {mode === "probe" && <Check checked={follow} onChange={setFollow} label="Follow redirects" className="mb-1" />}
        <Button variant="primary" type="submit" loading={busy} disabled={!target.trim()}>Check</Button>
      </form>
      <p className="mt-1.5 text-[11px] text-faint">
        Certificates are checked against the Mozilla root store. Untrusted certificates are still shown so you can see what is wrong; no cookies or credentials are ever sent.
      </p>
      <Err text={error} />
      {tls && (
        <div className="mt-3">
          <div className="text-[12px] text-fg-2">{tls.host}:{tls.port} · {tls.address}</div>
          <TrustLine trusted={tls.tls.trusted} error={tls.tls.trustError} version={tls.tls.version} cipher={tls.tls.cipher} />
          <TimingBar t={tls.timings} />
          <div className="mt-2 space-y-2">{tls.tls.chain.map((c, k) => <Cert key={c.sha256} c={c} leaf={k === 0} />)}</div>
        </div>
      )}
      {probe && (
        <div className="mt-3 space-y-2">
          {probe.hops.map((h, k) => (
            <div key={k} className="rounded-[2px] border border-border p-2.5">
              <div className="flex flex-wrap items-center gap-2 text-[12px]">
                {k > 0 && <ArrowRight size={13} className="text-muted" />}
                <Badge tone={h.status < 300 ? "ok" : h.status < 400 ? "info" : "bad"}>{h.status} {h.reason}</Badge>
                {h.url.startsWith("https") ? <Lock size={12} className="text-ok" /> : <LockOpen size={12} className="text-warn" />}
                <span className="min-w-0 flex-1 break-all font-mono text-[11.5px]">{h.url}</span>
                <span className="text-[11px] text-faint">{h.address} · {h.httpVersion}</span>
              </div>
              {h.tls && !h.tls.trusted && <TrustLine trusted={false} error={h.tls.trustError} version={h.tls.version} cipher={h.tls.cipher} />}
              <TimingBar t={h.timings} />
              <details className="mt-1.5 text-[11.5px]">
                <summary className="cursor-pointer text-muted">{h.headers.length} response headers</summary>
                <div className="mt-1 font-mono text-[11px] text-fg-2">
                  {h.headers.map(([n, v], i) => <div key={i} className="break-all"><span className="text-sky-300">{n}</span>: {v}</div>)}
                </div>
              </details>
            </div>
          ))}
          {probe.error && <Err text={probe.error} />}
          {firstTls && (
            <details className="text-[12px]">
              <summary className="cursor-pointer text-muted">TLS: {firstTls.version}, certificate chain ({firstTls.chain.length})</summary>
              <TrustLine trusted={firstTls.trusted} error={firstTls.trustError} version={firstTls.version} cipher={firstTls.cipher} />
            </details>
          )}
        </div>
      )}
    </Section>
  );
}

// ------------------------------------------------------------ traceroute --

export function Traceroute() {
  const [host, setHost] = useState("");
  const [maxHops, setMaxHops] = useState(30);
  const [hops, setHops] = useState<Hop[]>([]);
  const [lines, setLines] = useState<string[]>([]);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [id, setId] = useState<string | null>(null);
  const idRef = useRef<string | null>(null);

  useEffect(() => () => { if (idRef.current) void netStudio.traceStop(idRef.current); }, []);

  const start = async () => {
    setHops([]);
    setLines([]);
    setError(null);
    setStatus("Starting…");
    try {
      const newId = await netStudio.traceStart(host.trim(), maxHops, (e) => {
        if (e.kind === "started") setStatus(`Running ${e.program}…`);
        else if (e.kind === "line") {
          setLines((l) => [...l.slice(-400), e.text]);
          if (e.hop) setHops((h) => [...h.filter((x) => x.hop !== e.hop!.hop), e.hop!].sort((a, b) => a.hop - b.hop));
        } else if (e.kind === "error") setError(e.message);
        else if (e.kind === "done") {
          setStatus(e.code === null ? "Stopped" : e.code === 0 ? "Finished" : `Exited with code ${e.code}`);
          idRef.current = null;
          setId(null);
        }
      });
      idRef.current = newId;
      setId(newId);
    } catch (e) {
      setError(errorMessage(e));
      setStatus(null);
    }
  };
  const stop = () => id && void netStudio.traceStop(id);

  return (
    <Section title={title(<Route size={14} color={PALETTE.orange} />, "Traceroute")}>
      <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (!id) void start(); }}>
        <Field label="Host" className="flex-1"><Input value={host} onChange={(e) => setHost(e.target.value)} placeholder="example.com or 1.1.1.1" /></Field>
        <Field label="Max hops" className="w-24"><Input type="number" min={1} max={64} value={maxHops} onChange={(e) => setMaxHops(Number(e.target.value))} /></Field>
        {id ? <Button variant="danger" icon={<Square size={12} />} onClick={stop}>Stop</Button> : <Button variant="primary" type="submit" disabled={!host.trim()}>Trace</Button>}
      </form>
      <p className="mt-1.5 text-[11px] text-faint">Uses the system's tracert / traceroute, so no administrator rights are needed. Hops show as they arrive.</p>
      {status && <div className="mt-2 text-[12px] text-muted">{status}</div>}
      <Err text={error} />
      {hops.length > 0 && (
        <table className="mt-2 w-full text-[12px]">
          <thead><tr className="text-left text-[11px] text-muted"><th className="w-10 py-1">Hop</th><th>Address</th><th className="text-right">Round trips (ms)</th></tr></thead>
          <tbody>
            {hops.map((h) => (
              <tr key={h.hop} className="border-t border-border">
                <td className="py-1 font-mono">{h.hop}</td>
                <td className="font-mono text-fg-2">{h.addresses.join(", ") || <span className="text-faint">no reply</span>}</td>
                <td className="text-right font-mono">{h.rtts.join("  ")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {lines.length > 0 && (
        <details className="mt-2 text-[11.5px]">
          <summary className="cursor-pointer text-muted">Raw output</summary>
          <pre className="mt-1 max-h-[200px] overflow-auto font-mono text-[11px] text-fg-2">{lines.join("\n")}</pre>
        </details>
      )}
    </Section>
  );
}

// ----------------------------------------------------------- connections --

export function Connections() {
  const [rows, setRows] = useState<SocketEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState("");
  const [listening, setListening] = useState(true);
  const load = async () => {
    setBusy(true);
    try {
      setRows(await netStudio.sockets());
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => { void load(); }, []);
  const shown = useMemo(() => filterSockets(rows ?? [], q, listening), [rows, q, listening]);
  return (
    <Section
      title={title(<Unplug size={14} color={PALETTE.sky} />, "Open ports and connections")}
      actions={<Button size="sm" icon={<RefreshCw size={12} />} loading={busy} onClick={() => void load()}>Refresh</Button>}
    >
      <div className="flex items-center gap-2">
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter: port, address, process, state…" className="flex-1" />
        <Check checked={listening} onChange={setListening} label="Listening only" />
      </div>
      <Err text={error} />
      {rows && (
        <>
          <div className="mt-1.5 text-[11px] text-muted">{shown.length} of {rows.length} sockets. Processes owned by other users may show no name without administrator rights.</div>
          <div className="mt-1 max-h-[420px] overflow-auto scroll-thin">
            <table className="w-full text-[12px]">
              <thead className="sticky top-0 bg-bg"><tr className="text-left text-[11px] text-muted"><th className="py-1">Proto</th><th>Local</th><th>Remote</th><th>State</th><th>Process</th></tr></thead>
              <tbody>
                {shown.slice(0, 2000).map((r, k) => (
                  <tr key={k} className="border-t border-border font-mono text-[11.5px]">
                    <td className="py-0.5">{r.protocol}</td>
                    <td>{r.localAddr}:{r.localPort}</td>
                    <td className="text-fg-2">{r.remoteAddr && r.remotePort ? `${r.remoteAddr}:${r.remotePort}` : ""}</td>
                    <td className={clsx(r.state === "Listen" ? "text-ok" : r.state === "Established" ? "text-sky-300" : "text-muted")}>{r.state}</td>
                    <td className="font-sans">{r.process ?? ""}{r.pid != null && <span className="ml-1 text-faint">{r.pid}</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Section>
  );
}

// ------------------------------------------------------------------ RDAP --

export function Whois() {
  const [q, setQ] = useState("");
  const [r, setR] = useState<RdapResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      setR(await netStudio.rdap(q));
    } catch (e) {
      setR(null);
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Section title={title(<ScanSearch size={14} color={PALETTE.violet} />, "WHOIS / RDAP")}>
      <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); void run(); }}>
        <Field label="Domain, IP address or AS number" className="flex-1"><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="example.com, 8.8.8.8, AS15169" /></Field>
        <Button variant="primary" type="submit" loading={busy} disabled={!q.trim()}>Look up</Button>
      </form>
      <p className="mt-1.5 text-[11px] text-faint">Asks the authoritative registry directly, found through IANA's RDAP bootstrap files.</p>
      <Err text={error} />
      {r && (
        <div className="mt-3 space-y-2 text-[12px]">
          <dl className="grid grid-cols-[120px_1fr] gap-x-2 gap-y-1">
            <dt className="text-muted">Name</dt><dd className="font-medium">{r.name ?? r.query}</dd>
            {r.handle && (<><dt className="text-muted">Handle</dt><dd className="font-mono">{r.handle}</dd></>)}
            {r.range && (<><dt className="text-muted">Range</dt><dd className="font-mono">{r.range}</dd></>)}
            {r.country && (<><dt className="text-muted">Country</dt><dd>{r.country}</dd></>)}
            {r.status.length > 0 && (<><dt className="text-muted">Status</dt><dd>{r.status.join(", ")}</dd></>)}
            {r.events.map(([a, d]) => <FragmentRow key={a + d} k={a} v={d} />)}
            {r.nameservers.length > 0 && (<><dt className="text-muted">Name servers</dt><dd className="font-mono">{r.nameservers.join(", ")}</dd></>)}
            {r.entities.filter((e) => e.name).slice(0, 12).map((e, k) => <FragmentRow key={k} k={e.roles.join(", ") || "entity"} v={e.name} />)}
            <dt className="text-muted">Source</dt><dd className="break-all font-mono text-[11px] text-faint">{r.source}</dd>
          </dl>
          <details><summary className="cursor-pointer text-muted">Full RDAP response</summary><pre className="mt-1 max-h-[300px] overflow-auto font-mono text-[11px]">{r.raw}</pre></details>
        </div>
      )}
    </Section>
  );
}

function FragmentRow({ k, v }: { k: string; v: string }) {
  return (
    <>
      <dt className="capitalize text-muted">{k}</dt>
      <dd>{v}</dd>
    </>
  );
}

// ------------------------------------------------------- wake / public IP --

export function WakeAndIp() {
  const toast = useApp((s) => s.toast);
  const [mac, setMac] = useState("");
  const [bcast, setBcast] = useState("");
  const [port, setPort] = useState(9);
  const [busy, setBusy] = useState(false);
  const [ip, setIp] = useState<string | null>(null);
  const [ipBusy, setIpBusy] = useState(false);
  return (
    <div className="grid grid-cols-2 gap-4">
      <Section title={title(<Power size={14} color={PALETTE.green} />, "Wake-on-LAN")}>
        <form className="space-y-2" onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          try {
            toast("success", await netStudio.wol(mac, bcast.trim() || null, port));
          } catch (err) {
            toast("error", errorMessage(err));
          } finally {
            setBusy(false);
          }
        }}>
          <Field label="MAC address"><Input value={mac} onChange={(e) => setMac(e.target.value)} placeholder="00:11:22:33:44:55" /></Field>
          <div className="flex gap-2">
            <Field label="Broadcast address (optional)" className="flex-1"><Input value={bcast} onChange={(e) => setBcast(e.target.value)} placeholder="255.255.255.255 or 192.168.1.255" /></Field>
            <Field label="Port" className="w-20"><Input type="number" value={port} onChange={(e) => setPort(Number(e.target.value))} /></Field>
          </div>
          <Button variant="primary" type="submit" loading={busy} disabled={!mac.trim()}>Wake</Button>
        </form>
        <p className="mt-1.5 text-[11px] text-faint">The target must have Wake-on-LAN enabled in its firmware and network adapter settings.</p>
      </Section>
      <Section title={title(<Globe2 size={14} color={PALETTE.sky} />, "Public IP address")}>
        <p className="text-[12px] text-fg-2">Your address as the internet sees it. Clicking the button asks <b>api.ipify.org</b>, a free public service.</p>
        <div className="mt-2 flex items-center gap-2">
          <Button loading={ipBusy} onClick={async () => {
            setIpBusy(true);
            try {
              setIp(await netStudio.publicIp());
            } catch (e) {
              toast("error", errorMessage(e));
            } finally {
              setIpBusy(false);
            }
          }}>Find my public IP</Button>
          {ip && <code className="font-mono text-[13px]">{ip}</code>}
        </div>
      </Section>
    </div>
  );
}
