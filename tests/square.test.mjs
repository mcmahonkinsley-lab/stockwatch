// Square: order parsing and matching (from supabase/functions/square/index.ts), the SQL that records
// sales (on a real Postgres engine), and the Square card in the app.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { transform } from "esbuild";
import { PGlite } from "@electric-sql/pglite";
import { root, loadApp, loadSample, show, tick, plain } from "./helpers.mjs";

// ---------- order parsing and matching, straight from the function ----------
const src = fs.readFileSync(path.join(root, "supabase/functions/square/index.ts"), "utf8");
const m = src.match(/\/\/ --- square logic start ---([\s\S]*?)\/\/ --- square logic end ---/);
const js = (await transform(m[1], { loader: "ts", format: "esm" })).code;
const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "sw-square-")), "square.mjs");
fs.writeFileSync(file, js);
const SQ = await import(pathToFileURL(file).href);

const order = (id, items, extra = {}) => ({
  id,
  state: "COMPLETED",
  closed_at: "2026-11-29T15:00:00Z",
  line_items: items,
  ...extra,
});

test("Square orders become sale lines: names, quantities, price before tax", () => {
  const lines = SQ.linesFromOrders([
    order("o1", [
      {
        uid: "a",
        name: "Latte",
        variation_name: "Large",
        quantity: "2",
        total_money: { amount: 1180 },
        total_tax_money: { amount: 80 },
      },
      {
        uid: "b",
        name: "Croissant",
        variation_name: "Regular",
        quantity: "1",
        total_money: { amount: 375 },
      },
      { uid: "c", name: "Coffee beans", quantity: "0.5", total_money: { amount: 900 } },
      { uid: "d", name: "Refunded thing", quantity: "0" },
    ]),
    order("o2", [{ uid: "x", name: "Latte", quantity: "1", total_money: { amount: 500 } }], {
      state: "OPEN",
    }),
  ]);
  assert.deepEqual(plain(lines), [
    {
      ref: "square:o1:a",
      name: "Latte (Large)",
      qty: 2,
      priceEach: 5.5,
      closedAt: "2026-11-29T15:00:00Z",
    },
    {
      ref: "square:o1:b",
      name: "Croissant",
      qty: 1,
      priceEach: 3.75,
      closedAt: "2026-11-29T15:00:00Z",
    },
    {
      ref: "square:o1:c",
      name: "Coffee beans",
      qty: 0.5,
      priceEach: 18,
      closedAt: "2026-11-29T15:00:00Z",
    },
  ]);
});

test("matching: saved match first, then exact menu item or product name", () => {
  const products = [
    { id: "p1", name: "Croissant" },
    { id: "p2", name: "Whole milk" },
  ];
  const menu = [{ id: "d1", name: "Latte (Large)" }];
  const map = [
    { square_name: "Drip coffee", product_id: null, menu_item_id: "d9", ignore: false },
    { square_name: "Gift card", product_id: null, menu_item_id: null, ignore: true },
  ];
  assert.deepEqual(plain(SQ.resolveName("Drip coffee", map, products, menu)), {
    product_id: null,
    menu_item_id: "d9",
    ignore: false,
    auto: false,
  });
  assert.equal(SQ.resolveName("gift  CARD", map, products, menu).ignore, true);
  assert.deepEqual(plain(SQ.resolveName("latte (large)", map, products, menu)), {
    product_id: null,
    menu_item_id: "d1",
    ignore: false,
    auto: true,
  });
  assert.equal(SQ.resolveName("CROISSANT", map, products, menu).product_id, "p1");
  assert.equal(
    SQ.resolveName("Bagel", map, products, menu),
    null,
    "unknown names wait for the owner",
  );
});

test("sign-in link: right site for test vs live, read-only scopes, state included", () => {
  const s = SQ.authorizeUrl("sq0idp-ABC", "sandbox", "st/1");
  assert.match(s, /^https:\/\/connect\.squareupsandbox\.com\/oauth2\/authorize\?/);
  assert.match(s, /scope=ORDERS_READ\+ITEMS_READ\+MERCHANT_PROFILE_READ/);
  assert.match(s, /state=st%2F1/);
  assert.match(SQ.authorizeUrl("x", "production", "s"), /^https:\/\/connect\.squareup\.com\//);
  assert.doesNotMatch(s, /WRITE/, "Stockwatch only asks to read");
});

// ---------- recording sales in the database ----------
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
])
  await db.exec(read(`supabase/sql/${f}.sql`));
const OWNER = "00000000-0000-0000-0000-00000000000a",
  STAFF = "00000000-0000-0000-0000-00000000000c";
