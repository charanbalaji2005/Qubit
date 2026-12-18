import { describe, expect, it } from "vitest";
import { bytes, decodeBase64, duration, mode, pair, parentPath, pct } from "./format";

describe("format", () => {
  it("bytes", () => {
    expect(bytes(0)).toBe("0 B");
    expect(bytes(1536)).toBe("1.5 KB");
    expect(bytes(null)).toBe("—");
  });
  it("never invents values", () => {
    expect(pct(null)).toBe("—");
    expect(duration(undefined)).toBe("—");
  });
  it("modes and paths", () => {
    expect(mode(0o755, true)).toBe("drwxr-xr-x");
    expect(mode(0o640)).toBe("-rw-r-----");
    expect(parentPath("/home/u/x/")).toBe("/home/u");
    expect(parentPath("/etc")).toBe("/");
  });
  it("formats compact used/total pairs", () => {
    expect(pair(1.2 * 1024 ** 3, 8 * 1024 ** 3)).toBe("1.2/8.0 GB");
    expect(pair(210 * 1024 ** 3, 252 * 1024 ** 3)).toBe("210/252 GB");
    expect(pair(null, 5)).toBe("—");
  });
  it("decodes base64 to bytes", () => {
    expect(Array.from(decodeBase64("AP8="))).toEqual([0, 255]);
  });
});
