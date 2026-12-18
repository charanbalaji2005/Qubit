import { open as openFile, save as saveFile } from "@tauri-apps/plugin-dialog";
import clsx from "clsx";
import { AlertTriangle, Binary, Braces, CheckCircle2, Clock, Code2, Copy, FileCode2, FolderOpen, Hash, KeyRound, Save, Search, XCircle } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { PALETTE } from "../components/icons";
import { Badge, Button, Check, Input, Section, Select, Tabs } from "../components/ui";
import { errorMessage } from "../lib/api";
import { base64Decode, base64Encode, decodeJwt, formatJson, hashText, HASHES, parseTime, urlDecode } from "../lib/devtools";
import { offsetOf, xml, type XmlDiagnostic, type XmlMatch, type XmlReport } from "../lib/xml";
import { useApp } from "../store/app";

type Tool = "xml" | "json" | "encode" | "hash" | "jwt" | "time";

const XML_KEY = "qubit.devtools.xml";
const SAMPLE = `<?xml version="1.0" encoding="UTF-8"?>
<catalog xmlns="urn:example:books">
  <book id="b1" lang="en"><title>XML &amp; You</title><price currency="EUR">12.50</price></book>
  <book id="b2"><title>Fast Parsers</title><price currency="USD">45</price><note>Ships <b>today</b>.</note></book>
</catalog>`;

const area =
  "scroll-thin w-full resize-none rounded-[2px] border border-border bg-bg p-2 font-mono text-[12px] leading-[1.5] text-fg outline-none focus:border-accent";

function us(micros: number): string {
  return micros < 1000 ? `${micros} µs` : micros < 1_000_000 ? `${(micros / 1000).toFixed(1)} ms` : `${(micros / 1e6).toFixed(2)} s`;
}

function bytes(n: number): string {
  return n < 1024 ? `${n} B` : n < 1 << 20 ? `${(n / 1024).toFixed(1)} KB` : `${(n / (1 << 20)).toFixed(1)} MB`;
}

function copy(text: string) {
  void navigator.clipboard.writeText(text).then(
    () => useApp.getState().toast("success", "Copied"),
    () => useApp.getState().toast("error", "Could not copy to the clipboard"),
  );
}