const BIZ = "10000000-0000-0000-0000-000000000001";
await db.exec(`
  insert into auth.users values ('${OWNER}', 'owner@cafe.test', now()), ('${STAFF}', 'sam@cafe.test', now());
  insert into businesses (id, owner_id, name) values ('${BIZ}', '${OWNER}', 'Downtown');
  insert into memberships (business_id, email, user_id, role) values ('${BIZ}', 'sam@cafe.test', '${STAFF}', 'staff');
`);
async function as(role, uid, fn) {
  return db.transaction(async (tx) => {
    await tx.exec(
      `set local role ${role}; select set_config('request.jwt.claim.sub', '${uid || ""}', true);`,
    );
    return fn(async (sql) => (await tx.query(sql)).rows);
  });
}
const owner = (fn) => as("authenticated", OWNER, fn);
const service = (fn) => as("service_role", "", fn);
const load = async () => (await owner((q) => q(`select sw_load('${BIZ}') d`)))[0].d;

let CROISSANT, MILK, BEANS, LATTE;
await owner(async (q) => {
  [{ id: CROISSANT }] = await q(
    `insert into products (business_id, name, unit, sell_price) values ('${BIZ}', 'Croissant', 'each', 3.75) returning id`,
  );
  [{ id: MILK }] = await q(
    `insert into products (business_id, name, unit) values ('${BIZ}', 'Whole milk', 'gal') returning id`,
  );
  [{ id: BEANS }] = await q(
    `insert into products (business_id, name, unit) values ('${BIZ}', 'Espresso beans', 'lb') returning id`,
  );
  await q(`select receive_stock('${CROISSANT}', 10, 1.10)`);
  await q(`select receive_stock('${MILK}', 4, 4.00)`);
  await q(`select receive_stock('${BEANS}', 5, 12.00)`);
  [{ id: LATTE }] = await q(
    `insert into menu_items (business_id, name, price) values ('${BIZ}', 'Latte', 4.75) returning id`,
  );
  await q(
    `insert into menu_ingredients (business_id, menu_item_id, product_id, qty) values ('${BIZ}', '${LATTE}', '${MILK}', 0.1), ('${BIZ}', '${LATTE}', '${BEANS}', 0.05)`,
  );
});
const record = (ref, product, menu, qty, price) =>
  service(
    async (q) =>
      (
        await q(
          `select sw_record_external_sale('${BIZ}', '${ref}', ${product ? `'${product}'` : "null"}, ${menu ? `'${menu}'` : "null"}, ${qty}, ${price}, now()) r`,
        )
      )[0].r,
  );

test("a Square product sale takes stock and records cost and revenue once", async () => {
  assert.equal(await record("square:o1:a", CROISSANT, null, 3, 3.5), "recorded");
  assert.equal(
    await record("square:o1:a", CROISSANT, null, 3, 3.5),
    "duplicate",
    "the same line is never recorded twice",
  );
  const d = await load();
  assert.equal(Number(d.batches.find((b) => b.product_id === CROISSANT).qty), 7);
  const sale = d.movements.find((m) => m.external_ref === "square:o1:a");
  assert.equal(Number(sale.revenue), 10.5);
  assert.equal(Number(sale.value), 3.3);
  assert.equal(sale.reason, "Square");
});

test("a Square menu item sale uses its recipe's ingredients", async () => {
  assert.equal(await record("square:o2:a", null, LATTE, 10, 4.75), "recorded");
  const d = await load();
  assert.equal(Number(d.batches.find((b) => b.product_id === MILK).qty), 3, "10 lattes x 0.1 gal");
  assert.equal(Number(d.batches.find((b) => b.product_id === BEANS).qty), 4.5);
  const sale = d.movements.find((m) => m.external_ref === "square:o2:a");
  assert.equal(Number(sale.revenue), 47.5);
  assert.equal(Number(sale.value), 10, "4.00 milk + 6.00 beans");
});

test("selling more than is in stock still costs the extra at the last delivery price", async () => {
  assert.equal(await record("square:o3:a", CROISSANT, null, 9, 3.5), "recorded");
  const d = await load();
  assert.ok(!d.batches.some((b) => b.product_id === CROISSANT), "stock runs out, not negative");
  assert.equal(Number(d.movements.find((m) => m.external_ref === "square:o3:a").value), 9.9);
});

