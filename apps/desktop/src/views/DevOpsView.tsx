import { openUrl } from "@tauri-apps/plugin-opener";
import clsx from "clsx";
import { CheckCircle2, CircleDashed, ExternalLink, GitBranch, KeyRound, Loader2, RefreshCw, RotateCw, Search, Wrench, XCircle } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { PALETTE } from "../components/icons";
import { Badge, Button, Empty, Field, Input, Modal, Section, Tabs } from "../components/ui";
import { errorMessage } from "../lib/api";
import { devops, type ToolStatus, type WorkflowJob, type WorkflowRun } from "../lib/devops";
import { useApp } from "../store/app";

const REPO_KEY = "qubit.devops.repo";

function ago(iso: string): string {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 90) return `${Math.round(s)}s ago`;
  if (s < 5400) return `${Math.round(s / 60)}m ago`;
  if (s < 129600) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}

function duration(a: string, b: string): string {
  const s = Math.round((new Date(b).getTime() - new Date(a).getTime()) / 1000);
  if (!Number.isFinite(s) || s < 0) return "";
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}

function RunIcon({ status, conclusion, size = 14 }: { status: string; conclusion: string | null; size?: number }) {
  if (status !== "completed") return <Loader2 size={size} className="anim-spin text-warn" />;
  if (conclusion === "success") return <CheckCircle2 size={size} className="text-ok" />;
  if (conclusion === "skipped" || conclusion === "cancelled" || conclusion === "neutral") return <CircleDashed size={size} className="text-muted" />;
  return <XCircle size={size} className="text-bad" />;
}

export function DevOpsView() {
  const [tab, setTab] = useState<"ci" | "tools">("ci");
  return (
    <div className="scroll-thin h-full overflow-y-auto">
      <div className="mx-auto max-w-[1160px] space-y-4 p-5">
        <div className="mb-1 flex items-center gap-3 border-b border-border pb-3">
          <GitBranch size={26} color={PALETTE.green} strokeWidth={1.7} />
          <div className="min-w-0 flex-1">
            <h1 className="text-[16px] font-semibold leading-tight">DevOps</h1>
            <p className="mt-0.5 text-[12px] text-muted">CI/CD pipelines and the command-line tools on this computer.</p>
          </div>
        </div>
        <Tabs value={tab} onChange={setTab} items={[{ id: "ci", label: "CI/CD pipelines", icon: <GitBranch size={12} /> }, { id: "tools", label: "Toolchain", icon: <Wrench size={12} /> }]} />
        {tab === "ci" ? <Pipelines /> : <Toolchain />}
      </div>
    </div>
  );
}

