export function bytes(n: number | null | undefined, digits = 1): string {
  if (n == null || !isFinite(n)) return "—";
  const units = ["B", "KB", "MB", "GB", "TB", "PB"];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(i === 0 ? 0 : digits)} ${units[i]}`;
}

export const kb = (n: number | null | undefined) => (n == null ? "—" : bytes(n * 1024));

export function rate(bps: number | null | undefined): string {
  return bps == null ? "—" : `${bytes(bps)}/s`;
}

export function pct(v: number | null | undefined): string {
  return v == null || !isFinite(v) ? "—" : `${Math.round(v)}%`;
}

export function duration(secs: number | null | undefined): string {
  if (secs == null) return "—";
  const d = Math.floor(secs / 86400);
  const h = Math.floor((secs % 86400) / 3600);
  const m = Math.floor((secs % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

export function mode(m: number | null | undefined, isDir = false): string {
  if (m == null) return "—";
  const r = (b: number, c: string) => (m & b ? c : "-");
  return (
    (isDir ? "d" : "-") +
    r(0o400, "r") + r(0o200, "w") + r(0o100, "x") +
    r(0o040, "r") + r(0o020, "w") + r(0o010, "x") +
    r(0o004, "r") + r(0o002, "w") + r(0o001, "x")
  );
}

export function ago(ts: number | null | undefined): string {
  if (!ts) return "never";
  const s = Math.max(0, Date.now() / 1000 - ts);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

export function joinPath(dir: string, name: string): string {
  return dir.endsWith("/") ? dir + name : `${dir}/${name}`;
}

export function parentPath(p: string): string {
  if (p === "/" || p === "") return "/";
  // Windows drive roots ("C:/") and WSL roots ("//wsl.localhost/Ubuntu") have no parent.
  if (/^[A-Za-z]:\/?$/.test(p)) return p.slice(0, 2) + "/";
  if (/^\/\/[^/]+\/[^/]+\/?$/.test(p)) return p.replace(/\/$/, "");
  if (/^[A-Za-z]:\/[^/]+\/?$/.test(p)) return p.slice(0, 3);
  const t = p.replace(/\/+$/, "");
  const i = t.lastIndexOf("/");
  return i <= 0 ? "/" : t.slice(0, i);
}

export function decodeBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** "1.2 / 8.0 GB" — both values in the unit of the total, for tight spaces. */
export function pair(used: number | null | undefined, total: number | null | undefined): string {
  if (used == null || total == null || !total) return "—";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  let t = total;
  while (t >= 1024 && i < units.length - 1) {
    t /= 1024;
    i++;
  }
  const u = used / Math.pow(1024, i);
  const d = t >= 100 ? 0 : 1;
  return `${u.toFixed(d)}/${t.toFixed(d)} ${units[i]}`;
}
