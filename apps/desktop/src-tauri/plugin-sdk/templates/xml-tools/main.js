// {{NAME}}: uses qubit.xml (no permission needed) and clipboard.write.
const $ = (id) => document.getElementById(id);
let result = "";

function showError(e) {
  $("status").className = "bad";
  $("status").textContent = e.line ? `${e.line}:${e.column} ${e.message}` : e.message;
}

async function check() {
  const r = await qubit.xml.check($("src").value);
  if (!r.ok) return showError(r.diagnostics[0]);
  const s = r.stats;
  $("status").className = "ok";
  $("status").textContent = `Well-formed: <${s.root}>, ${s.elements} elements, parsed in ${s.parseMicros} µs`;
}

async function show(promise) {
  const r = await promise;
  if (r.error) return showError(r.error);
  result = r.output;
  $("out").textContent = result;
}

async function format() {
  await show(qubit.xml.format($("src").value, { indent: "  " }));
}

let timer;
$("src").addEventListener("input", () => {
  clearTimeout(timer);
  timer = setTimeout(() => check().catch(fail), 250);
});
$("format").addEventListener("click", () => format().catch(fail));
$("minify").addEventListener("click", () => show(qubit.xml.minify($("src").value)).catch(fail));
$("json").addEventListener("click", () => show(qubit.xml.toJson($("src").value)).catch(fail));
$("copy").addEventListener("click", () => qubit.clipboard.write(result).then(() => qubit.notify("Copied", "success")).catch(fail));
$("run").addEventListener("click", async () => {
  try {
    const r = await qubit.xml.query($("src").value, $("expr").value);
    if (r.error) return showError(r.error);
    result = r.result.matches.map((m) => `${m.path}  ${m.value}`).join("\n");
    $("out").textContent = `${r.result.total} match(es)\n${result}`;
  } catch (e) {
    fail(e);
  }
});

qubit.onCommand("format", () => format().catch(fail));

function fail(e) {
  qubit.notify(e.message, "error");
}

qubit.ready.then(() => check().catch(fail));