function Pipelines() {
  const toast = useApp((s) => s.toast);
  const [repo, setRepo] = useState(() => localStorage.getItem(REPO_KEY) ?? "");
  const [input, setInput] = useState(repo);
  const [runs, setRuns] = useState<WorkflowRun[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Keep only the id: the poll replaces `runs`, and the panel must show the
  // fresh copy (status, conclusion, re-run buttons) rather than a snapshot.
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const selected: WorkflowRun | null = runs.find((r) => r.id === selectedId) ?? null;
  const [jobs, setJobs] = useState<WorkflowJob[] | null>(null);
  const [hasToken, setHasToken] = useState(false);
  const [tokenOpen, setTokenOpen] = useState(false);

  useEffect(() => {
    devops.githubTokenStatus().then(setHasToken).catch(() => {});
  }, []);

  const load = useCallback(async () => {
    if (!repo) return;
    setLoading(true);
    try {
      const r = await devops.githubRuns(repo);
      setRuns(r);
      setError(null);
    } catch (e) {
      setRuns([]);
      setError(errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [repo]);
  useEffect(() => {
    setSelectedId(null);
    load();
  }, [load]);
  useEffect(() => {
    if (!runs.some((r) => r.status !== "completed")) return;
    const t = setInterval(load, 15000);
    return () => clearInterval(t);
  }, [runs, load]);
  const selectedStatus = selected ? `${selected.status}/${selected.conclusion ?? ""}` : null;
  useEffect(() => {
    if (selectedId === null || selectedStatus === null) return setJobs(null);
    let live = true;
    setJobs(null);
    devops
      .githubJobs(repo, selectedId)
      .then((j) => live && setJobs(j))
      .catch((e) => live && toast("error", errorMessage(e)));
    return () => {
      live = false;
    };
  }, [selectedId, selectedStatus, repo, toast]);
  const reloadTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(reloadTimer.current), []);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const v = input.trim().replace(/^https:\/\/github\.com\//, "").replace(/\.git$/, "").replace(/\/$/, "");
    localStorage.setItem(REPO_KEY, v);
    setInput(v);
    setRepo(v);
  };

  const rerun = async (failedOnly: boolean) => {
    if (!selected) return;
    try {
      await devops.githubRerun(repo, selected.id, failedOnly);
      toast("success", failedOnly ? "Re-running failed jobs" : "Re-running the workflow");
      window.clearTimeout(reloadTimer.current);
      reloadTimer.current = window.setTimeout(load, 2000);
    } catch (e) {
      toast("error", errorMessage(e));
    }
  };

  return (
    <>
      <div className="flex items-center gap-2">
        <form onSubmit={submit} className="flex flex-1 items-center gap-2">
          <div className="relative flex-1">
            <Search size={13} className="absolute left-2 top-1/2 -translate-y-1/2 text-muted" />
            <Input value={input} onChange={(e) => setInput(e.target.value)} placeholder="owner/repository or GitHub URL" className="pl-7 font-mono" aria-label="Repository" />
          </div>
          <Button type="submit" variant="primary" disabled={!input.trim()}>Show runs</Button>
        </form>
        <Button icon={<RefreshCw size={13} className={loading ? "anim-spin" : ""} />} onClick={load} disabled={!repo} title="Refresh" aria-label="Refresh" />
        <Button icon={<KeyRound size={13} />} onClick={() => setTokenOpen(true)}>{hasToken ? "Token saved" : "Add token"}</Button>
      </div>
      <p className="text-[11.5px] text-muted">
        Public repositories work without a token (60 requests an hour). A fine-grained token with Actions read access shows private repositories; Actions write access enables re-runs. The token is kept in your system keychain.
      </p>

      {!repo ? (
        <Empty icon={<GitBranch size={22} />} title="GitHub Actions">Enter a repository to see its latest workflow runs.</Empty>
      ) : error ? (
        <div className="rounded-[2px] border border-bad/50 bg-bad/10 px-3 py-2 text-[12.5px] text-bad">{error}</div>
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,0.9fr)] gap-4">
          <Section title={`Workflow runs: ${repo}`}>
            <div className="rounded-[2px] border border-border bg-bg">
              {runs.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setSelectedId(r.id)}
                  className={clsx("flex w-full items-start gap-2.5 border-b border-border px-2.5 py-2 text-left last:border-b-0", selected?.id === r.id ? "bg-select" : "hover:bg-raised")}
                >
                  <span className="mt-0.5"><RunIcon status={r.status} conclusion={r.conclusion} /></span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[12.5px] font-medium">{r.title || r.name}</div>
                    <div className="truncate text-[11.5px] text-muted">
                      {r.name} #{r.runNumber} · <span className="font-mono">{r.branch}</span> · {r.event} · {r.actor}
                    </div>
                  </div>
                  <span className="shrink-0 text-[11px] text-muted">{ago(r.createdAt)}</span>
                </button>
              ))}
              {!loading && runs.length === 0 && <p className="px-3 py-4 text-[12px] text-muted">No workflow runs.</p>}
            </div>
          </Section>
          <Section title="Jobs">
            {!selected ? (
              <p className="text-[12px] text-muted">Select a run to see its jobs and steps.</p>
            ) : (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge tone={selected.conclusion === "success" ? "ok" : selected.status !== "completed" ? "warn" : selected.conclusion === "failure" ? "bad" : "neutral"}>{selected.conclusion ?? selected.status}</Badge>
                  <span className="font-mono text-[11.5px] text-muted">{selected.sha}</span>
                  <span className="flex-1" />
                  <Button size="sm" icon={<ExternalLink size={12} />} onClick={() => openUrl(selected.url).catch(() => {})}>Open on GitHub</Button>
                  {selected.status === "completed" && hasToken && (
                    <>
                      {selected.conclusion === "failure" && <Button size="sm" icon={<RotateCw size={12} />} onClick={() => rerun(true)}>Re-run failed</Button>}
                      <Button size="sm" icon={<RotateCw size={12} />} onClick={() => rerun(false)}>Re-run all</Button>
                    </>
                  )}
                </div>
                {!jobs ? (
                  <p className="text-[12px] text-muted">Loading jobs…</p>
                ) : (
                  jobs.map((j) => (
                    <div key={j.name} className="rounded-[2px] border border-border bg-bg">
                      <div className="flex items-center gap-2 border-b border-border bg-chrome px-2.5 py-1.5">
                        <RunIcon status={j.status} conclusion={j.conclusion} size={13} />
                        <span className="flex-1 truncate text-[12.5px] font-medium">{j.name}</span>
                        <span className="text-[11px] text-muted">{j.completedAt ? duration(j.startedAt, j.completedAt) : ""}</span>
                      </div>
                      <ol className="px-2.5 py-1">
                        {j.steps.map(([name, state], i) => (
                          <li key={i} className="flex items-center gap-2 py-0.5 text-[11.5px]">
                            <RunIcon status={state === "in_progress" || state === "queued" || state === "pending" ? state : "completed"} conclusion={state} size={11} />
                            <span className={clsx("truncate", state === "skipped" ? "text-muted" : "text-fg-2")}>{name}</span>
                          </li>
                        ))}
                      </ol>
                    </div>
                  ))
                )}
              </div>
            )}
          </Section>
        </div>
      )}
      {tokenOpen && <TokenDialog hasToken={hasToken} onClose={() => setTokenOpen(false)} onSaved={(v) => { setHasToken(v); setTokenOpen(false); load(); }} />}
    </>
  );
}

