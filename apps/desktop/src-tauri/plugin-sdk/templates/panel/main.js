// {{NAME}}: a starter Qubit panel. The API is in window.qubit (qubit-sdk.js).
const $ = (id) => document.getElementById(id);

async function showCount() {
  $("count").textContent = (await qubit.storage.get("clicks")) ?? 0;
}

async function showActive() {
  const t = await qubit.terminal.active();
  $("active").textContent = t ? `Active terminal: ${t.title}` : "No terminal is open";
}

async function hello() {
  await qubit.terminal.run("echo Hello from {{NAME}}");
}

$("hello").addEventListener("click", () => hello().catch(fail));
$("notify").addEventListener("click", () => qubit.notify("Hello from {{NAME}}", "success").catch(fail));
$("inc").addEventListener("click", async () => {
  const n = ((await qubit.storage.get("clicks")) ?? 0) + 1;
  await qubit.storage.set("clicks", n);
  showCount();
});
$("reset").addEventListener("click", async () => {
  await qubit.storage.remove("clicks");
  showCount();
});

// "Say hello" in the command palette arrives here.
qubit.onCommand("say-hello", () => hello().catch(fail));

function fail(e) {
  qubit.notify(e.message, "error");
}

qubit.ready.then(() => {
  showCount();
  showActive();
});
