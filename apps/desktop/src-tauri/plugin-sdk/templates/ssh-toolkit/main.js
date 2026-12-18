// {{NAME}}: runs commands with qubit.ssh.exec and shows their output.
const CHECKS = [
  { title: "System", command: "uname -srm; cat /etc/os-release 2>/dev/null | grep PRETTY_NAME | cut -d= -f2 | tr -d '\"'" },
  { title: "Uptime and load", command: "uptime" },
  { title: "Disk", command: "df -h -x tmpfs -x devtmpfs -x squashfs 2>/dev/null || df -h" },
  { title: "Memory", command: "free -h" },
  { title: "Failed services", command: "systemctl --failed --no-legend --plain 2>/dev/null || echo 'systemd not available'" },
  { title: "Last logins", command: "last -n 5 2>/dev/null | head -n 5" },
];

const $ = (id) => document.getElementById(id);
let report = "";

async function run() {
  $("run").disabled = true;
  $("results").replaceChildren();
  report = "";
  let failed = 0;
  for (const check of CHECKS) {
    $("status").textContent = `Running: ${check.title}`;
    const card = document.createElement("div");
    card.className = "card";
    const h = document.createElement("h2");
    h.textContent = check.title;
    const pre = document.createElement("pre");
    card.append(h, pre);
    $("results").append(card);
    try {
      const out = await qubit.ssh.exec(check.command);
      const text = (out.stdout || out.stderr || "(no output)").trimEnd();
      pre.textContent = text;
      if (out.exitCode !== 0) pre.classList.add("warn");
      report += `## ${check.title}\n${text}\n\n`;
    } catch (e) {
      failed++;
      pre.textContent = e.message;
      pre.classList.add("bad");
      if (/no active SSH/i.test(e.message)) break;
    }
  }
  $("status").textContent = failed ? "Finished with errors" : `Finished at ${new Date().toLocaleTimeString()}`;
  $("run").disabled = false;
}

$("run").addEventListener("click", run);
$("copy").addEventListener("click", async () => {
  if (!report) return qubit.notify("Run the checks first", "info");
  await qubit.clipboard.write(report);
  qubit.notify("Report copied", "success");
});
qubit.onCommand("run-checks", run);
