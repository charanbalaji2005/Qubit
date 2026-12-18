// Qubit's colored icon system: gradient "app tiles" around Lucide glyphs,
// distribution badges, and status indicators with subtle motion.
import clsx from "clsx";
import {
  Box, Cloud, Container, FolderOpen, Home, Layers, Monitor, MonitorSmartphone, Network, Server, Settings, SquareTerminal,
  Terminal, Waypoints, Wrench, Zap, type LucideIcon,
} from "lucide-react";


export const TONES = {
  slate: ["#475569", "#1e293b"],
  blue: ["#3b82f6", "#1d4ed8"],
  sky: ["#38bdf8", "#0284c7"],
  indigo: ["#818cf8", "#4f46e5"],
  violet: ["#a78bfa", "#7c3aed"],
  pink: ["#f472b6", "#db2777"],
  rose: ["#fb7185", "#e11d48"],
  orange: ["#fb923c", "#ea580c"],
  amber: ["#fbbf24", "#d97706"],
  green: ["#4ade80", "#16a34a"],
  emerald: ["#34d399", "#059669"],
  teal: ["#2dd4bf", "#0d9488"],
  cyan: ["#22d3ee", "#0891b2"],
  ink: ["#3f3f46", "#09090b"],
} as const;
export type Tone = keyof typeof TONES;

/** A rounded gradient tile with a white glyph. Hover wiggles the glyph. */
export function IconTile({ icon: Icon, tone, size = 28, className, animate = "wiggle" }: { icon: LucideIcon; tone: Tone; size?: number; className?: string; animate?: "wiggle" | "spin" | "pulse" | "none" }) {
  const [a, b] = TONES[tone];
  return (
    <span
      className={clsx("q-tile relative inline-flex shrink-0 items-center justify-center text-white", `q-anim-${animate}`, className)}
      style={{
        width: size,
        height: size,
        borderRadius: Math.round(size * 0.3),
        background: `linear-gradient(145deg, ${a}, ${b})`,
        boxShadow: `0 1px 0 rgba(255,255,255,0.35) inset, 0 4px 10px -4px ${b}aa`,
      }}
    >
      <Icon size={Math.round(size * 0.56)} strokeWidth={2.1} className="q-glyph" />
    </span>
  );
}

export const NAV_ICONS: Record<string, { icon: LucideIcon; tone: Tone }> = {
  home: { icon: Home, tone: "blue" },
  terminal: { icon: SquareTerminal, tone: "ink" },
  sessions: { icon: Monitor, tone: "indigo" },
  local: { icon: Layers, tone: "orange" },
  remote: { icon: MonitorSmartphone, tone: "sky" },
  servers: { icon: Server, tone: "emerald" },
  containers: { icon: Box, tone: "cyan" },
  cloud: { icon: Cloud, tone: "violet" },
  tools: { icon: Wrench, tone: "amber" },
  tunnels: { icon: Waypoints, tone: "teal" },
  network: { icon: Network, tone: "teal" },
  settings: { icon: Settings, tone: "slate" },
  files: { icon: FolderOpen, tone: "amber" },
  quick: { icon: Zap, tone: "pink" },
  container: { icon: Container, tone: "cyan" },
  shell: { icon: Terminal, tone: "ink" },
};

export function NavIcon({ id, size = 26, animate }: { id: keyof typeof NAV_ICONS | string; size?: number; animate?: "wiggle" | "spin" | "pulse" | "none" }) {
  const n = NAV_ICONS[id] ?? NAV_ICONS.terminal;
  return <IconTile icon={n.icon} tone={n.tone} size={size} animate={animate} />;
}

// ---------------------------------------------------------------------------
// Distribution images are packaged locally, so first paint needs no manifest fetch.
// ---------------------------------------------------------------------------

