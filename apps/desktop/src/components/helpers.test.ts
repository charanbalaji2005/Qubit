import { describe, expect, it } from "vitest";
import { fuzzy } from "./CommandPalette";
import { parseQuick } from "./Sidebar";

describe("quick connect parsing", () => {
  it("parses user@host[:port]", () => {
    expect(parseQuick("ubuntu@203.0.113.7")).toEqual({ username: "ubuntu", host: "203.0.113.7", port: 22 });
    expect(parseQuick("ssh admin@vps.example.com:2222")).toEqual({ username: "admin", host: "vps.example.com", port: 2222 });
    expect(parseQuick("root@[fe80::1]:22")).toEqual({ username: "root", host: "fe80::1", port: 22 });
    expect(parseQuick("host-only")).toEqual({ username: "root", host: "host-only", port: 22 });
  });
  it("rejects invalid input", () => {
    expect(parseQuick("a@b:70000")).toBeNull();
    expect(parseQuick("a b@c")).toBeNull();
  });
});

describe("palette fuzzy match", () => {
  it("ranks direct substrings above subsequences", () => {
    expect(fuzzy("web", "web-1 (demo)")).toBeGreaterThan(fuzzy("wb", "web-1 (demo)"));
    expect(fuzzy("xyz", "web")).toBe(-1);
    expect(fuzzy("", "anything")).toBe(0);
  });
});