export function DevToolsView() {
  const [tool, setTool] = useState<Tool>("xml");
  return (
    <div className="flex h-full flex-col overflow-hidden">
      <div className="mx-5 mt-5 flex items-center gap-3 border-b border-border pb-3">
        <Braces size={26} color={PALETTE.yellow} strokeWidth={1.7} />
        <div className="min-w-0 flex-1">
          <h1 className="text-[16px] font-semibold leading-tight">Developer tools</h1>
          <p className="mt-0.5 text-[12px] text-muted">Everything runs on this computer; nothing you paste here leaves it.</p>
        </div>
      </div>
      <div className="mx-5 mt-3">
        <Tabs
          value={tool}
          onChange={setTool}
          items={[
            { id: "xml", label: "XML studio", icon: <FileCode2 size={12} /> },
            { id: "json", label: "JSON", icon: <Braces size={12} /> },
            { id: "encode", label: "Encode / decode", icon: <Binary size={12} /> },
            { id: "hash", label: "Hashes & UUID", icon: <Hash size={12} /> },
            { id: "jwt", label: "JWT", icon: <KeyRound size={12} /> },
            { id: "time", label: "Timestamps", icon: <Clock size={12} /> },
          ]}
        />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto scroll-thin px-5 pb-5 pt-3">
        {tool === "xml" && <XmlStudio />}
        {tool === "json" && <JsonTool />}
        {tool === "encode" && <EncodeTool />}
        {tool === "hash" && <HashTool />}
        {tool === "jwt" && <JwtTool />}
        {tool === "time" && <TimeTool />}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------- XML --

function Diag({ d, onGo }: { d: XmlDiagnostic; onGo?: () => void }) {
  const err = d.severity === "error";
  return (
    <button type="button" onClick={onGo} disabled={!onGo || d.line === 0} className={clsx("flex w-full items-start gap-2 rounded-[2px] border px-2 py-1.5 text-left text-[12px]", err ? "border-bad/40" : "border-warn/40", onGo && d.line > 0 && "hover:bg-hover")}>
      {err ? <XCircle size={14} className="mt-[1px] shrink-0 text-bad" /> : <AlertTriangle size={14} className="mt-[1px] shrink-0 text-warn" />}
      <span className="min-w-0 flex-1">
        {d.line > 0 && <span className="mr-1.5 font-mono text-muted">{d.line}:{d.column}</span>}
        <span className={err ? "text-bad" : "text-warn"}>{d.message}</span>
        {d.snippet && d.line > 0 && (
          <span className="mt-0.5 block overflow-hidden whitespace-pre font-mono text-[11.5px] text-fg-2">
            {d.snippet}
            {"\n"}
            {" ".repeat(Math.max(0, d.column - 1))}^
          </span>
        )}
      </span>
    </button>
  );
}

function XmlStudio() {
  const toast = useApp((s) => s.toast);
  const [text, setText] = useState(() => localStorage.getItem(XML_KEY) ?? SAMPLE);
  const [report, setReport] = useState<XmlReport | null>(null);
  const [output, setOutput] = useState("");
  const [outLabel, setOutLabel] = useState("");
  const [outError, setOutError] = useState<XmlDiagnostic | null>(null);
  const [indent, setIndent] = useState("  ");
  const [collapse, setCollapse] = useState(false);
  const [comments, setComments] = useState(true);
  const [wrap, setWrap] = useState(false);
  const [expr, setExpr] = useState("//book[price > 20]/title");
  const [matches, setMatches] = useState<{ total: number; truncated: boolean; micros: number; list: XmlMatch[] } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const big = text.length > 2_000_000;

  // Live validation, debounced; very large documents validate on demand.
  useEffect(() => {
    const t = window.setTimeout(() => {
      if (text.length <= 1_000_000) {
        try {
          localStorage.setItem(XML_KEY, text);
        } catch {
          /* quota: keep working without persistence */
        }
      }
      if (!big) void xml.check(text).then(setReport, () => setReport(null));
    }, 250);
    return () => window.clearTimeout(t);
  }, [text, big]);

  const goTo = (line: number, column: number) => {
    const el = input.current;
    if (!el) return;
    const off = offsetOf(text, line, column);
    el.focus();
    el.setSelectionRange(off, Math.min(text.length, off + 1));
    const lh = 18;
    el.scrollTop = Math.max(0, (line - 4) * lh);
  };

  const run = async (label: string, f: () => Promise<{ output: string | null; error: XmlDiagnostic | null; micros: number }>) => {
    setBusy(label);
    try {
      const r = await f();
      setOutError(r.error);
      if (r.output !== null) {
        setOutput(r.output);
        setOutLabel(`${label} · ${bytes(new TextEncoder().encode(r.output).length)} · ${us(r.micros)}`);
      }
    } catch (e) {
      toast("error", errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const doQuery = async () => {
    setBusy("query");
    try {
      const r = await xml.query(text, expr);
      setOutError(r.error);
      setMatches(r.result ? { total: r.result.total, truncated: r.result.truncated, micros: r.result.micros, list: r.result.matches } : null);
    } catch (e) {
      toast("error", errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const openDoc = async () => {
    const path = await openFile({ multiple: false, filters: [{ name: "XML", extensions: ["xml", "xsd", "xsl", "xslt", "svg", "csproj", "pom", "plist", "config", "xaml", "wsdl", "rss", "atom"] }, { name: "All files", extensions: ["*"] }] });
    if (typeof path !== "string") return;
    try {
      setText(await xml.open(path));
      setOutput("");
      setMatches(null);
    } catch (e) {
      toast("error", errorMessage(e));
    }
  };

  const saveOut = async () => {
    const path = await saveFile({ filters: [{ name: outLabel.startsWith("JSON") ? "JSON" : "XML", extensions: [outLabel.startsWith("JSON") ? "json" : "xml"] }] });
    if (!path) return;
    try {
      await xml.save(path, output);
      toast("success", "Saved");
    } catch (e) {
      toast("error", errorMessage(e));
    }
  };

  const st = report?.stats;
  const errors = report?.diagnostics.filter((d) => d.severity === "error") ?? [];
  const warnings = report?.diagnostics.filter((d) => d.severity === "warning") ?? [];
  const opts = { indent: indent === "tab" ? "\t" : indent, collapseEmpty: collapse, keepComments: comments, wrapWidth: wrap ? 100 : 0 };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-1.5">
        <Button size="sm" icon={<FolderOpen size={12} />} onClick={openDoc}>Open file</Button>
        <Button size="sm" variant="primary" icon={<CheckCircle2 size={12} />} loading={busy === "check"} onClick={async () => { setBusy("check"); try { setReport(await xml.check(text)); } catch (e) { toast("error", errorMessage(e)); } finally { setBusy(null); } }}>Validate</Button>
        <Button size="sm" loading={busy === "Formatted"} onClick={() => run("Formatted", () => xml.format(text, opts))}>Format</Button>
        <Button size="sm" loading={busy === "Minified"} onClick={() => run("Minified", () => xml.minify(text, false))}>Minify</Button>
        <Button size="sm" loading={busy === "JSON"} onClick={() => run("JSON", () => xml.toJson(text))}>To JSON</Button>
        <span className="mx-1 h-4 w-px bg-border" />
        <Select aria-label="Indent" value={indent} onChange={(e) => setIndent(e.target.value)} className="w-[92px]">
          <option value="  ">2 spaces</option>
          <option value="    ">4 spaces</option>
          <option value="tab">Tabs</option>
        </Select>
        <Check checked={collapse} onChange={setCollapse} label="<a/> for empty" />
        <Check checked={comments} onChange={setComments} label="Keep comments" />
        <Check checked={wrap} onChange={setWrap} label="Wrap long tags" />
      </div>

      <div className="grid min-h-[360px] grid-cols-1 gap-3 lg:grid-cols-2">
        <div className="flex min-h-0 flex-col">
          <div className="mb-1 flex items-center gap-2 text-[11.5px] text-muted">
            <span>Input · {bytes(text.length)}</span>
            {report && (report.ok ? <Badge tone="ok">well-formed</Badge> : <Badge tone="bad">not well-formed</Badge>)}
            {big && !report && <span>Large document: press Validate</span>}
          </div>
          <textarea ref={input} value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} wrap="off" aria-label="XML input" className={clsx(area, "h-[420px]")} />
        </div>
        <div className="flex min-h-0 flex-col">
          <div className="mb-1 flex items-center gap-2 text-[11.5px] text-muted">
            <span className="flex-1 truncate">{outLabel || "Output"}</span>
            <Button size="sm" variant="ghost" icon={<Copy size={12} />} disabled={!output} onClick={() => copy(output)}>Copy</Button>
            <Button size="sm" variant="ghost" icon={<Save size={12} />} disabled={!output} onClick={saveOut}>Save</Button>
            <Button size="sm" variant="ghost" disabled={!output || outLabel.startsWith("JSON")} onClick={() => setText(output)}>Use as input</Button>
          </div>
          <textarea readOnly value={output} spellCheck={false} wrap="off" aria-label="Output" placeholder="Format, minify or convert to see the result here." className={clsx(area, "h-[420px]")} />
        </div>
      </div>

      {outError && <Diag d={outError} onGo={() => goTo(outError.line, outError.column)} />}
      {errors.map((d, k) => <Diag key={`e${k}`} d={d} onGo={() => goTo(d.line, d.column)} />)}
      {warnings.slice(0, 50).map((d, k) => <Diag key={`w${k}`} d={d} onGo={() => goTo(d.line, d.column)} />)}

      {st && (
        <div className="flex flex-wrap gap-x-4 gap-y-1 rounded-[2px] border border-border px-3 py-2 text-[11.5px] text-fg-2">
          <span>root <b className="font-mono text-fg">&lt;{st.root}&gt;</b></span>
          <span>{st.elements.toLocaleString()} elements</span>
          <span>{st.attributes.toLocaleString()} attributes</span>
          <span>{st.textNodes.toLocaleString()} text nodes</span>
          <span>{st.comments} comments</span>
          <span>depth {st.maxDepth}</span>
          <span>{st.lines.toLocaleString()} lines</span>
          {st.hasDoctype && <span>DOCTYPE</span>}
          <span>parsed in {us(st.parseMicros)}</span>
          {st.namespaces.map((n) => (
            <span key={n.prefix + n.uri} className="font-mono">xmlns{n.prefix ? `:${n.prefix}` : ""}={n.uri}</span>
          ))}
        </div>
      )}

      <Section title="XPath query" actions={matches && <span className="text-[11.5px] text-muted">{matches.total.toLocaleString()} match{matches.total === 1 ? "" : "es"}{matches.truncated ? " (first 5,000 shown)" : ""} · {us(matches.micros)}</span>}>
        <form className="flex gap-1.5" onSubmit={(e) => { e.preventDefault(); void doQuery(); }}>
          <Input value={expr} onChange={(e) => setExpr(e.target.value)} aria-label="XPath" className="flex-1 font-mono" placeholder="//item[@id='1']/name" />
          <Button type="submit" size="sm" variant="primary" icon={<Search size={12} />} loading={busy === "query"}>Run</Button>
        </form>
        <p className="mt-1 text-[11px] text-faint">
          Paths, //, *, @attr, text(), .., [n], [last()], comparisons (= != &lt; &gt;), contains(), starts-with(), not(), and/or, | and count(). Unprefixed names match any namespace.
        </p>
        {matches && matches.list.length > 0 && (
          <div className="mt-2 max-h-[300px] overflow-auto scroll-thin rounded-[2px] border border-border">
            {matches.list.map((m, k) => (
              <button type="button" key={k} onClick={() => goTo(m.line, m.column)} className="flex w-full items-baseline gap-2 border-b border-border px-2 py-1 text-left text-[12px] last:border-b-0 hover:bg-hover">
                <span className="w-[54px] shrink-0 font-mono text-[11px] text-muted">{m.line}:{m.column}</span>
                <span className="w-[66px] shrink-0 text-[11px] text-faint">{m.kind}</span>
                <span className="min-w-0 flex-1 truncate font-mono text-fg-2" title={m.path}>{m.path}</span>
                <span className="max-w-[40%] truncate font-mono text-fg" title={m.value}>{m.value}</span>
              </button>
            ))}
          </div>
        )}
      </Section>
    </div>
  );
}

// ------------------------------------------------------------------ JSON --

function JsonTool() {
  const [text, setText] = useState('{"name":"qubit","features":["xml","json"],"fast":true}');
  const [indent, setIndent] = useState("2");
  const [sort, setSort] = useState(false);
  const [mode, setMode] = useState<"format" | "minify">("format");
  const r = useMemo(() => formatJson(text, mode === "minify" ? 0 : indent === "tab" ? "\t" : Number(indent), sort), [text, indent, sort, mode]);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <Tabs value={mode} onChange={setMode} items={[{ id: "format", label: "Format" }, { id: "minify", label: "Minify" }]} />
        <Select aria-label="Indent" value={indent} onChange={(e) => setIndent(e.target.value)} className="w-[92px]" disabled={mode === "minify"}>
          <option value="2">2 spaces</option>
          <option value="4">4 spaces</option>
          <option value="tab">Tabs</option>
        </Select>
        <Check checked={sort} onChange={setSort} label="Sort keys" />
        {r.ok ? <Badge tone="ok">valid JSON</Badge> : <Badge tone="bad">invalid</Badge>}
      </div>
      <Pair left={<textarea value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} aria-label="JSON input" className={clsx(area, "h-[380px]")} />} right={<textarea readOnly value={r.ok ? r.value : ""} aria-label="JSON output" className={clsx(area, "h-[380px]")} />} copyText={r.ok ? r.value : ""} />
      {!r.ok && (
        <p className="text-[12px] text-bad">
          {r.line ? <span className="mr-1.5 font-mono text-muted">{r.line}:{r.column}</span> : null}
          {r.error}
        </p>
      )}
    </div>
  );
}

function Pair({ left, right, copyText }: { left: ReactNode; right: ReactNode; copyText: string }) {
  return (
    <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
      <div>{left}</div>
      <div className="relative">
        {right}
        <Button size="sm" variant="ghost" className="absolute right-2 top-2" icon={<Copy size={12} />} disabled={!copyText} onClick={() => copy(copyText)}>Copy</Button>
      </div>
    </div>
  );
}

// -------------------------------------------------------- encode / decode --

function EncodeTool() {
  const [text, setText] = useState("Hello, Qubit ✓");
  const [kind, setKind] = useState<"b64" | "b64url" | "url" | "hex">("b64");
  const [dir, setDir] = useState<"enc" | "dec">("enc");
  const out = useMemo((): { ok: boolean; value: string } => {
    if (dir === "enc") {
      if (kind === "b64") return { ok: true, value: base64Encode(text) };
      if (kind === "b64url") return { ok: true, value: base64Encode(text, true) };
      if (kind === "url") return { ok: true, value: encodeURIComponent(text) };
      return { ok: true, value: Array.from(new TextEncoder().encode(text), (b) => b.toString(16).padStart(2, "0")).join("") };
    }
    if (kind === "url") {
      const r = urlDecode(text);
      return r.ok ? r : { ok: false, value: r.error };
    }
    if (kind === "hex") {
      const h = text.replace(/\s+/g, "");
      if (!/^([0-9a-fA-F]{2})*$/.test(h)) return { ok: false, value: "hex needs an even number of 0-9 / a-f digits" };
      try {
        return { ok: true, value: new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(h.match(/../g) ?? [], (x) => parseInt(x, 16))) };
      } catch {
        return { ok: false, value: "the bytes are not UTF-8 text" };
      }
    }
    const r = base64Decode(text);
    return r.ok ? r : { ok: false, value: r.error };
  }, [text, kind, dir]);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <Tabs value={kind} onChange={setKind} items={[{ id: "b64", label: "Base64" }, { id: "b64url", label: "Base64 URL" }, { id: "url", label: "URL" }, { id: "hex", label: "Hex" }]} />
        <Tabs value={dir} onChange={setDir} items={[{ id: "enc", label: "Encode" }, { id: "dec", label: "Decode" }]} />
      </div>
      <Pair left={<textarea value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} aria-label="Input" className={clsx(area, "h-[260px]")} />} right={<textarea readOnly value={out.ok ? out.value : ""} aria-label="Output" className={clsx(area, "h-[260px]")} />} copyText={out.ok ? out.value : ""} />
      {!out.ok && <p className="text-[12px] text-bad">{out.value}</p>}
    </div>
  );
}

// ------------------------------------------------------------ hash / uuid --

function HashTool() {
  const [text, setText] = useState("");
  const [hashes, setHashes] = useState<Record<string, string> | null>(null);
  const [uuids, setUuids] = useState<string[]>(() => Array.from({ length: 5 }, () => crypto.randomUUID()));
  useEffect(() => {
    let live = true;
    void hashText(text).then((h) => live && setHashes(h));
    return () => {
      live = false;
    };
  }, [text]);
  return (
    <div className="space-y-3">
      <Section title="Hash text (UTF-8)">
        <textarea value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} aria-label="Text to hash" placeholder="Type or paste text" className={clsx(area, "h-[120px]")} />
        <div className="mt-2 space-y-1">
          {HASHES.map((h) => (
            <div key={h} className="flex items-center gap-2 text-[12px]">
              <span className="w-[70px] shrink-0 text-muted">{h}</span>
              <code className="min-w-0 flex-1 truncate font-mono text-fg">{hashes?.[h]}</code>
              <Button size="sm" variant="ghost" icon={<Copy size={12} />} onClick={() => hashes && copy(hashes[h])}>Copy</Button>
            </div>
          ))}
          <p className="text-[11px] text-faint">MD5 is not offered: it is broken for integrity checks. Use SHA-256.</p>
        </div>
      </Section>
      <Section title="UUID v4" actions={<Button size="sm" onClick={() => setUuids(Array.from({ length: 5 }, () => crypto.randomUUID()))}>Generate</Button>}>
        <div className="space-y-1">
          {uuids.map((u) => (
            <div key={u} className="flex items-center gap-2">
              <code className="flex-1 font-mono text-[12px]">{u}</code>
              <Button size="sm" variant="ghost" icon={<Copy size={12} />} onClick={() => copy(u)}>Copy</Button>
            </div>
          ))}
        </div>
      </Section>
    </div>
  );
}

