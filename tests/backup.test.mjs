// Nightly backup: the restore check (counting and comparing), the restore prep on a real Postgres
// engine, and the workflow's safety rules (encrypted before upload, nothing readable in public logs).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { root } from "./helpers.mjs";
import { compare, parseCounts } from "../scripts/backup-compare.mjs";

const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
const live =
  "table movements 120\ntable products 40\npolicies 30\nfunctions 12\ntriggers 3\nviews 1\n";

test("restore check passes when everything came back", () => {
  const r = compare(live, live, live);
  assert.equal(r.ok, true);
  assert.match(r.summary, /2 tables, 30 security rules, 12 functions/);
});

test("rows added while the copy ran are fine; missing rows are not", () => {
  const after = live.replace("movements 120", "movements 123");
  assert.equal(compare(live, after, live.replace("movements 120", "movements 121")).ok, true);
  const r = compare(live, after, live.replace("movements 120", "movements 90"));
  assert.equal(r.ok, false);
  assert.match(r.problems[0], /movements: restored 90 rows, live had 120 to 123/);
});

test("a missing table, security rules or functions fail the check", () => {
  const r = compare(
    live,
    live,
    "table movements 120\npolicies 29\nfunctions 12\ntriggers 3\nviews 1\n",
  );
  assert.equal(r.ok, false);
  assert.ok(r.problems.some((p) => /Table products is missing/.test(p)));
  assert.ok(r.problems.some((p) => /Only 29 of 30 policies/.test(p)));
  assert.equal(compare("", "", "").ok, false, "an empty live database is never 'passed'");
});

test("counting works on the real Stockwatch schema", async () => {
  const db = new PGlite();
  await db.exec(read("tests/sql/base-schema.sql"));
  for (const f of [
    "stock-counts",
    "pack-sizes",
    "morning-email",
    "staff-accounts",
    "money-lockdown",
    "purchase-orders",
    "feedback",
    "error-reports",
    "fix-entries",
  ])
    await db.exec(read(`supabase/sql/${f}.sql`));
  await db.exec(
    `insert into businesses (owner_id, name) values (gen_random_uuid(), 'A'), (gen_random_uuid(), 'B')`,
  );
  const res = await db.exec(read("scripts/backup-counts.sql"));
  const lines = res
    .flatMap((r) => r.rows)
    .map((row) => Object.values(row)[0])
    .filter((x) => typeof x === "string")
    .join("\n");
  const c = parseCounts(lines);
  assert.equal(c.tables.businesses, 2);
  assert.equal(c.tables.products, 0);
  for (const t of ["movements", "purchase_orders", "feedback", "app_errors", "memberships"])
    assert.ok(t in c.tables, t);
  assert.ok(c.other.policies > 10);
  assert.ok(c.other.functions > 5);
  assert.equal(c.other.views, 1, "error_summary");
});

test("restore prep sets up an empty database, and is safe to run twice", async () => {
  const db = new PGlite();
  await db.exec(read("scripts/backup-restore-prep.sql"));
  await db.exec(read("scripts/backup-restore-prep.sql"));
  await db.exec(
    "select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false)",
  );
  const r = await db.query("select auth.uid()::text u, auth.jwt() j");
  assert.equal(r.rows[0].u, "00000000-0000-0000-0000-000000000001");
  const roles = await db.query(
    "select rolname from pg_roles where rolname in ('anon','authenticated','service_role')",
  );
  assert.equal(roles.rows.length, 3);
});

test("the workflow encrypts before uploading and never prints data", () => {
  const y = read(".github/workflows/backup.yml");
  const enc = y.indexOf("openssl enc -aes-256-cbc"),
    up = y.indexOf("actions/upload-artifact");
  assert.ok(enc > 0 && up > enc, "encrypted before upload");
  assert.match(
    y,
    /path: stockwatch-backup-\$\{\{ env\.STAMP \}\}\.tgz\.enc/,
    "only the encrypted file is uploaded",
  );
  assert.match(y, /rm -rf out backup\.tgz/, "readable copies deleted before upload");
  assert.match(y, /openssl enc -d [\s\S]*tar -tzf -/, "proves the password opens it");
  assert.match(y, /retention-days: 60/);
  assert.match(y, /schedule:/);
  assert.match(
    y,
    /pg_restore [^\n]*2> out\/errors-restore\.txt/,
    "restore errors go into the encrypted file, not the log",
  );
  assert.match(y, /pg_dump [^\n]*2> out\/errors-dump\.txt/);
  assert.doesNotMatch(y, /\bcat out\//, "never prints backup files");
  assert.match(y, /node scripts\/backup-compare\.mjs/);
  assert.match(y, /SUPABASE_DB_URL/);
  assert.match(y, /BACKUP_PASSWORD/);
  assert.match(read(".gitattributes"), /\*\.sh text eol=lf/);
});
