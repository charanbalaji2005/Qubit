// Typed wrappers around the Rust commands. Every call goes through `call`,
// which normalises errors into `ApiError`.
import { Channel, invoke } from "@tauri-apps/api/core";

export type AuthMethod = "password" | "privateKey" | "agent" | "keyboardInteractive";
export type EnvLabel = "none" | "production" | "staging" | "development" | "research";

export interface ConnectionProfile {
  id: string;
  name: string;
  host: string;
  port: number;
  username: string;
  auth: AuthMethod;
  keyPath: string | null;
  jumpId: string | null;
  folder: string | null;
  env: EnvLabel;
  tags: string[];
  favorite: boolean;
  keepaliveSecs: number;
  hasSecret: boolean;
  createdAt: number;
  lastUsedAt: number | null;
}

export interface HostKeyInfo {
  host: string;
  port: number;
  algorithm: string;
  fingerprint: string;
  publicKey: string;
}

export interface ApiError {
  code: string;
  message: string;
  hostKey?: HostKeyInfo;
}

export function isApiError(e: unknown): e is ApiError {
  return typeof e === "object" && e !== null && "code" in e && "message" in e;
}

export function errorMessage(e: unknown): string {
  if (isApiError(e)) return e.message;
  if (e instanceof Error) return e.message;
  return String(e);
}

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(cmd, args);
  } catch (e) {
    if (isApiError(e)) throw e;
    throw { code: "error", message: errorMessage(e) } satisfies ApiError;
  }
}

export interface ShellInfo {
  id: string;
  name: string;
  kind: string;
  program: string;
  args: string[];
  isDefault: boolean;
}

export type TermMsg = { type: "data"; data: string } | { type: "exit"; code: number | null };

export interface OpenedSession {
  sessionId: string;
  title: string;
  kind: string;
}

export interface Credentials {
  password?: string;
  passphrase?: string;
  remember?: boolean;
}

export interface HostMetrics {
  os: string | null;
  kernel: string | null;
  cpuCount: number | null;
  cpuPercent: number | null;
  load: [number, number, number] | null;
  memTotalKb: number | null;
  memUsedKb: number | null;
  swapTotalKb: number | null;
  swapUsedKb: number | null;
  diskTotalKb: number | null;
  diskUsedKb: number | null;
  netRxBps: number | null;
  netTxBps: number | null;
  uptimeSecs: number | null;
  gpus: { name: string; utilizationPercent: number | null; memoryUsedMb: number | null; memoryTotalMb: number | null; temperatureC: number | null }[];
  rttMs: number | null;
}

export interface LocalMetrics {
  cpuPercent: number;
  cpuCount: number;
  memTotalBytes: number;
  memUsedBytes: number;
  diskTotalBytes: number;
  diskUsedBytes: number;
  netRxBps: number | null;
  netTxBps: number | null;
  uptimeSecs: number;
  os: string | null;
  hostname: string | null;
}

export interface RemoteEntry {
  name: string;
  path: string;
  kind: "file" | "dir" | "symlink" | "other";
  size: number;
  mode: number | null;
  mtime: number | null;
  uid: number | null;
  gid: number | null;
  owner: string | null;
  group: string | null;
  hidden: boolean;
}

export interface TransferResult {
  transferId: string;
  bytes: number;
  sha256: string;
  verified: boolean | null;
  seconds: number;
}

export interface TunnelSpec {
  id: string;
  name: string;
  connectionId: string;
  kind: "local" | "dynamic";
  bindHost: string;
  bindPort: number;
  destHost: string | null;
  destPort: number | null;
  autoStart: boolean;
}

export interface TunnelView extends TunnelSpec {
  running: boolean;
  bound: string | null;
  stats: { bytesUp: number; bytesDown: number; active: number; total: number; errors: number } | null;
  startedAt: number | null;
  publicBind: boolean;
}

export interface Snippet {
  id: string;
  name: string;
  command: string;
  description: string;
}

export interface Distro {
  id: string;
  name: string;
  version: string;
  description: string;
  image: string;
  packageManager: string;
  wslName: string | null;
  color: string;
  note: string | null;
}

export interface EngineStatus {
  engine: "docker" | "podman";
  installed: boolean;
  running: boolean;
  version: string | null;
  detail: string | null;
}

