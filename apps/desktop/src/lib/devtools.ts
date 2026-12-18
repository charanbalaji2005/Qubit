// Pure helpers behind the Developer Tools view. They run in the window
// (no backend round trip) and never send data anywhere.

export type Result<T> = { ok: true; value: T } | { ok: false; error: string; line?: number; column?: number };

function lineCol(text: string, offset: number): { line: number; column: number } {
  const before = text.slice(0, offset);
  const line = before.split("\n").length;
  return { line, column: offset - before.lastIndexOf("\n") };
}

function sortDeep(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortDeep);
  if (v && typeof v === "object") {
    return Object.fromEntries(Object.keys(v as object).sort().map((k) => [k, sortDeep((v as Record<string, unknown>)[k])]));
  }
  return v;
}

/**
 * Offset of the first JSON syntax error, found by walking the grammar
 * (engines differ in whether their messages carry a position at all).
 */
export function jsonErrorOffset(t: string): number {
  let i = 0;
  const ws = () => {
    while (i < t.length && " \t\n\r".includes(t[i])) i++;
  };
  const fail = (): never => {
    throw i;
  };
  const lit = (w: string) => {
    if (t.startsWith(w, i)) i += w.length;
    else fail();
  };
  const str = () => {
    i++; // opening quote
    while (i < t.length && t[i] !== '"') {
      if (t.charCodeAt(i) < 0x20) fail();
      if (t[i] === "\\") {
        i++;
        if (t[i] === "u") {
          if (!/^[0-9a-fA-F]{4}$/.test(t.slice(i + 1, i + 5))) fail();
          i += 4;
        } else if (!'"\\/bfnrt'.includes(t[i] ?? "x")) fail();
      }
      i++;
    }
    if (i >= t.length) fail();
    i++;
  };
  const num = () => {
    const m = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?/.exec(t.slice(i, i + 400));
    if (!m) fail();
    i += m![0].length;
  };
  const value = (depth: number): void => {
    if (depth > 5000) fail();
    ws();
    const c = t[i];
    if (c === "{") {
      i++;
      ws();
      if (t[i] === "}") return void i++;
      for (;;) {
        ws();
        if (t[i] !== '"') fail();
        str();
        ws();
        if (t[i] !== ":") fail();
        i++;
        value(depth + 1);
        ws();
        if (t[i] === ",") i++;
        else if (t[i] === "}") return void i++;
        else fail();
      }
    } else if (c === "[") {
      i++;
      ws();
      if (t[i] === "]") return void i++;
      for (;;) {
        value(depth + 1);
        ws();
        if (t[i] === ",") i++;
        else if (t[i] === "]") return void i++;
        else fail();
      }
    } else if (c === '"') str();
    else if (c === "t") lit("true");
    else if (c === "f") lit("false");
    else if (c === "n") lit("null");
    else num();
  };
  try {
    value(0);
    ws();
    return i < t.length ? i : -1;
  } catch (at) {
    return typeof at === "number" ? at : -1;
  }
}

/** Parses JSON, reporting the line and column of a syntax error. */
export function formatJson(text: string, indent: number | "\t" | 0, sortKeys = false): Result<string> {
  if (!text.trim()) return { ok: false, error: "the input is empty" };
  try {
    let v = JSON.parse(text);
    if (sortKeys) v = sortDeep(v);
    return { ok: true, value: JSON.stringify(v, null, indent === 0 ? undefined : indent) };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const at = jsonErrorOffset(text);
    return at < 0 ? { ok: false, error: msg } : { ok: false, error: msg, ...lineCol(text, at) };
  }
}

const enc = new TextEncoder();
const dec = new TextDecoder("utf-8", { fatal: true });

export function base64Encode(text: string, urlSafe = false): string {
  let bin = "";
  for (const b of enc.encode(text)) bin += String.fromCharCode(b);
  const s = btoa(bin);
  return urlSafe ? s.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") : s;
}