test("unmatched Square items wait, then get recorded when the owner matches them", async () => {
  await service((q) =>
    q(`insert into square_pending (external_ref, business_id, square_name, qty, price_each, closed_at) values
       ('square:o4:a', '${BIZ}', 'Iced latte', 2, 5, now()), ('square:o4:b', '${BIZ}', 'Iced latte', 1, 5, now()), ('square:o4:c', '${BIZ}', 'Gift card', 1, 25, now())`),
  );
  const status = (await owner((q) => q(`select sw_square_status('${BIZ}') s`)))[0].s;
  assert.equal(status.connected, false);
  assert.deepEqual(plain(status.pending.map((p) => [p.name, Number(p.lines)])), [
    ["Iced latte", 2],
    ["Gift card", 1],
  ]);
  const n = (
    await owner((q) =>
      q(`select sw_square_match('${BIZ}', 'Iced latte', null, '${LATTE}', false) n`),
    )
  )[0].n;
  assert.equal(n, 2);
  assert.equal(
    (await owner((q) => q(`select sw_square_match('${BIZ}', 'Gift card', null, null, true) n`)))[0]
      .n,
    0,
  );
  const after = (await owner((q) => q(`select sw_square_status('${BIZ}') s`)))[0].s;
  assert.equal(after.pending.length, 0);
  assert.equal(
    (await load()).movements.filter((m) => (m.external_ref || "").startsWith("square:o4:")).length,
    2,
    "gift card ignored",
  );
});

test("Square tokens and recording are off-limits to signed-in people", async () => {
  await service((q) =>
    q(
      `insert into square_connections (business_id, access_token) values ('${BIZ}', 'secret-token') on conflict (business_id) do update set access_token = 'secret-token'`,
    ),
  );
  assert.equal(
    (await owner((q) => q("select access_token from square_connections"))).length,
    0,
    "not even the owner can read tokens",
  );
  await assert.rejects(
    () =>
      owner((q) =>
        q(`select sw_record_external_sale('${BIZ}', 'x', '${MILK}', null, 1, 1, now())`),
      ),
    /permission denied/,
  );
  await assert.rejects(
    () => as("authenticated", STAFF, (q) => q(`select sw_square_status('${BIZ}')`)),
    /Only the owner/,
  );
  await assert.rejects(
    () =>
      as("authenticated", STAFF, (q) =>
        q(`select sw_square_match('${BIZ}', 'x', null, null, true)`),
      ),
    /Only the owner/,
  );
  const st = (await owner((q) => q(`select sw_square_status('${BIZ}') s`)))[0].s;
  assert.equal(st.connected, true);
  assert.ok(!JSON.stringify(st).includes("secret-token"));
});

// ---------- the Square card ----------
async function appAs(role, status) {
  const a = await loadApp();
  const w = loadSample(a);
  w.eval(
    'BIZS = [{ id: "b1", name: "Downtown", role: "' +
      role +
      '" }]; biz = BIZS[0]; ROLE = "' +
      role +
      '"; TEAM = []; SQ = null;',
  );
  a.fake.setHandler((t, ops) => {
    if (t === "rpc:sw_square_status") return status;
    if (t === "rpc:sw_square_match") return { error: null, data: 2 };
    if (t === "fn:square")
      return {
        error: null,
        data: {
          url: "https://connect.squareupsandbox.com/oauth2/authorize?x",
          recorded: 3,
          waiting: 1,
        },
      };
    return { error: null, data: [] };
  });
  return { a, w };
}
const sqText = (a) =>
  [...a.$("view").querySelectorAll(".card")].find((c) => c.textContent.startsWith("Square"))
    ?.textContent || "";

test("Square card: only owners see it", async () => {
  const { a } = await appAs("staff", { error: null, data: { connected: false } });
  show(a, "more");
  await tick(10);
  assert.equal(sqText(a), "");
});

test("Square card: before the SQL, not connected, and connected with items to match", async () => {
  let { a } = await appAs("owner", {
    error: { message: "Could not find the function public.sw_square_status" },
    data: null,
  });
  show(a, "more");
  await tick(10);
  assert.match(sqText(a), /Run the Square SQL/);
  ({ a } = await appAs("owner", { error: null, data: { connected: false } }));
  show(a, "more");
  await tick(10);
  assert.match(sqText(a), /Connect Square/);
  ({ a } = await appAs("owner", {
    error: null,
    data: {
      connected: true,
      merchant_name: "Maple Cafe",
      environment: "sandbox",
      last_sync_at: new Date().toISOString(),
      recorded_30d: 12,
      pending: [{ name: "Iced latte", lines: 2, qty: 3 }],
    },
  }));
  show(a, "more");
  await tick(10);
  const t = sqText(a);
  assert.match(t, /Connected to Maple Cafe/);
  assert.match(t, /Test mode/);
  assert.match(t, /12 sales recorded/);
  assert.match(t, /1 Square item to match/);
  assert.match(t, /Iced latte/);
});

