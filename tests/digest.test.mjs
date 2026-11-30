// The morning email's logic, taken straight from supabase/functions/morning-digest/index.ts
// (the part between the "digest logic" markers), so the tests always match the deployed code.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { transform } from "esbuild";
import { root } from "./helpers.mjs";

const src = fs.readFileSync(path.join(root, "supabase/functions/morning-digest/index.ts"), "utf8");
const m = src.match(/\/\/ --- digest logic start ---([\s\S]*?)\/\/ --- digest logic end ---/);
if (!m) throw new Error("digest logic markers not found in morning-digest/index.ts");
const code =
  'const DEFAULT_TZ = "America/Chicago"; const APP_URL = "https://example.test/";\n' + m[1];
const js = (await transform(code, { loader: "ts", format: "esm" })).code;
const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "sw-digest-")), "digest.mjs");
fs.writeFileSync(file, js);
const { buildDigest, renderEmail, localParts, pushText, renderMonthly, prevMonthStart } =
  await import(pathToFileURL(file).href);

const now = Date.UTC(2026, 10, 29, 13, 0, 0); // 7:00 am in Chicago
const today = "2026-11-29";
const ago = (d, h = 0) => new Date(now - d * 864e5 - h * 36e5).toISOString();
const products = [
  { id: "p1", name: "Whole milk", unit: "gal", min_qty: 4, supplier_id: "s1" },
  { id: "p2", name: "Romaine", unit: "case", min_qty: 0, supplier_id: "s1" },
  { id: "p3", name: "Croissant", unit: "each", min_qty: 0, supplier_id: null },
  { id: "p4", name: "Flour", unit: "lb", min_qty: 0, supplier_id: null },
];
const suppliers = [{ id: "s1", name: "FreshCo", lead_days: 2 }];
const batches = [
  { product_id: "p1", qty: 3, cost: 4.25, exp: "2026-11-30" },
  { product_id: "p2", qty: 2, cost: 18, exp: "2026-11-27" },
  { product_id: "p3", qty: 40, cost: 1.1, exp: "2026-12-05" },
  { product_id: "p4", qty: 50, cost: 0.5, exp: null },
];
const moves = [];
for (let i = 0; i < 14; i++)
  moves.push({
    product_id: "p2",
    type: "used",
    qty: 1,
    value: 18,
    reason: null,
    created_at: ago(i),
  });
for (let i = 0; i < 7; i++)
  moves.push({
    product_id: "p3",
    type: "sold",
    qty: 1,
    value: 1.1,
    reason: null,
    created_at: ago(i),
  });
moves.push({
  product_id: "p4",
  type: "received",
  qty: 50,
  value: 20,
  reason: "MillCo",
  created_at: ago(10),
});
moves.push({
  product_id: "p4",
  type: "received",
  qty: 50,
  value: 25,
  reason: "MillCo",
  created_at: ago(0, 3),
});
const dg = buildDigest({ products, batches, moves, suppliers, today, now });

test("expired and expiring-tomorrow stock is listed, soonest first", () => {
  assert.deepEqual(
    dg.expiring.map((x) => [x.name, x.days]),
    [
      ["Romaine", -2],
      ["Whole milk", 1],
    ],
  );
});

test("order-today list: running out before delivery, or under the minimum", () => {
  assert.deepEqual(dg.reorder.map((x) => x.name).sort(), ["Romaine", "Whole milk"]);
});

test("a 25% price increase on a delivery in the last day is reported once", () => {
  assert.equal(dg.prices.length, 1);
  assert.equal(dg.prices[0].pct, 25);
  const older = moves.map((x) => (x.value === 25 ? { ...x, created_at: ago(2) } : x));
  assert.equal(
    buildDigest({ products, batches, moves: older, suppliers, today, now }).prices.length,
    0,
  );
});

test("email subject and body", () => {
  const mail = renderEmail("Maple <Cafe>", dg, today, false);
  assert.match(mail.subject, /1 expired, 1 expiring soon, 2 to order today/);
  assert.ok(mail.html.includes("Maple &lt;Cafe&gt;"), "business name is escaped");
  assert.ok(mail.html.includes("Expired 2 days ago"));
  assert.ok(mail.text.includes("ORDER TODAY"));
});

