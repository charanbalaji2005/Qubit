// Shows a readable message instead of a blank window if the UI fails to start.
(function () {
  var errors = [];
  function log(level, msg) {
    try {
      window.__TAURI_INTERNALS__.invoke("frontend_log", { level: level, message: msg });
    } catch (_) {}
  }
  window.__qubitLog = log;
  function show() {
    var root = document.getElementById("root");
    log(errors.length ? "error" : "info", "boot: root children=" + (root ? root.childElementCount : -1) + " errors=" + errors.join(" | "));
    if (!root || root.childElementCount > 0) return;
    var pre = document.createElement("pre");
    pre.style.cssText = "margin:32px;white-space:pre-wrap;font:12px monospace;color:#f0544f";
    pre.textContent = "Qubit's interface failed to start.\n\n" + (errors.join("\n") || "No error was reported.") + "\n\n" + navigator.userAgent;
    document.body.appendChild(pre);
  }
  window.addEventListener("error", function (e) {
    errors.push((e.message || "error") + " @ " + (e.filename || "") + ":" + (e.lineno || "") + (e.error && e.error.stack ? "\n" + e.error.stack : ""));
  }, true);
  window.addEventListener("unhandledrejection", function (e) {
    var r = e.reason;
    errors.push("unhandled rejection: " + (r && (r.stack || r.message) ? r.stack || r.message : JSON.stringify(r)));
  });
  setTimeout(show, 4000);
})();