// ------------------------------------------------------------------- JWT --

function JwtTool() {
  const [token, setToken] = useState("");
  const r = useMemo(() => (token.trim() ? decodeJwt(token) : null), [token]);
  return (
    <div className="space-y-2">
      <textarea value={token} onChange={(e) => setToken(e.target.value)} spellCheck={false} aria-label="JWT" placeholder="Paste a JSON Web Token (header.payload.signature)" className={clsx(area, "h-[100px] break-all")} />
      {r && !r.ok && <p className="text-[12px] text-bad">{r.error}</p>}
      {r && r.ok && (
        <>
          <div className="flex flex-wrap items-center gap-2 text-[12px]">
            <Badge tone="warn">signature not verified</Badge>
            <span className="text-muted">Decoding shows what the token claims; only the issuer's key can prove it.</span>
            {r.value.timing.map((t) => (
              <Badge key={t} tone={t.startsWith("EXPIRED") || t.startsWith("not valid") ? "bad" : "neutral"}>{t}</Badge>
            ))}
          </div>
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            <Section title="Header"><pre className="overflow-auto font-mono text-[12px]">{JSON.stringify(r.value.header, null, 2)}</pre></Section>
            <Section title="Payload"><pre className="overflow-auto font-mono text-[12px]">{JSON.stringify(r.value.payload, null, 2)}</pre></Section>
          </div>
        </>
      )}
    </div>
  );
}