test("matching a Square item sends the right request", async () => {
  const { a, w } = await appAs("owner", {
    error: null,
    data: { connected: true, pending: [{ name: "Iced latte", lines: 2, qty: 3 }] },
  });
  w.load = async () => {};
  show(a, "more");
  await tick(10);
  const sel = a.$("view").querySelector("[data-q=pick]");
  sel.value = "m:" + w.MENU[0].id;
  await w.squareMatch(0);
  const call = a.fake.calls.find((c) => c.table === "rpc:sw_square_match");
  assert.deepEqual(plain(call.ops[0].args[0]), {
    b: "b1",
    p_name: "Iced latte",
    p_product: null,
    p_menu: w.MENU[0].id,
    p_ignore: false,
  });
  assert.match(a.$("toast").textContent, /Recorded 2 waiting sales/);
});

test("Sync now reports what came in", async () => {
  const { a, w } = await appAs("owner", { error: null, data: { connected: true, pending: [] } });
  w.load = async () => {};
  show(a, "more");
  await tick(10);
  await w.squareSync();
  assert.deepEqual(plain(a.fake.calls.find((c) => c.table === "fn:square").ops[0].args[0].body), {
    action: "sync",
    business_id: "b1",
  });
  assert.match(a.$("toast").textContent, /Recorded 3 Square sales\. 1 waiting to be matched/);
});

test("sizes match automatically: 'Latte (Large)' is the Latte menu item", () => {
  const menu = [{ id: "d1", name: "Latte" }];
  assert.deepEqual(plain(SQ.resolveName("Latte (Large)", [], [], menu)), {
    product_id: null,
    menu_item_id: "d1",
    ignore: false,
    auto: true,
  });
  assert.equal(
    SQ.resolveName("Latte (Large)", [], [], [{ id: "d2", name: "Latte (Large)" }]).menu_item_id,
    "d2",
    "an exact sized item wins",
  );
  assert.equal(SQ.resolveName("Mocha (Large)", [], [], menu), null);
});

test("suggestions ignore sizes and pick the closest name", async () => {
  const { w } = await appAs("owner", { error: null, data: { connected: true, pending: [] } });
  const latte = w.MENU.find((d) => d.name === "Latte");
  const croissant = w.P.find((p) => p.name === "Croissant");
  assert.equal(w.sqSuggest("Large Latte"), "m:" + latte.id);
  assert.equal(w.sqSuggest("Latte 16oz"), "m:" + latte.id);
  assert.equal(w.sqSuggest("Croissant - Butter"), "p:" + croissant.id);
  assert.equal(w.sqSuggest("Gift card"), "");
  assert.equal(w.sqSuggest(""), "");
});

test("the card pre-selects suggestions, and Save all matches them in one tap", async () => {
  const pending = [
    { name: "Large Latte", lines: 3, qty: 3 },
    { name: "Croissant - Butter", lines: 1, qty: 2 },
    { name: "Gift card", lines: 1, qty: 1 },
  ];
  const { a, w } = await appAs("owner", { error: null, data: { connected: true, pending } });
  w.load = async () => {};
  show(a, "more");
  await tick(10);
  const sels = [...a.$("view").querySelectorAll("[data-q=pick]")];
  assert.ok(sels[0].value.startsWith("m:") && sels[1].value.startsWith("p:"));
  assert.equal(sels[2].value, "", "no guess for a gift card");
  assert.match(sqText(a), /Save all 2 suggestions/);
  a.fake.reset();
  a.fake.setHandler((t) =>
    t === "rpc:sw_square_match"
      ? { error: null, data: 1 }
      : t === "rpc:sw_square_status"
        ? { error: null, data: { connected: true, pending: [] } }
        : { error: null, data: [] },
  );
  await w.squareMatchAll();
  assert.equal(a.fake.calls.filter((c) => c.table === "rpc:sw_square_match").length, 2);
  assert.match(a.$("toast").textContent, /Matched 2 items and recorded 2 waiting sales/);
});

test("'Add as a new product' creates it, then matches the Square item to it", async () => {
  const { a, w } = await appAs("owner", {
    error: null,
    data: { connected: true, pending: [{ name: "Matcha Cookie (Large)", lines: 1, qty: 4 }] },
  });
  w.load = async () => {};
  show(a, "more");
  await tick(10);
  a.fake.reset();
  a.fake.setHandler((t, ops) =>
    t === "products" && ops.some((o) => o.op === "insert")
      ? { error: null, data: { id: "np9" } }
      : t === "rpc:sw_square_match"
        ? { error: null, data: 1 }
        : { error: null, data: [] },
  );
  a.$("view").querySelector("[data-q=pick]").value = "new";
  await w.squareMatch(0);
  const ins = plain(
    a.fake.calls.find((c) => c.table === "products").ops.find((o) => o.op === "insert").args[0],
  );
  assert.deepEqual(ins, {
    business_id: "b1",
    name: "Matcha Cookie",
    unit: "each",
    category: "Other",
    min_qty: 0,
  });
  assert.equal(
    plain(a.fake.calls.find((c) => c.table === "rpc:sw_square_match").ops[0].args[0]).p_product,
    "np9",
  );
});
