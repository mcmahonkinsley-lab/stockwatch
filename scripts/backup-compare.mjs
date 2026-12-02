// Checks a restored backup against the live database it came from.
// Usage: node backup-compare.mjs <live-before.txt> <live-after.txt> <restored.txt>
// Every table must be there with its rows (between the counts taken just before and just after the
// copy, since the café may be using Stockwatch at the same time), and every security rule, function,
// trigger and view must have come back. Prints only names and numbers, never data.
import fs from "node:fs";
import { pathToFileURL } from "node:url";

export function parseCounts(text) {
  const tables = {},
    other = {};
  for (const line of text.split(/\r?\n/)) {
    const m = line.trim().match(/^(table) (\S+) (\d+)$/) || line.trim().match(/^(\w+) (\d+)$/);
    if (!m) continue;
    if (m[1] === "table") tables[m[2]] = +m[3];
    else other[m[1]] = +m[2];
  }
  return { tables, other };
}

export function compare(beforeText, afterText, restoredText) {
  const before = parseCounts(beforeText),
    after = parseCounts(afterText),
    got = parseCounts(restoredText),
    problems = [];
  const names = Object.keys(after.tables);
  if (!names.length)
    problems.push("The live database showed no tables, so there was nothing to check.");
  for (const t of names) {
    const lo = Math.min(before.tables[t] ?? after.tables[t], after.tables[t]),
      hi = Math.max(before.tables[t] ?? after.tables[t], after.tables[t]);
    if (!(t in got.tables)) problems.push(`Table ${t} is missing from the restored copy.`);
    else if (got.tables[t] < lo || got.tables[t] > hi)
      problems.push(
        `Table ${t}: restored ${got.tables[t]} rows, live had ${lo === hi ? lo : lo + " to " + hi}.`,
      );
  }
  for (const k of ["policies", "functions", "triggers", "views"])
    if ((got.other[k] ?? 0) < (after.other[k] ?? 0))
      problems.push(`Only ${got.other[k] ?? 0} of ${after.other[k]} ${k} came back.`);
  return {
    ok: problems.length === 0,
    problems,
    summary: `${names.length} tables, ${after.other.policies ?? 0} security rules, ${after.other.functions ?? 0} functions`,
  };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [a, b, c] = process.argv.slice(2).map((f) => fs.readFileSync(f, "utf8"));
  const r = compare(a, b, c);
  if (r.ok) console.log("Restore check passed: " + r.summary + " all came back.");
  else {
    for (const p of r.problems) console.log("::error::" + p);
    process.exit(1);
  }
}
