import "@fontsource-variable/inter";
import "@fontsource/jetbrains-mono/400.css";
import "@fontsource/jetbrains-mono/700.css";
import { invoke } from "@tauri-apps/api/core";
import { Component, StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./index.css";

class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div style={{ padding: 32, fontFamily: "system-ui" }}>
        <h2 style={{ fontSize: 16, fontWeight: 600 }}>Qubit hit an unexpected error</h2>
        <pre style={{ whiteSpace: "pre-wrap", fontSize: 12, color: "#b91c1c" }}>{String(this.state.error.stack ?? this.state.error)}</pre>
        <button onClick={() => location.reload()} style={{ marginTop: 12, padding: "6px 12px", border: "1px solid #ccc", borderRadius: 8 }}>
          Reload
        </button>
      </div>
    );
  }
}

// Send uncaught frontend errors to the app log so bug reports include them.
const report = (message: string) => invoke("frontend_log", { level: "error", message }).catch(() => {});
window.addEventListener("error", (e) => report(`${e.message} @ ${e.filename}:${e.lineno}`));
window.addEventListener("unhandledrejection", (e) => {
  const r = e.reason as { message?: string; stack?: string } | undefined;
  report(`unhandled rejection: ${r?.stack ?? r?.message ?? JSON.stringify(e.reason)}`);
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
