import { describe, expect, it } from "vitest";
import { base64Decode, base64Encode, decodeJwt, formatJson, hashText, parseTime, urlDecode } from "./devtools";
import { offsetOf } from "./xml";

describe("formatJson", () => {
  it("formats, minifies and sorts", () => {
    expect(formatJson('{"b":1,"a":[1,2]}', 2)).toEqual({ ok: true, value: '{\n  "b": 1,\n  "a": [\n    1,\n    2\n  ]\n}' });
    expect(formatJson('{ "b" : 1 }', 0)).toEqual({ ok: true, value: '{"b":1}' });
    expect(formatJson('{"b":{"d":1,"c":2},"a":0}', 0, true)).toEqual({ ok: true, value: '{"a":0,"b":{"c":2,"d":1}}' });
  });
  it("reports where the error is", () => {
    const r = formatJson('{\n  "a": 1,\n  "b": }', 2);
    expect(r.ok).toBe(false);
    if (!r.ok) expect([r.line, r.column]).toEqual([3, 8]);
    const t = formatJson('[1, 2,, 3]', 2);
    if (!t.ok) expect(t.column).toBe(7);
    const u = formatJson('{"a": "x\\q"}', 2);
    if (!u.ok) expect(u.column).toBe(10);
    expect(formatJson("  ", 2).ok).toBe(false);
  });
});

describe("encoders", () => {
  it("round-trips UTF-8 Base64", () => {
    expect(base64Encode("héllo ✓")).toBe("aMOpbGxvIOKckw==");
    expect(base64Encode("héllo ✓", true)).toBe("aMOpbGxvIOKckw");
    expect(base64Decode("aMOpbGxvIOKckw")).toEqual({ ok: true, value: "héllo ✓" });
    expect(base64Decode("a$b").ok).toBe(false);
    expect(base64Decode("/w==").ok).toBe(false); // 0xff is not UTF-8
  });
  it("decodes URLs", () => {
    expect(urlDecode("a%20b+c%E2%9C%93")).toEqual({ ok: true, value: "a b c✓" });
    expect(urlDecode("%E2%9C").ok).toBe(false);
  });
  it("hashes", async () => {
    const h = await hashText("abc");
    expect(h["SHA-256"]).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(h["SHA-1"]).toBe("a9993e364706816aba3e25717850c26c9cd0d89d");
  });
});

describe("decodeJwt", () => {
  const tok = (p: object) => `${base64Encode(JSON.stringify({ alg: "HS256", typ: "JWT" }), true)}.${base64Encode(JSON.stringify(p), true)}.sig`;
  it("decodes and reports expiry", () => {
    const r = decodeJwt(tok({ sub: "1", exp: 1000, iat: 500 }), 2_000_000);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.header.alg).toBe("HS256");
      expect(r.value.payload.sub).toBe("1");
      expect(r.value.timing.some((t) => t.startsWith("EXPIRED"))).toBe(true);
    }
  });
  it("rejects malformed tokens", () => {
    expect(decodeJwt("a.b").ok).toBe(false);
    expect(decodeJwt("!!.e30.x").ok).toBe(false);
  });
});

describe("parseTime", () => {
  it("accepts seconds, milliseconds and ISO", () => {
    const s = parseTime("1700000000");
    const ms = parseTime("1700000000000");
    expect(s.ok && ms.ok && s.value.getTime() === ms.value.getTime()).toBe(true);
    const iso = parseTime("2026-12-18T00:00:00Z");
    expect(iso.ok && iso.value.getTime()).toBe(Date.UTC(2026, 11, 18));
    expect(parseTime("tomorrow-ish").ok).toBe(false);
  });
});

describe("offsetOf", () => {
  it("maps line and column (in characters) to string offsets", () => {
    const t = "ab\n😀x\nz";
    expect(offsetOf(t, 1, 1)).toBe(0);
    expect(offsetOf(t, 2, 2)).toBe(5); // after the surrogate pair
    expect(offsetOf(t, 3, 1)).toBe(7);
    expect(offsetOf(t, 9, 1)).toBe(t.length);
  });
});