export interface RuntimeReport {
  os: string;
  osVersion: string | null;
  arch: string;
  cpuCount: number;
  totalMemoryBytes: number;
  wsl: { available: boolean; distros: { name: string; state: string; version: number; isDefault: boolean }[]; detail: string | null } | null;
  engines: EngineStatus[];
  recommended: string | null;
}

export interface ContainerInfo {
  id: string;
  name: string;
  image: string;
  state: string;
  status: string;
  engine: "docker" | "podman";
  managed: boolean;
  distro: string | null;
}

export interface LaunchOptions {
  memoryMb?: number;
  cpus?: number;
  ports?: [number, number][];
  hostDir?: string;
}

export interface PingSummary {
  results: { seq: number; addr: string | null; ms: number | null; error: string | null }[];
  sent: number;
  received: number;
  minMs: number | null;
  avgMs: number | null;
  maxMs: number | null;
}

export interface DnsAnswer { name: string; recordType: string; ttl: number; value: string }
export interface PortResult { port: number; open: boolean; ms: number | null; detail: string }
export interface DoctorStep { name: string; ok: boolean; ms: number | null; detail: string }
export interface SubnetInfo {
  cidr: string; version: number; network: string; netmask: string; wildcard: string | null; broadcast: string | null;
  firstHost: string; lastHost: string; prefixLen: number; totalAddresses: string; usableHosts: string; isPrivate: boolean;
}
export interface InterfaceInfo { name: string; mac: string; addresses: string[]; rxBytes: number; txBytes: number }
export interface SshConfigHost { alias: string; hostName: string | null; user: string | null; port: number | null; identityFile: string | null; proxyJump: string | null }
export interface KnownHostEntry { hosts: string; algorithm: string; fingerprint: string }
export interface AuditEvent { id: number; at: number; kind: string; target: string; detail: string }
export interface AppInfo { version: string; dataDir: string; platform: string; arch: string; keyring: { Ok: null } | { Err: string }; knownHostsFile: string; username: string | null; hostname: string | null }
export interface SystemSummary { os: string | null; kernel: string | null; hostname: string | null; username: string | null; uptimeSecs: number; cpuCount: number; memTotalBytes: number; sshAgent: boolean; activeTunnels: number; display: string | null; xServer: boolean }
export interface RemoteLaunch { client: string; program: string; args: string[] }
export interface ExecOutput { stdout: string; stderr: string; exitCode: number | null; truncated: boolean }

export interface ServerConfig { root: string; port: number; public: boolean }
export interface ServerStatus { id: string; running: boolean; bound: string | null; config: ServerConfig | null; startedAt: number | null; requests: number }
export interface TelemetryStatus { available: boolean; consent: boolean | null; installId: string | null }

/** Usage-statistics key for a session kind (never a host or user name). */
export function usageKind(spec: OpenSpec): string {
  return spec.type === "client" ? `client:${spec.protocol.toLowerCase().replace(/[^a-z0-9_.-]/g, "")}` : spec.type;
}

/** Count an opened session for the opt-in usage statistics (no-op without consent). */
export function trackUsage(kind: string) {
  invoke("telemetry_track", { kind }).catch(() => {});
}

export type OpenSpec =
  | { type: "local"; shellId?: string }
  | { type: "client"; protocol: string; host: string; user: string; port: number }
  | { type: "ssh"; profile: ConnectionProfile; shareSessionId?: string }
  | { type: "linux"; engine: string; distroId: string; options?: LaunchOptions }
  | { type: "container"; engine: string; container: string; label: string }
  | { type: "wsl"; name: string; install: boolean }
  | { type: "kube"; context: string; namespace: string; pod: string; container?: string | null };

