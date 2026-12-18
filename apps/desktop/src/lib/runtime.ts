// Shared, cached runtime detection so several widgets don't each spawn `docker version`.
import { useEffect, useState } from "react";
import { api, type RuntimeReport } from "./api";

let runtimeCache: { at: number; p: Promise<RuntimeReport> } | null = null;

export function detectRuntimesCached(force = false): Promise<RuntimeReport> {
  if (force || !runtimeCache || Date.now() - runtimeCache.at > 30000) {
    const p = api.detectRuntimes();
    runtimeCache = { at: Date.now(), p };
    // Don't keep serving a failed detection for 30 seconds.
    p.catch(() => {
      if (runtimeCache?.p === p) runtimeCache = null;
    });
  }
  return runtimeCache.p;
}

export function useRuntime() {
  const [r, setR] = useState<RuntimeReport | null>(null);
  useEffect(() => {
    detectRuntimesCached().then(setR).catch(() => {});
  }, []);
  return r;
}
