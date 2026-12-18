#!/usr/bin/env node
// Fails the build if any installer exceeds the size budget, and writes a
// size report (to stdout and the GitHub job summary when available).
//
//   node scripts/check-installer-size.mjs <bundle-dir> [--max-mb 700]
import { appendFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const args = process.argv.slice(2);
const dir = args.find((a) => !a.startsWith("--"));
const maxIdx = args.indexOf("--max-mb");
const maxMb = maxIdx >= 0 ? Number(args[maxIdx + 1]) : 700;
if (!dir) {
  console.error("usage: check-installer-size.mjs <bundle-dir> [--max-mb N]");
  process.exit(2);
}

const EXT = /\.(exe|msi|deb|rpm|AppImage|dmg|app\.tar\.gz)$/;
function walk(d) {
  let out = [];
  let entries = [];
  try {
    entries = readdirSync(d);
  } catch {
    return out;
  }
  for (const name of entries) {
    const p = join(d, name);
    const st = statSync(p);
    if (st.isDirectory() && !name.endsWith(".app")) out = out.concat(walk(p));
    else if (st.isFile() && EXT.test(name)) out.push({ path: p, bytes: st.size });
  }
  return out;
}

const files = walk(dir);
if (files.length === 0) {
  console.error(`no installers found under ${dir}`);
  process.exit(1);
}
const mb = (b) => (b / 1024 / 1024).toFixed(1);
let failed = false;
const rows = files.map((f) => {
  const over = f.bytes > maxMb * 1024 * 1024;
  failed ||= over;
  return `| ${f.path.split(/[\\/]/).pop()} | ${mb(f.bytes)} MB | ${over ? "❌ over budget" : "✅"} |`;
});
const report = [`### Installer sizes (budget ${maxMb} MB)`, "", "| File | Size | Status |", "|---|---|---|", ...rows, ""].join("\n");
console.log(report);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, report + "\n");
if (failed) {
  console.error(`\nAn installer exceeds ${maxMb} MB. Move optional payloads to the in-app download manager.`);
  process.exit(1);
}