function TokenDialog({ hasToken, onClose, onSaved }: { hasToken: boolean; onClose: () => void; onSaved: (has: boolean) => void }) {
  const toast = useApp((s) => s.toast);
  const [token, setToken] = useState("");
  const save = async (value: string | null) => {
    try {
      await devops.githubTokenSet(value);
      onSaved(value !== null);
      toast("success", value ? "Token saved in the system keychain" : "Token removed");
    } catch (e) {
      toast("error", errorMessage(e));
    }
  };
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title="GitHub token"
      icon={<KeyRound size={14} color={PALETTE.yellow} />}
      width={480}
      footer={
        <>
          {hasToken && <Button variant="ghost" onClick={() => save(null)}>Remove token</Button>}
          <span className="flex-1" />
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!token.trim()} onClick={() => save(token.trim())}>Save</Button>
        </>
      }
    >
      <Field label="Personal access token" hint="Fine-grained: Actions read (and write to re-run). Stored in the OS keychain, never in Qubit's files.">
        <Input type="password" value={token} onChange={(e) => setToken(e.target.value)} placeholder={hasToken ? "A token is saved; paste a new one to replace it" : "github_pat_…"} autoFocus className="font-mono" />
      </Field>
    </Modal>
  );
}

function Toolchain() {
  const [tools, setTools] = useState<ToolStatus[] | null>(null);
  const load = useCallback(() => {
    setTools(null);
    devops.tools().then(setTools).catch(() => setTools([]));
  }, []);
  useEffect(() => {
    load();
  }, [load]);
  return (
    <Section title="Command-line tools" actions={<Button size="sm" icon={<RefreshCw size={12} />} onClick={load}>Check again</Button>}>
      {!tools ? (
        <p className="text-[12px] text-muted">Checking PATH…</p>
      ) : (
        <div className="grid grid-cols-2 gap-2">
          {tools.map((t) => (
            <div key={t.id} className="flex items-center gap-2.5 rounded-[2px] border border-border bg-bg px-2.5 py-2">
              {t.installed ? <CheckCircle2 size={15} className="text-ok" /> : <CircleDashed size={15} className="text-faint" />}
              <div className="min-w-0 flex-1">
                <div className="text-[12.5px] font-medium">{t.name}</div>
                <div className="truncate font-mono text-[11px] text-muted" title={t.version ?? ""}>{t.version ?? "Not found on PATH"}</div>
              </div>
              <code className="text-[11px] text-faint">{t.id}</code>
            </div>
          ))}
        </div>
      )}
    </Section>
  );
}