export function base64Decode(text: string): Result<string> {
  let s = text.replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/");
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(s)) return { ok: false, error: "not Base64: only A–Z, a–z, 0–9, + / (or - _) and = padding are allowed" };
  s += "=".repeat((4 - (s.length % 4)) % 4);
  try {
    const bin = atob(s);
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    try {
      return { ok: true, value: dec.decode(bytes) };
    } catch {
      return { ok: false, error: `decoded ${bytes.length} bytes that are not UTF-8 text (hex: ${toHex(bytes).slice(0, 96)}${bytes.length > 48 ? "…" : ""})` };
    }
  } catch {
    return { ok: false, error: "the Base64 length or padding is invalid" };
  }
}

export function urlDecode(text: string): Result<string> {
  try {
    return { ok: true, value: decodeURIComponent(text.replace(/\+/g, " ")) };
  } catch {
    return { ok: false, error: "malformed percent-encoding (a % must be followed by two hex digits forming valid UTF-8)" };
  }
}

export function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export const HASHES = ["SHA-1", "SHA-256", "SHA-384", "SHA-512"] as const;

export async function hashText(text: string): Promise<Record<(typeof HASHES)[number], string>> {
  const data = enc.encode(text);
  const out = {} as Record<(typeof HASHES)[number], string>;
  for (const h of HASHES) out[h] = toHex(new Uint8Array(await crypto.subtle.digest(h, data)));
  return out;
}

export interface DecodedJwt {
  header: Record<string, unknown>;
  payload: Record<string, unknown>;
  signaturePresent: boolean;
  /** Human-readable notes on exp / nbf / iat relative to `now`. */
  timing: string[];
}

export function decodeJwt(token: string, now = Date.now()): Result<DecodedJwt> {
  const parts = token.trim().split(".");
  if (parts.length !== 3) return { ok: false, error: `a JWT has 3 dot-separated parts; this has ${parts.length}` };
  const part = (s: string, what: string): Result<Record<string, unknown>> => {
    const d = base64Decode(s);
    if (!d.ok) return { ok: false, error: `${what}: ${d.error}` };
    try {
      const v = JSON.parse(d.value);
      if (!v || typeof v !== "object" || Array.isArray(v)) return { ok: false, error: `${what} is not a JSON object` };
      return { ok: true, value: v };
    } catch {
      return { ok: false, error: `${what} is not JSON` };
    }
  };
  const header = part(parts[0], "header");
  if (!header.ok) return header;
  const payload = part(parts[1], "payload");
  if (!payload.ok) return payload;
  const timing: string[] = [];
  const t = (k: string) => (typeof payload.value[k] === "number" ? (payload.value[k] as number) * 1000 : null);
  const exp = t("exp"), nbf = t("nbf"), iat = t("iat");
  if (iat !== null) timing.push(`issued ${new Date(iat).toISOString()}`);
  if (nbf !== null) timing.push(nbf > now ? `not valid until ${new Date(nbf).toISOString()}` : `valid since ${new Date(nbf).toISOString()}`);
  if (exp !== null) timing.push(exp <= now ? `EXPIRED ${new Date(exp).toISOString()}` : `expires ${new Date(exp).toISOString()}`);
  return { ok: true, value: { header: header.value, payload: payload.value, signaturePresent: parts[2].length > 0, timing } };
}

/** Parses seconds, milliseconds, or an ISO / RFC date into a Date. */
export function parseTime(input: string): Result<Date> {
  const s = input.trim();
  if (!s) return { ok: false, error: "enter a Unix time or a date" };
  if (/^-?\d+(\.\d+)?$/.test(s)) {
    const n = Number(s);
    // 12+ digits are milliseconds (seconds would be past the year 5000).
    const d = new Date(Math.abs(n) >= 1e11 ? n : n * 1000);
    return Number.isNaN(d.getTime()) ? { ok: false, error: "out of range" } : { ok: true, value: d };
  }
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? { ok: false, error: "not a recognised date; try 2026-12-18T10:00:00Z" } : { ok: true, value: d };
}