export const api = {
  appInfo: () => call<AppInfo>("app_info"),
  shells: () => call<ShellInfo[]>("shells_list"),

  open(spec: OpenSpec, cols: number, rows: number, channel: Channel<TermMsg>, credentials?: Credentials): Promise<OpenedSession> {
    // Count only sessions that really opened: failed logins, retries and
    // host-key prompts would otherwise each be counted.
    const opened = api.openSession(spec, cols, rows, channel, credentials);
    opened.then(() => trackUsage(usageKind(spec)), () => {});
    return opened;
  },
  openSession(spec: OpenSpec, cols: number, rows: number, channel: Channel<TermMsg>, credentials?: Credentials): Promise<OpenedSession> {
    switch (spec.type) {
      case "client":
        return call<OpenedSession>("term_open_client", { client: spec, cols, rows, channel });
      case "local":
        return call<OpenedSession>("term_open_local", { shellId: spec.shellId ?? null, cols, rows, channel });
      case "ssh":
        if (spec.shareSessionId) {
          // Reuse the authenticated connection; fall back to a fresh login if it is gone.
          return call<OpenedSession>("term_open_ssh_shared", { sourceSessionId: spec.shareSessionId, title: spec.profile.name, cols, rows, channel }).catch(() =>
            call<OpenedSession>("term_open_ssh", { profile: spec.profile, credentials: credentials ?? null, cols, rows, channel }),
          );
        }
        return call<OpenedSession>("term_open_ssh", { profile: spec.profile, credentials: credentials ?? null, cols, rows, channel });
      case "linux":
        return call<OpenedSession>("term_open_linux", { engine: spec.engine, distroId: spec.distroId, options: spec.options ?? null, cols, rows, channel });
      case "container":
        return call<OpenedSession>("term_open_container", { engine: spec.engine, container: spec.container, cols, rows, channel });
      case "wsl":
        return call<OpenedSession>("term_open_wsl", { name: spec.name, install: spec.install, cols, rows, channel });
      case "kube":
        return call<OpenedSession>("term_open_kube", { context: spec.context, namespace: spec.namespace, pod: spec.pod, container: spec.container ?? null, cols, rows, channel });
    }
  },
  write: (sessionId: string, data: string) => call<void>("term_write", { sessionId, data }),
  resize: (sessionId: string, cols: number, rows: number) => call<void>("term_resize", { sessionId, cols, rows }),
  close: (sessionId: string) => call<void>("term_close", { sessionId }),
  promptAnswer: (id: string, answers: string[] | null) => call<void>("prompt_answer", { id, answers }),
  sshMetrics: (sessionId: string) => call<HostMetrics>("ssh_metrics", { sessionId }),
  sshExec: (sessionId: string, command: string) => call<ExecOutput>("ssh_exec", { sessionId, command }),
  localMetrics: () => call<LocalMetrics>("local_metrics"),

  connections: () => call<ConnectionProfile[]>("connections_list"),
  saveConnection: (profile: ConnectionProfile, secret?: { password?: string; passphrase?: string }) =>
    call<ConnectionProfile>("connection_save", { profile, secret: secret ?? null }),
  deleteConnection: (id: string) => call<void>("connection_delete", { id }),
  toggleFavorite: (id: string) => call<ConnectionProfile>("connection_toggle_favorite", { id }),
  sshCommand: (id: string) => call<string>("connection_ssh_command", { id }),
  sshConfigPreview: () => call<SshConfigHost[]>("ssh_config_preview"),
  sshConfigImport: (aliases: string[]) => call<number>("ssh_config_import", { aliases }),

  trustHostKey: (k: HostKeyInfo) => call<void>("hostkey_trust", { host: k.host, port: k.port, publicKey: k.publicKey }),
  forgetHostKey: (host: string, port: number) => call<number>("hostkey_forget", { host, port }),
  knownHosts: () => call<KnownHostEntry[]>("hostkey_list"),

  sftpHome: (sessionId: string) => call<string>("sftp_home", { sessionId }),
  sftpList: (sessionId: string, path: string) => call<RemoteEntry[]>("sftp_list", { sessionId, path }),
  sftpMkdir: (sessionId: string, path: string) => call<void>("sftp_mkdir", { sessionId, path }),
  sftpRename: (sessionId: string, from: string, to: string) => call<void>("sftp_rename", { sessionId, from, to }),
  sftpChmod: (sessionId: string, path: string, mode: number) => call<void>("sftp_chmod", { sessionId, path, mode }),
  sftpRemove: (sessionId: string, path: string) => call<void>("sftp_remove", { sessionId, path }),
  sftpReadText: (sessionId: string, path: string) => call<string>("sftp_read_text", { sessionId, path }),
  sftpWriteText: (sessionId: string, path: string, content: string) => call<void>("sftp_write_text", { sessionId, path, content }),
  sftpDownload: (sessionId: string, transferId: string, remote: string, local: string, verify: boolean) =>
    call<TransferResult>("sftp_download", { sessionId, transferId, remote, local, verify }),
  sftpUpload: (sessionId: string, transferId: string, local: string, remote: string, verify: boolean) =>
    call<TransferResult>("sftp_upload", { sessionId, transferId, local, remote, verify }),
  cancelTransfer: (transferId: string) => call<void>("transfer_cancel", { transferId }),

  tunnels: () => call<TunnelView[]>("tunnels_list"),
  saveTunnel: (tunnel: TunnelSpec) => call<TunnelSpec>("tunnel_save", { tunnel }),
  deleteTunnel: (id: string) => call<void>("tunnel_delete", { id }),
  startTunnel: (id: string, credentials?: Credentials) => {
    return call<void>("tunnel_start", { id, credentials: credentials ?? null }).then(() => trackUsage("tunnel"));
  },
  stopTunnel: (id: string) => call<void>("tunnel_stop", { id }),

  snippets: () => call<Snippet[]>("snippets_list"),
  saveSnippet: (snippet: Snippet) => call<Snippet>("snippet_save", { snippet }),
  deleteSnippet: (id: string) => call<void>("snippet_delete", { id }),

  settings: () => call<Record<string, unknown>>("settings_get"),
  setSetting: (key: string, value: unknown) => call<void>("settings_set", { key, value }),
  auditLog: (limit = 200) => call<AuditEvent[]>("audit_log", { limit }),
  broadcastAudit: (targets: string[], command: string) => call<void>("broadcast_audit", { targets, command }),

  ping: (host: string, port: number, count: number) => call<PingSummary>("net_ping", { host, port, count }),
  dns: (name: string, recordType: string) => call<DnsAnswer[]>("net_dns", { name, recordType }),
  reverseDns: (ip: string) => call<string[]>("net_reverse", { ip }),
  ports: (host: string, ports: string, authorized: boolean) => call<PortResult[]>("net_ports", { host, ports, authorized }),
  subnet: (input: string) => call<SubnetInfo>("net_subnet", { input }),
  doctor: (host: string, port: number) => call<DoctorStep[]>("net_doctor", { host, port }),
  interfaces: () => call<InterfaceInfo[]>("net_interfaces"),

  detectRuntimes: () => call<RuntimeReport>("runtime_detect"),
  distros: () => call<Distro[]>("distro_catalog"),
  containers: (engine: string) => call<ContainerInfo[]>("containers_list", { engine }),
  stopLinux: (engine: string, distroId: string) => call<void>("linux_env_stop", { engine, distroId }),
  removeLinux: (engine: string, distroId: string, deleteHome: boolean) => call<void>("linux_env_remove", { engine, distroId, deleteHome }),
  containerAction: (engine: string, container: string, action: "start" | "stop" | "restart") => call<void>("container_action", { engine, container, action }),
  systemSummary: () => call<SystemSummary>("system_summary"),
  servers: () => call<ServerStatus[]>("servers_list"),
  startServer: (id: string, config: ServerConfig) => call<ServerStatus>("server_start", { id, config }),
  stopServer: (id: string) => call<ServerStatus>("server_stop", { id }),
  telemetryStatus: () => call<TelemetryStatus>("telemetry_status"),
  setTelemetryConsent: (allow: boolean) => call<TelemetryStatus>("telemetry_set_consent", { allow }),
  remoteDesktop: (protocol: "rdp" | "vnc", host: string, port?: number, username?: string) => {
    return call<RemoteLaunch>("remote_desktop_launch", { protocol, host, port: port ?? null, username: username || null }).then((r) => {
      trackUsage(protocol);
      return r;
    });
  },
};

export function newProfile(partial: Partial<ConnectionProfile> = {}): ConnectionProfile {
  return {
    id: "",
    name: "",
    host: "",
    port: 22,
    username: "root",
    auth: "password",
    keyPath: null,
    jumpId: null,
    folder: null,
    env: "none",
    tags: [],
    favorite: false,
    keepaliveSecs: 30,
    hasSecret: false,
    createdAt: 0,
    lastUsedAt: null,
    ...partial,
  };
}
