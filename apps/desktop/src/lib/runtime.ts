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

/** Window width in CSS pixels, updated on resize (for layouts that adapt to snapped or small windows). */
export function useWindowWidth() {
  const [w, setW] = useState(() => (typeof window === "undefined" ? 1400 : window.innerWidth));
  useEffect(() => {
    let frame = 0;
    const on = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setW(window.innerWidth));
    };
    window.addEventListener("resize", on);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", on);
    };
  }, []);
  return w;
}

/** Below this width the side panel floats over the terminals instead of taking room from them. */
export const NARROW_WIDTH = 900;
/** Below this width the toolbar shows icons only. */
export const COMPACT_WIDTH = 1180;
