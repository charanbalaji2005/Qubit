// Welcome box written at the top of a new local or WSL terminal tab. Pure
// string building (no I/O) so the layout can be unit-tested.

/** A run of text with one style. `href` turns it into an OSC 8 hyperlink. */
export interface Seg {
  t: string;
  sgr?: string;
  href?: string;
}
export type Line = Seg[];

export const HELP_URI = "qubit:help";
export const ABOUT_URI = "qubit:about";
export const WEBSITE_URL = "https://github.com/charanbalaji2005/Qubit";

const ESC = "\x1b[";
const RESET = `${ESC}0m`;
export const STYLE = {
  border: `${ESC}38;5;74m`,
  title: `${ESC}1;38;5;41m`,
  subtitle: `${ESC}38;5;220m`,
  bullet: `${ESC}38;5;252m`,
  text: `${ESC}38;5;252m`,
  value: `${ESC}38;5;39m`,
  path: `${ESC}38;5;170m`,
  good: `${ESC}38;5;41m`,
  muted: `${ESC}38;5;244m`,
  link: `${ESC}4;38;5;39m`,
} as const;

export interface BannerFacts {
  version?: string | null;
  kind: "local" | "wsl";
  /** Shell name and program for local tabs, e.g. "PowerShell 7", "pwsh.exe". */
  shell?: string;
  program?: string | null;
  /** WSL distribution name. */
  distro?: string;
  os?: string | null;
  kernel?: string | null;
  username?: string | null;
  hostname?: string | null;
  uptimeSecs?: number;
  sshAgent?: boolean;
  activeTunnels?: number;
  display?: string | null;
  xServer?: boolean;
}

export function formatUptime(secs: number) {
  const d = Math.floor(secs / 86400);
  const h = Math.floor((secs % 86400) / 3600);
  const m = Math.floor((secs % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m} min`;
}

const seg = (t: string, sgr: string = STYLE.text, href?: string): Seg => ({ t, sgr, href });
const plain = (t: string) => seg(t);
const val = (t: string) => seg(t, STYLE.value);

/** The info lines, in display order. */
export function bannerLines(f: BannerFacts): Line[] {
  const lines: Line[] = [];
  if (f.kind === "wsl") {
    lines.push([plain("Linux distribution: "), val(f.distro || "default")]);
    lines.push([plain("Windows drives are mounted into "), seg("/mnt", STYLE.path), plain(" (by default)")]);
  } else {
    const shell: Line = [plain("Shell: "), val(f.shell || "default")];
    if (f.program) shell.push(plain(" ("), seg(f.program, STYLE.path), plain(")"));
    lines.push(shell);
  }
  if (f.os) {
    const sys: Line = [plain("System: "), val(f.os)];
    if (f.kernel) sys.push(plain(", kernel "), val(f.kernel));
    lines.push(sys);
  }
  if (f.username || f.hostname) {
    const who: Line = [plain("Signed in as "), val(`${f.username ?? "?"}@${f.hostname ?? "?"}`)];
    if (f.uptimeSecs) who.push(plain(", up "), val(formatUptime(f.uptimeSecs)));
    lines.push(who);
  }
  const tunnels = f.activeTunnels ?? 0;
  lines.push([
    plain("SSH agent "),
    f.sshAgent ? seg("is running", STYLE.good) : seg("not found", STYLE.muted),
    plain(", "),
    val(String(tunnels)),
    plain(tunnels === 1 ? " tunnel active" : " tunnels active"),
  ]);
  if (f.display) lines.push([plain("Your DISPLAY is set to "), seg(f.display, STYLE.path)]);
  else if (f.xServer) lines.push([plain("X server found, X11 sessions use "), seg("localhost:0.0", STYLE.path)]);
  else lines.push([plain("No X server found; start one to use X11 sessions")]);
  lines.push([
    plain("For more "),
    seg("info", STYLE.value, ABOUT_URI),
    plain(", ctrl+click on "),
    seg("help", STYLE.link, HELP_URI),
    plain(" or visit our "),
    seg("website", STYLE.link, WEBSITE_URL),
    plain("."),
  ]);
  return lines;
}

const lineLength = (l: Line) => l.reduce((n, s) => n + s.t.length, 0);

/** Cut a line to `max` columns, ending in an ellipsis when it was longer. */
function truncate(line: Line, max: number): Line {
  if (lineLength(line) <= max) return line;
  const out: Line = [];
  let room = max - 1;
  for (const s of line) {
    if (room <= 0) break;
    out.push({ ...s, t: s.t.slice(0, room) });
    room -= s.t.length;
  }
  out.push(plain("…"));
  return out;
}

function encode(line: Line) {
  return line
    .map((s) => {
      const text = `${s.sgr ?? ""}${s.t}${RESET}`;
      return s.href ? `\x1b]8;;${s.href}\x07${text}\x1b]8;;\x07` : text;
    })
    .join("");
}

/**
 * Render the box for a terminal `cols` wide. Every row has the same width and
 * never exceeds `cols`, so it neither wraps nor misaligns.
 */
export function renderBanner(f: BannerFacts, cols: number): string[] {
  const title = `• Qubit Terminal${f.version ? ` v${f.version}` : ""} •`;
  const subtitle = "(SSH client, SFTP, tunnels and network tools)";
  const items = bannerLines(f).map((l): Line => [seg("► ", STYLE.bullet), ...l]);
  const natural = Math.max(title.length, subtitle.length, ...items.map(lineLength));
  // Box = "│ " + inner + " │".
  const inner = Math.max(10, Math.min(natural, cols - 4));
  const B = STYLE.border;
  const row = (l: Line) => {
    const cut = truncate(l, inner);
    return `${B}│${RESET} ${encode(cut)}${" ".repeat(inner - lineLength(cut))} ${B}│${RESET}`;
  };
  const centered = (t: string, sgr: string) => {
    const cut = t.length > inner ? t.slice(0, inner) : t;
    const left = Math.floor((inner - cut.length) / 2);
    return row([plain(" ".repeat(left)), seg(cut, sgr)]);
  };
  return [
    `${B}┌${"─".repeat(inner + 2)}┐${RESET}`,
    centered(title, STYLE.title),
    centered(subtitle, STYLE.subtitle),
    row([]),
    ...items.map(row),
    `${B}└${"─".repeat(inner + 2)}┘${RESET}`,
  ];
}

/** Width a rendered row takes on screen: escapes and OSC 8 links removed. */
export function visibleWidth(s: string) {
  // eslint-disable-next-line no-control-regex
  return s.replace(/\x1b\]8;;[^\x07]*\x07/g, "").replace(/\x1b\[[0-9;]*m/g, "").length;
}