test("all-clear test email", () => {
  const clear = buildDigest({
    products: [products[2]],
    batches: [batches[2]],
    moves: [],
    suppliers,
    today,
    now,
  });
  assert.equal(clear.urgentCount, 0);
  assert.equal(renderEmail("X", clear, today, true).subject, "[Test] Stockwatch: all clear today");
});

test("time zones decide the local send hour", () => {
  assert.deepEqual(localParts("America/Chicago", new Date(now)), {
    date: "2026-11-29",
    hour: 7,
    tz: "America/Chicago",
  });
  assert.equal(localParts("Asia/Tokyo", new Date(now)).hour, 22);
  assert.equal(localParts("Not/AZone", new Date(now)).tz, "America/Chicago");
});

test("phone alert text follows each phone's choices", () => {
  const all = pushText("Downtown", dg, { expiry: true, reorder: true, price: true });
  assert.equal(all.title, "Stockwatch · Downtown");
  assert.match(all.body, /^1 expired, 1 expiring: Romaine, Whole milk\. Order today: /);
  assert.match(all.body, /Price up: Flour \+25%\.$/);
  const onlyOrders = pushText("Downtown", dg, { expiry: false, reorder: true, price: false });
  assert.doesNotMatch(onlyOrders.body, /expir/);
  assert.equal(
    pushText("Downtown", dg, { expiry: false, reorder: false, price: false }),
    null,
    "nothing chosen, nothing sent",
  );
  const quiet = buildDigest({
    products: [products[2]],
    batches: [batches[2]],
    moves: [],
    suppliers,
    today,
    now,
  });
  assert.equal(
    pushText("Downtown", quiet, { expiry: true, reorder: true }),
    null,
    "no alert on a quiet day",
  );
  const many = {
    expiring: [],
    reorder: "ABCDEFG".split("").map((c) => ({ name: "Item " + c })),
    prices: [],
  };
  assert.match(pushText("X", many, { reorder: true }).body, /Item A, Item B, Item C \+4 more/);
});

test("monthly summary: last month's dates", () => {
  assert.equal(prevMonthStart("2026-12-01"), "2026-11-01");
  assert.equal(prevMonthStart("2027-01-01"), "2026-12-01");
});

test("monthly summary email: numbers, savings, and things to look at", () => {
  const r = {
    month_label: "October 2026",
    opening_value: 40,
    purchases: 100,
    closing_value: 95,
    food_used: 45,
    revenue: 48,
    food_cost_pct: 93.8,
    waste: 8,
    waste_prev: 20,
    count_shortfall: 5,
    price_increases: [{ name: "Whole milk", from: 4, to: 5, pct: 25 }],
    top_waste: [{ name: "Whole milk", value: 8 }],
  };
  const m = renderMonthly("Maple <Cafe>", r, false);
  assert.equal(m.subject, "Stockwatch: your October 2026 at Maple <Cafe> · food cost 93.8%");
  assert.ok(m.html.includes("Maple &lt;Cafe&gt;"), "business name is escaped in the email body");
  assert.match(
    m.text,
    /Opening stock \$40\.00 \+ purchases \$100\.00 - closing stock \$95\.00 = food used \$45\.00/,
  );
  assert.match(m.text, /Waste down \$12\.00 from the month before/);
  assert.match(m.text, /Caught a 25% price increase on Whole milk/);
  assert.match(m.text, /\$5\.00 of stock went missing in counts/);
  const up = renderMonthly(
    "X",
    {
      ...r,
      waste: 30,
      waste_prev: 20,
      price_increases: [],
      count_shortfall: 0,
      food_cost_pct: null,
    },
    true,
  );
  assert.equal(up.subject, "[Test] Stockwatch: your October 2026 at X");
  assert.match(up.text, /Waste up \$10\.00/);
  assert.doesNotMatch(up.text, /HELPED WITH/);
});
