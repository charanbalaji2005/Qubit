/*
 * Qubit plugin SDK, API version 1.
 *
 * Served to every plugin panel as "qubit-sdk.js". Panels run in a sandboxed
 * iframe; each call below is a message to the Qubit window, which checks it
 * against the permissions the user granted and answers with a promise.
 */
(function () {
  "use strict";
  var pending = {};
  var seq = 0;
  var commandHandlers = {};
  var themeHandlers = [];

  function call(method, params) {
    return new Promise(function (resolve, reject) {
      var id = ++seq;
      pending[id] = { resolve: resolve, reject: reject };
      window.parent.postMessage({ qubit: 1, id: id, method: method, params: params || {} }, "*");
    });
  }

  function applyTheme(theme) {
    if (!theme) return;
    var root = document.documentElement;
    root.setAttribute("data-theme", theme.mode);
    var vars = theme.vars || {};
    Object.keys(vars).forEach(function (k) {
      root.style.setProperty(k, vars[k]);
    });
    themeHandlers.forEach(function (fn) {
      try { fn(theme); } catch (e) { console.error(e); }
    });
  }

  window.addEventListener("message", function (ev) {
    if (ev.source !== window.parent) return;
    var m = ev.data;
    if (!m || m.qubit !== 1) return;
    if (m.id && pending[m.id]) {
      var p = pending[m.id];
      delete pending[m.id];
      if (m.error) p.reject(new Error(m.error));
      else p.resolve(m.result);
      return;
    }
    if (m.event === "command") {
      var h = commandHandlers[m.command];
      if (h) {
        try { h(m.args); } catch (e) { console.error(e); }
      }
    } else if (m.event === "theme") {
      applyTheme(m.theme);
    }
  });

  var ready = call("init").then(function (info) {
    applyTheme(info.theme);
    return info;
  });

  window.qubit = Object.freeze({
    apiVersion: 1,
    /** Resolves with { plugin: {id, name, version, permissions}, theme, app: {version} }. */
    ready: ready,
    terminal: Object.freeze({
      /** Type raw text into the active terminal. Needs "terminal.send". */
      send: function (text) { return call("terminal.send", { text: String(text) }); },
      /** Type a command and press Enter. Needs "terminal.send". */
      run: function (command) { return call("terminal.send", { text: String(command) + "\r" }); },
      /** { title, kind } of the active terminal, or null. No permission needed. */
      active: function () { return call("terminal.active"); }
    }),
    ssh: Object.freeze({
      /** Run a command on the active SSH connection: { stdout, stderr, exitCode }. Needs "ssh.exec". */
      exec: function (command) { return call("ssh.exec", { command: String(command) }); }
    }),
    /** Show a notification; tone is "info", "success" or "error". Needs "notify". */
    notify: function (message, tone) { return call("notify", { message: String(message), tone: tone || "info" }); },
    storage: Object.freeze({
      /** Needs "storage". Values are any JSON; at most 1 MB per plugin. */
      get: function (key) { return call("storage.get", { key: String(key) }); },
      set: function (key, value) { return call("storage.set", { key: String(key), value: value === undefined ? null : value }); },
      remove: function (key) { return call("storage.set", { key: String(key), value: null }); }
    }),
    clipboard: Object.freeze({
      /** Needs "clipboard.write". */
      write: function (text) { return call("clipboard.write", { text: String(text) }); }
    }),
    /** Open an https:// link in the browser. Needs "open.url". */
    openUrl: function (url) { return call("open.url", { url: String(url) }); },
    devops: Object.freeze({
      /** Needs "devops.read". engine is "docker" (default) or "podman". */
      containers: function (engine) { return call("devops.containers", { engine: engine || "docker" }); },
      kubeContexts: function () { return call("devops.kubeContexts"); },
      pods: function (context, namespace) { return call("devops.pods", { context: context, namespace: namespace || null }); }
    }),
    xml: Object.freeze({
      /** No permission needed; up to 8 MB of text per call, 20 calls per 10 s.
       *  Problems in the document resolve as data: { error: {line, column, message} }. */
      check: function (text) { return call("xml.check", { text: String(text) }); },
      /** options: { indent: "  " | "\t" | null, collapseEmpty, keepComments, wrapWidth }.
       *  Resolves { output, error, micros }. */
      format: function (text, options) { return call("xml.format", { text: String(text), options: options || {} }); },
      minify: function (text, keepComments) { return call("xml.minify", { text: String(text), keepComments: !!keepComments }); },
      toJson: function (text) { return call("xml.toJson", { text: String(text) }); },
      /** XPath subset. Resolves { result: { total, matches: [{kind, name, path, line, column, value}] }, error }. */
      query: function (text, expr) { return call("xml.query", { text: String(text), expr: String(expr) }); }
    }),
    /** Handle a command from plugin.json that has no "send" text. */
    onCommand: function (id, handler) { commandHandlers[id] = handler; },
    /** Called when the Qubit theme changes (after the CSS variables are set). */
    onTheme: function (handler) { themeHandlers.push(handler); }
  });
})();