// ------------------------------------------------------------- timestamps --

function TimeTool() {
  const [input, setInput] = useState(() => String(Math.floor(Date.now() / 1000)));
  const r = useMemo(() => parseTime(input), [input]);
  const rows: [string, string][] = r.ok
    ? [
        ["Unix seconds", String(Math.floor(r.value.getTime() / 1000))],
        ["Unix milliseconds", String(r.value.getTime())],
        ["ISO 8601 (UTC)", r.value.toISOString()],
        ["Local time", r.value.toString()],
        ["RFC 7231", r.value.toUTCString()],
      ]
    : [];
  return (
    <div className="max-w-[720px] space-y-2">
      <div className="flex gap-1.5">
        <Input value={input} onChange={(e) => setInput(e.target.value)} aria-label="Time" className="flex-1 font-mono" placeholder="1700000000, 1700000000000 or 2026-12-18T10:00:00Z" />
        <Button size="sm" onClick={() => setInput(String(Math.floor(Date.now() / 1000)))}>Now</Button>
      </div>
      {!r.ok && <p className="text-[12px] text-bad">{r.error}</p>}
      {rows.map(([k, v]) => (
        <div key={k} className="flex items-center gap-2 text-[12px]">
          <span className="w-[130px] shrink-0 text-muted">{k}</span>
          <code className="min-w-0 flex-1 truncate font-mono">{v}</code>
          <Button size="sm" variant="ghost" icon={<Copy size={12} />} onClick={() => copy(v)}>Copy</Button>
        </div>
      ))}
      <p className="pt-1 text-[11px] text-faint">
        <Code2 size={11} className="mr-1 inline" />
        Numbers with 12 or more digits are read as milliseconds.
      </p>
    </div>
  );
}
