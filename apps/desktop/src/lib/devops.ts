// Typed wrappers for the Docker, Kubernetes and CI/CD commands (src-tauri/src/devops.rs).
import { Channel, invoke } from "@tauri-apps/api/core";
import { errorMessage, isApiError, type ApiError, type OpenedSession, type TermMsg } from "./api";

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(cmd, args);
  } catch (e) {
    if (isApiError(e)) throw e;
    throw { code: "error", message: errorMessage(e) } satisfies ApiError;
  }
}

export type Engine = "docker" | "podman";

export interface ImageInfo { id: string; repository: string; tag: string; size: string; created: string }
export interface ContainerStats { name: string; cpu: string; memUsage: string; memPercent: string; netIo: string; blockIo: string; pids: string }
export interface VolumeInfo { name: string; driver: string }
export interface ComposeProject { name: string; status: string; configFiles: string }

export interface KubeContext { name: string; cluster: string; namespace: string | null; server: string | null }
export interface KubeConfig { current: string | null; contexts: KubeContext[] }
export interface KubeRow {
  name: string;
  namespace: string | null;
  status: string;
  tone: "ok" | "warn" | "bad" | "idle";
  cells: [string, string][];
  containers: string[];
  created: string | null;
}
export interface PortForward { id: string; context: string; namespace: string; target: string; local: number; remote: number; running: boolean; message: string }

export interface ToolStatus { id: string; name: string; installed: boolean; version: string | null }
export interface WorkflowRun {
  id: number;
  name: string;
  title: string;
  branch: string;
  sha: string;
  event: string;
  status: string;
  conclusion: string | null;
  runNumber: number;
  actor: string;
  createdAt: string;
  updatedAt: string;
  url: string;
}
export interface WorkflowJob { name: string; status: string; conclusion: string | null; startedAt: string; completedAt: string; steps: [string, string][] }

/** Resource kinds shown in the Kubernetes page, in menu order. */
export const KUBE_KINDS: { id: string; label: string; group: string }[] = [
  { id: "pods", label: "Pods", group: "Workloads" },
  { id: "deployments", label: "Deployments", group: "Workloads" },
  { id: "statefulsets", label: "StatefulSets", group: "Workloads" },
  { id: "daemonsets", label: "DaemonSets", group: "Workloads" },
  { id: "replicasets", label: "ReplicaSets", group: "Workloads" },
  { id: "jobs", label: "Jobs", group: "Workloads" },
  { id: "cronjobs", label: "CronJobs", group: "Workloads" },
  { id: "services", label: "Services", group: "Network" },
  { id: "ingresses", label: "Ingresses", group: "Network" },
  { id: "configmaps", label: "ConfigMaps", group: "Config" },
  { id: "secrets", label: "Secrets", group: "Config" },
  { id: "persistentvolumeclaims", label: "Volume claims", group: "Storage" },
  { id: "nodes", label: "Nodes", group: "Cluster" },
  { id: "namespaces", label: "Namespaces", group: "Cluster" },
  { id: "events", label: "Events", group: "Cluster" },
];
export const SCALABLE = ["deployments", "statefulsets", "replicasets"];
export const RESTARTABLE = ["deployments", "statefulsets", "daemonsets"];
export const FORWARDABLE = ["pods", "services", "deployments"];
export const CLUSTER_SCOPED = ["nodes", "namespaces"];

export const devops = {
  images: (engine: Engine) => call<ImageInfo[]>("docker_images", { engine }),
  pull: (engine: Engine, reference: string) => call<string>("docker_image_pull", { engine, reference }),
  removeImage: (engine: Engine, id: string) => call<void>("docker_image_remove", { engine, id }),
  stats: (engine: Engine) => call<ContainerStats[]>("docker_stats", { engine }),
  logs: (engine: Engine, container: string, tail = 500) => call<string>("docker_logs", { engine, container, tail }),
  inspect: (engine: Engine, target: string) => call<string>("docker_inspect", { engine, target }),
  removeContainer: (engine: Engine, container: string) => call<void>("docker_container_remove", { engine, container }),
  volumes: (engine: Engine) => call<VolumeInfo[]>("docker_volumes", { engine }),
  composeList: (engine: Engine) => call<ComposeProject[]>("docker_compose_ls", { engine }),
  compose: (engine: Engine, project: string, action: "up" | "down" | "restart" | "stop") => call<string>("docker_compose_action", { engine, project, action }),

  kubeConfig: () => call<KubeConfig>("kube_config"),
  kubeList: (context: string, namespace: string | null, kind: string) => call<KubeRow[]>("kube_list", { context, namespace, kind }),
  kubeDescribe: (context: string, namespace: string | null, kind: string, name: string) => call<string>("kube_describe", { context, namespace, kind, name }),
  kubeYaml: (context: string, namespace: string | null, kind: string, name: string) => call<string>("kube_yaml", { context, namespace, kind, name }),
  kubeLogs: (context: string, namespace: string, pod: string, container: string | null, tail = 500, previous = false) =>
    call<string>("kube_logs", { context, namespace, pod, container, tail, previous }),
  kubeScale: (context: string, namespace: string, kind: string, name: string, replicas: number) => call<string>("kube_scale", { context, namespace, kind, name, replicas }),
  kubeRestart: (context: string, namespace: string, kind: string, name: string) => call<string>("kube_restart", { context, namespace, kind, name }),
  kubeDelete: (context: string, namespace: string | null, kind: string, name: string) => call<string>("kube_delete", { context, namespace, kind, name }),
  kubeApply: (context: string, namespace: string | null, manifest: string, dryRun: boolean) => call<string>("kube_apply", { context, namespace, manifest, dryRun }),
  portForward: (context: string, namespace: string, kind: string, name: string, local: number, remote: number) =>
    call<PortForward>("kube_port_forward_start", { context, namespace, kind, name, local, remote }),
  portForwards: () => call<PortForward[]>("kube_port_forwards"),
  stopPortForward: (id: string) => call<void>("kube_port_forward_stop", { id }),
  openKube: (context: string, namespace: string, pod: string, container: string | null, cols: number, rows: number, channel: Channel<TermMsg>) =>
    call<OpenedSession>("term_open_kube", { context, namespace, pod, container, cols, rows, channel }),

  tools: () => call<ToolStatus[]>("devops_tools"),
  githubRuns: (repo: string) => call<WorkflowRun[]>("github_runs", { repo }),
  githubJobs: (repo: string, runId: number) => call<WorkflowJob[]>("github_jobs", { repo, runId }),
  githubRerun: (repo: string, runId: number, failedOnly: boolean) => call<void>("github_rerun", { repo, runId, failedOnly }),
  githubTokenSet: (token: string | null) => call<void>("github_token_set", { token }),
  githubTokenStatus: () => call<boolean>("github_token_status"),
};

/** One cell value from a KubeRow by column name. */
export function cell(row: KubeRow, name: string): string {
  return row.cells.find(([k]) => k === name)?.[1] ?? "";
}
