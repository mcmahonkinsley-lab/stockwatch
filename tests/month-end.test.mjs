// Month-end report: the SQL math on a real Postgres engine with numbers worked out by hand,
// plus the Month end tab and the monthly email text.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { root, loadApp, loadSample, show, tick, plain } from "./helpers.mjs";

const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
const db = new PGlite();
await db.exec(read("tests/sql/base-schema.sql"));
for (const f of [
  "stock-counts",
  "pack-sizes",
  "morning-email",
  "staff-accounts",
  "phone-alerts",
  "money-lockdown",
  "square",
  "month-end",
])
  await db.exec(read(`supabase/sql/${f}.sql`));
const OWNER = "00000000-0000-0000-0000-00000000000a",
  STAFF = "00000000-0000-0000-0000-00000000000c";
const BIZ = "10000000-0000-0000-0000-000000000001",
  MILK = "30000000-0000-0000-0000-000000000001";

// Whole milk in October 2026 (Chicago time), worked out by hand:
//   Sep 20 received 10 @ $4                          -> opening Oct 1 = $40
//   Oct  5 received 20 @ $5 ($100, a 25% price rise)  -> purchases = $100
//   Oct 10 sold 8 (cost $32, revenue $48)
//   Oct 15 wasted 2 ($8)
//   Oct 20 count found 1 missing ($5)
//   Nov  3 received 5 @ $5, Nov 4 used 4 ($20)       -> after October, so they don't count
//   Today: 20 left @ $5 = $100                       -> closing Oct 31 = $95
//   Food used = 40 + 100 - 95 = $45 = 32 sold + 8 waste + 5 shortfall; food cost = 45 / 48 = 93.8%
await db.exec(`
  insert into auth.users values ('${OWNER}', 'owner@cafe.test', now()), ('${STAFF}', 'sam@cafe.test', now());
  insert into businesses (id, owner_id, name) values ('${BIZ}', '${OWNER}', 'Downtown');
  insert into memberships (business_id, email, user_id, role) values ('${BIZ}', 'sam@cafe.test', '${STAFF}', 'staff');
  insert into alert_settings (business_id, timezone) values ('${BIZ}', 'America/Chicago');
  insert into products (id, business_id, name, unit) values ('${MILK}', '${BIZ}', 'Whole milk', 'gal');
  insert into batches (business_id, product_id, qty, cost) values ('${BIZ}', '${MILK}', 20, 5);
  insert into movements (business_id, product_id, product_name, type, qty, value, revenue, reason, created_at) values
    ('${BIZ}', '${MILK}', 'Whole milk', 'received', 10, 40, 0, 'Valley Dairy', '2026-09-20 12:00-05'),
    ('${BIZ}', '${MILK}', 'Whole milk', 'received', 20, 100, 0, 'Valley Dairy', '2026-10-05 12:00-05'),
    ('${BIZ}', '${MILK}', 'Whole milk', 'sold', 8, 32, 48, null, '2026-10-10 12:00-05'),
    ('${BIZ}', '${MILK}', 'Whole milk', 'wasted', 2, 8, 0, 'Expired', '2026-10-15 12:00-05'),
    ('${BIZ}', '${MILK}', 'Whole milk', 'adjusted', 1, 5, 0, 'Count down', '2026-10-20 12:00-05'),
    ('${BIZ}', '${MILK}', 'Whole milk', 'received', 5, 25, 0, 'Valley Dairy', '2026-11-03 12:00-06'),
    ('${BIZ}', '${MILK}', 'Whole milk', 'used', 4, 20, 0, 'Prep / other', '2026-11-04 12:00-06');
`);
async function as(uid, sql) {
  return db.transaction(async (tx) => {
    await tx.exec(
      `set local role authenticated; select set_config('request.jwt.claim.sub', '${uid}', true);`,
    );
    return (await tx.query(sql)).rows;
  });
}
const report = async () =>
  (await as(OWNER, `select sw_month_report('${BIZ}', '2026-10-01') r`))[0].r;

test("October's numbers match the hand calculation", async () => {
  const r = await report();
  assert.equal(r.month_label, "October 2026");
  assert.equal(r.partial, false);
  assert.equal(Number(r.opening_value), 40);
  assert.equal(Number(r.purchases), 100);
  assert.equal(Number(r.closing_value), 95);
  assert.equal(Number(r.food_used), 45);
  assert.equal(
    Number(r.sold_cost) + Number(r.waste) + Number(r.count_shortfall),
    45,
    "the breakdown adds up",
  );
  assert.equal(Number(r.revenue), 48);
  assert.equal(Number(r.food_cost_pct), 93.8);
});

