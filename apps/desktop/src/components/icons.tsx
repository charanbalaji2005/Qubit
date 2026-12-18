// Qubit's icon set: flat Lucide glyphs, one solid colour per concept, the way
// classic desktop toolbars colour-code their tools. Plus distribution badges
// and status dots.
import clsx from "clsx";
import {
  Box, Braces, Cloud, Columns2, FolderOpen, Gauge, GitBranch, House, Layers, Monitor, MonitorPlay, MonitorSmartphone, Network, Package, Radio,
  Puzzle, ScrollText, Server, Settings, Ship, SquareTerminal, Star, Terminal, Waypoints, Wrench, Zap, type LucideIcon,
} from "lucide-react";

export const PALETTE = {
  blue: "#4ba0f5",
  sky: "#38bdf8",
  green: "#4ec267",
  teal: "#2ec4b6",
  cyan: "#22c3d6",
  yellow: "#f2c443",
  orange: "#f08c2e",
  red: "#f0544f",
  pink: "#e0679a",
  violet: "#a87ff0",
  slate: "#a6adb8",
  white: "#e8e8e8",
} as const;

export const ICONS: Record<string, { icon: LucideIcon; color: string }> = {
  home: { icon: House, color: PALETTE.blue },
  session: { icon: MonitorPlay, color: PALETTE.blue },
  terminal: { icon: SquareTerminal, color: PALETTE.white },
  sessions: { icon: Star, color: PALETTE.yellow },
  local: { icon: Terminal, color: PALETTE.slate },
  remote: { icon: MonitorSmartphone, color: PALETTE.sky },
  servers: { icon: Server, color: PALETTE.green },
  containers: { icon: Box, color: PALETTE.cyan },
  cloud: { icon: Cloud, color: PALETTE.violet },
  linux: { icon: Layers, color: PALETTE.orange },
  packages: { icon: Package, color: PALETTE.orange },
  tools: { icon: Wrench, color: PALETTE.orange },
  tunnels: { icon: Waypoints, color: PALETTE.violet },
  network: { icon: Network, color: PALETTE.teal },
  settings: { icon: Settings, color: PALETTE.slate },
  files: { icon: FolderOpen, color: PALETTE.yellow },
  macros: { icon: ScrollText, color: PALETTE.pink },
  quick: { icon: Zap, color: PALETTE.yellow },
  split: { icon: Columns2, color: PALETTE.blue },
  multiexec: { icon: Radio, color: PALETTE.red },
  monitor: { icon: Gauge, color: PALETTE.green },
  display: { icon: Monitor, color: PALETTE.sky },
  kubernetes: { icon: Ship, color: PALETTE.sky },
  devops: { icon: GitBranch, color: PALETTE.green },
  plugins: { icon: Puzzle, color: PALETTE.violet },
  devtools: { icon: Braces, color: PALETTE.yellow },
};

/** A coloured glyph for a named concept (see ICONS). */
export function AppIcon({ id, size = 16, className, strokeWidth = 1.9 }: { id: string; size?: number; className?: string; strokeWidth?: number }) {
  const n = ICONS[id] ?? ICONS.terminal;
  const Icon = n.icon;
  return <Icon size={size} color={n.color} strokeWidth={strokeWidth} className={clsx("shrink-0", className)} aria-hidden />;
}

/** A coloured Lucide glyph. */
export function Glyph({ icon: Icon, color, size = 16, className }: { icon: LucideIcon; color: string; size?: number; className?: string }) {
  return <Icon size={size} color={color} strokeWidth={1.9} className={clsx("shrink-0", className)} aria-hidden />;
}

// ---------------------------------------------------------------------------
// Distribution images are packaged locally (public/distro-logos, see its
// README), so first paint needs no manifest fetch. Unknown ids fall back to a
// plain monogram.
// ---------------------------------------------------------------------------