export const DISTROS: Record<string, { name: string; color: string; glyph: string }> = {
  ubuntu: { name: "Ubuntu", color: "#E95420", glyph: "U" },
  debian: { name: "Debian", color: "#A80030", glyph: "D" },
  fedora: { name: "Fedora", color: "#3C6EB4", glyph: "F" },
  ubi: { name: "Red Hat", color: "#EE0000", glyph: "R" },
  centos: { name: "CentOS", color: "#932279", glyph: "C" },
  rocky: { name: "Rocky", color: "#10B981", glyph: "R" },
  alma: { name: "AlmaLinux", color: "#0F4266", glyph: "A" },
  oracle: { name: "Oracle", color: "#C74634", glyph: "O" },
  arch: { name: "Arch", color: "#1793D1", glyph: "A" },
  alpine: { name: "Alpine", color: "#0D597F", glyph: "A" },
  opensuse: { name: "openSUSE", color: "#73BA25", glyph: "S" },
  kali: { name: "Kali", color: "#367BF0", glyph: "K" },
  amazon: { name: "Amazon", color: "#FF9900", glyph: "A" },
  nixos: { name: "Nix", color: "#5277C3", glyph: "N" },
  gentoo: { name: "Gentoo", color: "#54487A", glyph: "G" },
  mint: { name: "Mint", color: "#87CF3E", glyph: "M" },
  windows: { name: "Windows", color: "#0078D4", glyph: "W" },
  macos: { name: "macOS", color: "#6B7280", glyph: "" },
  freebsd: { name: "FreeBSD", color: "#AB2B28", glyph: "B" },
  linux: { name: "Linux", color: "#3F3F46", glyph: "L" },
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

export function DistroBadge({ id, size = 28, className }: { id: string | null | undefined; size?: number; className?: string }) {
  const d = (id && DISTROS[id]) || DISTROS.linux;
  if (id && Object.hasOwn(DISTROS, id)) {
    return <img src={`/distro-logos/${id}.svg`} alt={d.name} width={size} height={size} className={clsx("shrink-0", className)} />;
  }
  return (
    <span
      className={clsx("q-tile q-anim-wiggle relative inline-flex shrink-0 items-center justify-center rounded-full font-bold text-white", className)}
      style={{
        width: size,
        height: size,
        fontSize: size * 0.46,
        background: `radial-gradient(circle at 30% 25%, ${d.color}cc, ${d.color} 55%, ${d.color})`,
        boxShadow: `0 0 0 ${Math.max(1, size / 14)}px #ffffff inset, 0 0 0 ${Math.max(1, size / 14)}px ${d.color}, 0 4px 10px -4px ${d.color}`,
      }}
      title={d.name}
    >
      <span className="q-glyph">{d.glyph || "●"}</span>
    </span>
  );
}

/** Live status dot with a radiating ring while active. */
export function LiveDot({ tone, size = 8 }: { tone: "ok" | "warn" | "bad" | "idle" | "busy"; size?: number }) {
  const color = { ok: "#16a34a", warn: "#d97706", bad: "#dc2626", idle: "#a1a1aa", busy: "#2563eb" }[tone];
  return (
    <span className="relative inline-flex shrink-0" style={{ width: size, height: size }}>
      {(tone === "ok" || tone === "busy") && <span className="q-ping absolute inset-0 rounded-full" style={{ background: color }} />}
      <span className="relative inline-block rounded-full" style={{ width: size, height: size, background: color }} />
    </span>
  );
}

export function ViewHeader({ icon, title, subtitle, actions }: { icon: string; title: string; subtitle?: string; actions?: React.ReactNode }) {
  return (
    <div className="q-hover mb-5 flex items-center gap-4">
      <NavIcon id={icon} size={46} animate="pulse" />
      <div className="min-w-0 flex-1">
        <h1 className="text-[24px] font-bold tracking-tight">{title}</h1>
        {subtitle && <p className="text-[13px] text-mute">{subtitle}</p>}
      </div>
      {actions && <div className="flex shrink-0 gap-2">{actions}</div>}
    </div>
  );
}