test("per-product lines, suppliers, waste and price increases", async () => {
  const r = await report();
  const milk = r.products[0];
  assert.deepEqual(
    [
      milk.open_qty,
      milk.bought_qty,
      milk.used_qty,
      milk.waste_qty,
      milk.count_adjust_qty,
      milk.close_qty,
    ].map(Number),
    [10, 20, 8, 2, -1, 19],
  );
  assert.deepEqual(plain(r.by_supplier.map((x) => [x.supplier, Number(x.amount)])), [
    ["Valley Dairy", 100],
  ]);
  assert.equal(r.top_waste[0].name, "Whole milk");
  assert.equal(Number(r.price_increases[0].pct), 25);
});

test("September is the month before: its closing is October's opening", async () => {
  const sep = (await as(OWNER, `select sw_month_report('${BIZ}', '2026-09-01') r`))[0].r;
  assert.equal(Number(sep.closing_value), 40);
  assert.equal(Number(sep.purchases), 40);
});

test("only the owner can see month-end numbers", async () => {
  await assert.rejects(
    () => as(STAFF, `select sw_month_report('${BIZ}', '2026-10-01')`),
    /Only the owner/,
  );
  await assert.rejects(
    () => as(OWNER, `select sw_month_report_data('${BIZ}', '2026-10-01')`),
    /permission denied/,
  );
});

// ---------- the Month end tab ----------
async function app(reportData) {
  const a = await loadApp();
  const w = loadSample(a);
  w.eval(
    'BIZS = [{ id: "b1", name: "Downtown", role: "owner" }]; biz = BIZS[0]; ROLE = "owner"; TEAM = [];',
  );
  a.fake.setHandler((t) => (t === "rpc:sw_month_report" ? reportData : { error: null, data: [] }));
  return { a, w };
}
const sample = await report();

test("Month end tab shows the summary and the accountant line", async () => {
  const { a, w } = await app({ error: null, data: sample });
  w.itab = "month";
  w.MREP = null;
  show(a, "insights");
  await tick(20);
  const t = a.$("view").textContent;
  assert.match(t, /October 2026/);
  assert.match(t, /\$40\.00\s*Opening stock/);
  assert.match(t, /\$100\.00\s*Purchases/);
  assert.match(t, /\$95\.00\s*Closing stock/);
  assert.match(t, /\$45\.00\s*Food used/);
  assert.match(t, /93\.8% of sales/);
  assert.match(t, /Whole milk/);
  assert.ok(a.$("view").querySelector("[data-a=mcsv]"), "download for the accountant");
});

test("the accountant CSV has a summary and one row per product", async () => {
  const { w } = await app({ error: null, data: sample });
  const csv = w.monthCsv(sample);
  assert.match(csv, /^Stockwatch month-end report,Downtown,October 2026/);
  assert.match(csv, /Opening stock value,40\.00/);
  assert.match(csv, /Cost of food used \(COGS\),45\.00/);
  assert.match(csv, /"Whole milk",gal,10,40\.00,20,100\.00,8,2,-1,19,95\.00/);
});

test("before the SQL is run, the tab says what to do", async () => {
  const { a, w } = await app({
    error: { message: "Could not find the function public.sw_month_report" },
    data: null,
  });
  w.itab = "month";
  w.MREP = null;
  show(a, "insights");
  await tick(20);
  assert.match(a.$("view").textContent, /Run the month-end SQL/);
});

test("Morning email card: monthly summary switch and test button", async () => {
  const { a, w } = await app({ error: null, data: sample });
  w.ALERTS = {
    business_id: "b1",
    email_enabled: true,
    only_urgent: false,
    send_hour: 7,
    timezone: "America/Chicago",
    monthly_enabled: true,
  };
  show(a, "more");
  assert.ok(a.$("al-month").checked);
  a.fake.reset();
  a.fake.setHandler((t) =>
    t.startsWith("fn:") ? { error: null, data: { sent: 1 } } : { error: null, data: [] },
  );
  await w.alertTest(true);
  assert.deepEqual(
    plain(a.fake.calls.find((c) => c.table === "fn:morning-digest").ops[0].args[0].body),
    { test: true, monthly: true },
  );
  w.ALERTS = { business_id: "b1", email_enabled: true, send_hour: 7, timezone: "America/Chicago" };
  show(a, "more");
  assert.equal(a.$("al-month"), null, "hidden until the month-end SQL adds the setting");
});
