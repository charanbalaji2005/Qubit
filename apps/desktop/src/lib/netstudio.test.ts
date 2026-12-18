import { describe, expect, it } from "vitest";
import { filterSockets, type SocketEntry } from "./netstudio";

const row = (p: Partial<SocketEntry>): SocketEntry => ({ protocol: "TCP", localAddr: "0.0.0.0", localPort: 80, remoteAddr: "0.0.0.0", remotePort: 0, state: "Listen", pid: 1, process: "nginx", ...p });

describe("filterSockets", () => {
  const rows = [
    row({}),
    row({ localPort: 51000, remoteAddr: "93.184.216.34", remotePort: 443, state: "Established", process: "chrome.exe", pid: 42 }),
    row({ protocol: "UDP", localPort: 5353, remoteAddr: null, remotePort: null, state: "", process: "mdns" }),
  ];
  it("keeps listeners and UDP when listening only", () => {
    expect(filterSockets(rows, "", true).map((r) => r.localPort)).toEqual([80, 5353]);
    expect(filterSockets(rows, "", false)).toHaveLength(3);
  });
  it("matches every word against address, port, state, process and pid", () => {
    expect(filterSockets(rows, "chrome 443", false).map((r) => r.pid)).toEqual([42]);
    expect(filterSockets(rows, ":5353", false).map((r) => r.process)).toEqual(["mdns"]);
    expect(filterSockets(rows, "ESTABLISHED", false)).toHaveLength(1);
    expect(filterSockets(rows, "nothing-here", false)).toHaveLength(0);
  });
});
