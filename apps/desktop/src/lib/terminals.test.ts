import { describe, expect, it } from "vitest";
import { newProfile } from "./api";
import { parseWindowsBuild, usesConpty } from "./terminals";

describe("ConPTY hints", () => {
  it("reads the Windows build number", () => {
    expect(parseWindowsBuild("26100")).toBe(26100);
    expect(parseWindowsBuild("10.0.22631")).toBe(22631);
    expect(parseWindowsBuild(null)).toBeUndefined();
    expect(parseWindowsBuild("unknown")).toBeUndefined();
  });

  it("applies to sessions run in a Windows pseudo console only", () => {
    expect(usesConpty({ type: "local" }, true)).toBe(true);
    expect(usesConpty({ type: "wsl", name: "Ubuntu", install: false }, true)).toBe(true);
    expect(usesConpty({ type: "client", protocol: "x11", host: "h", user: "u", port: 22 }, true)).toBe(true);
    expect(usesConpty({ type: "client", protocol: "telnet", host: "h", user: "", port: 23 }, true)).toBe(false);
    expect(usesConpty({ type: "ssh", profile: newProfile() }, true)).toBe(false);
    expect(usesConpty({ type: "local" }, false)).toBe(false);
  });
});
