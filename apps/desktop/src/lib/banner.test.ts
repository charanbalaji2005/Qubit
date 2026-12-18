import { describe, expect, it } from "vitest";
import { bannerLines, formatUptime, HELP_URI, renderBanner, visibleWidth, WEBSITE_URL, type BannerFacts } from "./banner";

const local: BannerFacts = {
  version: "0.1.0",
  kind: "local",
  shell: "PowerShell 7",
  program: "pwsh.exe",
  os: "Windows 11 Pro 24H2",
  kernel: "10.0.26100",
  username: "dev",
  hostname: "WORKSTATION",
  uptimeSecs: 93000,
  sshAgent: true,
  activeTunnels: 1,
  display: null,
  xServer: false,
};

const text = (f: BannerFacts) => bannerLines(f).map((l) => l.map((s) => s.t).join(""));

describe("banner", () => {
  it("draws a box whose rows all have the same width", () => {
    for (const cols of [200, 120, 80, 60, 40]) {
      const rows = renderBanner(local, cols);
      const widths = new Set(rows.map(visibleWidth));
      expect(widths.size).toBe(1);
      expect([...widths][0]).toBeLessThanOrEqual(cols);
    }
  });

  it("sizes the box to its content on wide terminals", () => {
    const rows = renderBanner(local, 200);
    const longest = Math.max(...text(local).map((t) => t.length + 2));
    expect(visibleWidth(rows[0])).toBe(longest + 4);
  });

  it("truncates with an ellipsis instead of wrapping", () => {
    const rows = renderBanner(local, 40);
    expect(rows.some((r) => r.includes("…"))).toBe(true);
  });

  it("centres the title and shows the version", () => {
    const row = renderBanner(local, 200)[1].replace(/\x1b\[[0-9;]*m/g, ""); // eslint-disable-line no-control-regex
    const inner = row.slice(2, -2);
    const left = inner.length - inner.trimStart().length;
    const right = inner.length - inner.trimEnd().length;
    expect(inner.trim()).toBe("• Qubit Terminal v0.1.0 •");
    expect(Math.abs(left - right)).toBeLessThanOrEqual(1);
  });

  it("writes help and website as OSC 8 links", () => {
    const all = renderBanner(local, 200).join("\n");
    expect(all).toContain(`\x1b]8;;${HELP_URI}\x07`);
    expect(all).toContain(`\x1b]8;;${WEBSITE_URL}\x07`);
  });

  it("describes the shell for local tabs and the distribution for WSL", () => {
    expect(text(local)[0]).toBe("Shell: PowerShell 7 (pwsh.exe)");
    const wsl = text({ ...local, kind: "wsl", distro: "Ubuntu-24.04" });
    expect(wsl[0]).toBe("Linux distribution: Ubuntu-24.04");
    expect(wsl[1]).toBe("Windows drives are mounted into /mnt (by default)");
  });

  it("reports the X display honestly", () => {
    expect(text(local)).toContain("No X server found; start one to use X11 sessions");
    expect(text({ ...local, xServer: true })).toContain("X server found, X11 sessions use localhost:0.0");
    expect(text({ ...local, display: "10.0.0.5:0.0" })).toContain("Your DISPLAY is set to 10.0.0.5:0.0");
  });

  it("reports the agent and tunnel count", () => {
    expect(text(local)).toContain("SSH agent is running, 1 tunnel active");
    expect(text({ ...local, sshAgent: false, activeTunnels: 2 })).toContain("SSH agent not found, 2 tunnels active");
  });

  it("formats uptime", () => {
    expect(formatUptime(93000)).toBe("1d 1h");
    expect(formatUptime(3700)).toBe("1h 1m");
    expect(formatUptime(120)).toBe("2 min");
  });
});