export const DISTROS: Record<string, { name: string; color: string; glyph: string }> = {
  ubuntu: { name: "Ubuntu", color: "#E95420", glyph: "U" },
  debian: { name: "Debian", color: "#C70036", glyph: "D" },
  fedora: { name: "Fedora", color: "#3C6EB4", glyph: "F" },
  ubi: { name: "Red Hat", color: "#EE0000", glyph: "R" },
  centos: { name: "CentOS", color: "#932279", glyph: "C" },
  rocky: { name: "Rocky", color: "#10B981", glyph: "R" },
  alma: { name: "AlmaLinux", color: "#1A6FB0", glyph: "A" },
  oracle: { name: "Oracle", color: "#C74634", glyph: "O" },
  arch: { name: "Arch", color: "#1793D1", glyph: "A" },
  alpine: { name: "Alpine", color: "#2B79A8", glyph: "A" },
  opensuse: { name: "openSUSE", color: "#73BA25", glyph: "S" },
  kali: { name: "Kali", color: "#367BF0", glyph: "K" },
  amazon: { name: "Amazon", color: "#E88B00", glyph: "A" },
  nixos: { name: "Nix", color: "#5277C3", glyph: "N" },
  gentoo: { name: "Gentoo", color: "#6E62A8", glyph: "G" },
  mint: { name: "Mint", color: "#69A92E", glyph: "M" },
  windows: { name: "Windows", color: "#0078D4", glyph: "W" },
  macos: { name: "macOS", color: "#8E8E93", glyph: "M" },
  freebsd: { name: "FreeBSD", color: "#AB2B28", glyph: "B" },
  linux: { name: "Linux", color: "#5A5A5F", glyph: "L" },
};

/** Guess a distro id from an OS string such as "Ubuntu 24.04.1 LTS". */
export function distroFromOs(os: string | null | undefined): string | null {
  if (!os) return null;
  const s = os.toLowerCase();
  const rules: [string, string][] = [
    ["ubuntu", "ubuntu"], ["debian", "debian"], ["fedora", "fedora"], ["red hat", "ubi"], ["rhel", "ubi"], ["centos", "centos"],
    ["rocky", "rocky"], ["alma", "alma"], ["oracle", "oracle"], ["arch", "arch"], ["alpine", "alpine"], ["suse", "opensuse"],
    ["kali", "kali"], ["amazon", "amazon"], ["nixos", "nixos"], ["gentoo", "gentoo"], ["mint", "mint"], ["windows", "windows"],
    ["mac", "macos"], ["darwin", "macos"], ["freebsd", "freebsd"], ["linux", "linux"],
  ];
  return rules.find(([k]) => s.includes(k))?.[1] ?? null;
}

export function DistroBadge({ id, size = 16, className }: { id: string | null | undefined; size?: number; className?: string }) {
  const d = (id && DISTROS[id]) || DISTROS.linux;
  if (id && Object.hasOwn(DISTROS, id)) {
    return <img src={`/distro-logos/${id}.svg`} alt={d.name} title={d.name} width={size} height={size} draggable={false} className={clsx("shrink-0", className)} />;
  }
  return (
    <span
      className={clsx("inline-flex shrink-0 select-none items-center justify-center font-semibold leading-none text-white", className)}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.58), borderRadius: Math.max(2, Math.round(size * 0.22)), background: d.color }}
      title={d.name}
    >
      {d.glyph}
    </span>
  );
}

export type Tone = "ok" | "warn" | "bad" | "idle" | "busy";
const TONE_COLOR: Record<Tone, string> = { ok: "#4ec267", warn: "#e5a33a", bad: "#f0544f", idle: "#6e6e70", busy: "#4ba0f5" };

/** Small status dot. "busy" blinks; everything else is still. */
export function LiveDot({ tone, size = 7 }: { tone: Tone; size?: number }) {
  return <span className={clsx("inline-block shrink-0 rounded-full", tone === "busy" && "anim-blink")} style={{ width: size, height: size, background: TONE_COLOR[tone] }} />;
}

/** Page header for the full-page views. */
export function ViewHeader({ icon, title, subtitle, actions }: { icon: string; title: string; subtitle?: string; actions?: React.ReactNode }) {
  return (
    <div className="mb-4 flex items-center gap-3 border-b border-border pb-3">
      <AppIcon id={icon} size={26} strokeWidth={1.7} />
      <div className="min-w-0 flex-1">
        <h1 className="text-[16px] font-semibold leading-tight">{title}</h1>
        {subtitle && <p className="mt-0.5 text-[12px] text-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-1.5">{actions}</div>}
    </div>
  );
}
