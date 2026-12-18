// {{NAME}}: reads Docker and Kubernetes state with qubit.devops.
const $ = (id) => document.getElementById(id);

function cell(text, cls) {
  const td = document.createElement("td");
  td.textContent = text;
  if (cls) td.className = cls;
  return td;
}

function empty(tbody, cols, text) {
  const tr = document.createElement("tr");
  const td = cell(text, "muted");
  td.colSpan = cols;
  tr.append(td);
  tbody.replaceChildren(tr);
}

async function loadContainers() {
  const tbody = $("containers");
  try {
    const list = await qubit.devops.containers("docker");
    if (!list.length) return empty(tbody, 4, "No containers");
    tbody.replaceChildren(
      ...list.map((c) => {
        const tr = document.createElement("tr");
        const btn = document.createElement("button");
        btn.textContent = "Shell";
        btn.disabled = c.state !== "running";
        btn.addEventListener("click", () => qubit.terminal.run(`docker exec -it ${c.name} sh`));
        const action = document.createElement("td");
        action.append(btn);
        tr.append(cell(c.name, "mono"), cell(c.image, "mono"), cell(c.status, c.state === "running" ? "ok" : "muted"), action);
        return tr;
      }),
    );
  } catch (e) {
    empty(tbody, 4, e.message);
  }
}

async function loadContexts() {
  try {
    const cfg = await qubit.devops.kubeContexts();
    const sel = $("context");
    sel.replaceChildren(
      ...cfg.contexts.map((c) => {
        const o = document.createElement("option");
        o.value = c.name;
        o.textContent = c.name;
        o.selected = c.name === cfg.current;
        return o;
      }),
    );
    if (!cfg.contexts.length) empty($("pods"), 4, "No kubeconfig contexts");
  } catch (e) {
    empty($("pods"), 4, e.message);
  }
}

async function loadPods() {
  const tbody = $("pods");
  const context = $("context").value;
  if (!context) return;
  empty(tbody, 4, "Loading…");
  try {
    const pods = await qubit.devops.pods(context, $("namespace").value.trim() || null);
    if (!pods.length) return empty(tbody, 4, "No pods");
    tbody.replaceChildren(
      ...pods.map((p) => {
        const tr = document.createElement("tr");
        const tone = p.tone === "ok" ? "ok" : p.tone === "bad" ? "bad" : p.tone === "warn" ? "warn" : "muted";
        tr.append(cell(p.namespace || ""), cell(p.name, "mono"), cell(p.status, tone), cell(p.age));
        return tr;
      }),
    );
  } catch (e) {
    empty(tbody, 4, e.message);
  }
}

async function refresh() {
  $("status").textContent = "Refreshing…";
  await Promise.all([loadContainers(), loadContexts()]);
  await loadPods();
  $("status").textContent = `Updated ${new Date().toLocaleTimeString()}`;
}

$("refresh").addEventListener("click", refresh);
$("load-pods").addEventListener("click", loadPods);
qubit.onCommand("refresh", refresh);
qubit.ready.then(refresh);
