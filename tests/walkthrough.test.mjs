// Fixes from the café-manager walkthrough: receiving a known product fills in what Stockwatch knows
// (and never changes its category or records $0 cost), fixing a wrong entry, the Sales picker,
// the compact Stock filters and Today checklist, plus the fix-entries SQL on a real Postgres engine.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { root, loadApp, loadSample, show, tick, plain } from "./helpers.mjs";

async function app(role = "owner") {
  const a = await loadApp();
  const w = loadSample(a);
  w.eval(
    `BIZS = [{ id: "b1", name: "Downtown", role: "${role}" }]; biz = BIZS[0]; ROLE = "${role}";`,
  );
  w.load = async () => w.render();
  return { a, w };
}
const typeName = (a, w, name) => {
  const f = a.$("rf");
  f.elements.namedItem("name").value = name;
  f.elements.namedItem("name").dispatchEvent(new w.Event("input", { bubbles: true }));
  return f;
};

test("receiving a known product fills in its unit, usual cost and supplier", async () => {
  const { a, w } = await app();
  const milk = w.P.find((p) => p.name === "Whole milk");
  show(a, "receive");
  const f = typeName(a, w, "whole milk");
  assert.equal(f.elements.namedItem("unit").value, milk.unit);
  assert.ok(+f.elements.namedItem("cost").value > 0, "usual cost filled in");
  const sup = w.SU.find((s) => s.id === milk.supplier_id);
  if (sup) assert.equal(f.elements.namedItem("supplier").value, sup.name);
  assert.equal(a.$("rfnew").style.display, "none", "price, category and minimum hidden");
  assert.match(a.$("rfhint").textContent, /on hand · usually \$/);
  typeName(a, w, "Dragonfruit");
  assert.equal(a.$("rfnew").style.display, "contents");
  assert.match(a.$("rfhint").textContent, /New product/);
});

test("receiving a known product never changes its category, price or minimum", async () => {
  const { a, w } = await app();
  const milk = w.P.find((p) => p.name === "Whole milk");
  show(a, "receive");
  const f = typeName(a, w, "Whole milk");
  f.elements.namedItem("qty").value = "6";
  f.elements.namedItem("category").value = "Produce"; // hidden, but still in the form
  a.fake.reset();
  f.dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true }));
  await tick(20);
  const upd = a.fake.calls.find(
    (c) => c.table === "products" && c.ops.some((o) => o.op === "update"),
  );
  assert.ok(!upd || !("category" in plain(upd.ops.find((o) => o.op === "update").args[0])));
  assert.equal(milk.category, "Dairy");
});

test("staff don't see or send costs and prices when receiving", async () => {
  const { a, w } = await app("staff");
  show(a, "receive");
  const f = a.$("rf");
  assert.equal(f.elements.namedItem("cost"), null);
  assert.equal(f.elements.namedItem("sell"), null);
  typeName(a, w, "Whole milk");
  assert.doesNotMatch(a.$("rfhint").textContent, /\$/);
});

test("owners and managers can fix a wrong entry; staff can't", async () => {
  const { a, w } = await app();
  const m = w.M.find((x) => x.product_id && x.type === "wasted") || w.M.find((x) => x.product_id);
  m.created_at = new Date().toISOString();
  w.openProduct(m.product_id);
  const btn = a.$("view").querySelector(`[data-fix="${m.id}"]`);
  assert.ok(btn, "Fix button on the history row");
  let called = null;
  a.fake.setHandler((t, ops) => {
    if (t === "rpc:reverse_movement") {
      called = plain(ops[0].args[0]);
      return { error: null, data: "Entry removed and stock put back" };
    }
    return { error: null, data: [] };
  });
  w.confirm = () => true;
  btn.click();
  await tick(20);
  assert.deepEqual(called, { p_id: m.id });
  assert.match(a.$("toast").textContent, /put back/);

  w.eval('ROLE = "staff";');
  w.openProduct(m.product_id);
  assert.equal(a.$("view").querySelector("[data-fix]"), null);
});

test("fixing says plainly when the SQL hasn't been run, and nothing is sent if you cancel", async () => {
  const { a, w } = await app();
  const m = w.M.find((x) => x.product_id && x.type !== "adjusted");
  m.created_at = new Date().toISOString();
  a.fake.setHandler((t) =>
    t === "rpc:reverse_movement"
      ? { error: { message: "Could not find the function public.reverse_movement" } }
      : { error: null, data: [] },
  );
  w.confirm = () => false;
  await w.fixEntry(m.id);
  assert.ok(!a.fake.calls.some((c) => c.table === "rpc:reverse_movement"));
  w.confirm = () => true;
  await w.fixEntry(m.id);
  assert.match(a.$("toast").textContent, /fix-entries\.sql/);
});

test("Sales: menu items first, then products A to Z", async () => {
  const { a } = await app();
  const sel = show(a, "sales").querySelector("select[name=pid]");
  const groups = [...sel.querySelectorAll("optgroup")].map((g) => g.label);
  assert.deepEqual(groups, ["Menu items", "Products"]);
  const names = [...sel.querySelectorAll('optgroup[label="Products"] option')].map(
    (o) => o.textContent,
  );
  assert.deepEqual(
    names,
    [...names].sort((x, y) => x.localeCompare(y)),
  );
});

test("Stock filters sit on one line under search, and still filter", async () => {
  const { a, w } = await app();
  const v = show(a, "stock");
  assert.ok(v.querySelector(".stockbar #q"));
  assert.ok(v.querySelector(".stockfilters #cat"));
  assert.equal(v.querySelector("#cat option").textContent, "All categories");
  const sel = v.querySelector("#cat");
  sel.value = "Dairy";
  sel.dispatchEvent(new w.Event("change", { bubbles: true }));
  await tick();
  const rows = [...a.$("plist").querySelectorAll(".prow")].map((r) => r.textContent);
  assert.ok(rows.length && rows.every((t) => /Dairy/.test(t)));
  assert.doesNotMatch(v.textContent, /days left/, "says 'enough for about N days'");
});

test("a running business sees today's work first: the checklist is one line", async () => {
  const { a, w } = await app();
  w.eval("DEMO = false; TEAM = []; POS = [];");
  w.localStorage.clear();
  const t = show(a, "today").textContent;
  assert.match(t, /Getting started \d\/\d+ · Next:/);
  assert.ok(t.indexOf("Getting started") < t.indexOf("Needs your attention"));
  assert.ok(a.$("view").querySelectorAll("[data-h]").length >= 2, "All steps and Hide");
});

/* ---------- fix-entries.sql on a real Postgres engine ---------- */
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
const db = new PGlite();
await db.exec(read("tests/sql/base-schema.sql"));
for (const f of [
  "stock-counts",
  "pack-sizes",
  "morning-email",
  "staff-accounts",
  "money-lockdown",
  "fix-entries",
])
  await db.exec(read(`supabase/sql/${f}.sql`));
await db.exec(read("supabase/sql/fix-entries.sql")); // safe to run twice
const U = {
  owner: "00000000-0000-0000-0000-0000000000c1",
  manager: "00000000-0000-0000-0000-0000000000c2",
  staff: "00000000-0000-0000-0000-0000000000c3",
};
const BIZ = "10000000-0000-0000-0000-0000000000c1",
  MILK = "20000000-0000-0000-0000-0000000000c1",
  BEANS = "20000000-0000-0000-0000-0000000000c2",
  LATTE = "30000000-0000-0000-0000-0000000000c1";
await db.exec(`
  insert into auth.users values ('${U.owner}', 'o@c', now()), ('${U.manager}', 'm@c', now()), ('${U.staff}', 's@c', now());
  insert into businesses (id, owner_id, name) values ('${BIZ}', '${U.owner}', 'Cafe');
  insert into memberships (business_id, email, user_id, role) values ('${BIZ}', 'm@c', '${U.manager}', 'manager'), ('${BIZ}', 's@c', '${U.staff}', 'staff');
  insert into products (id, business_id, name, unit, category) values ('${MILK}', '${BIZ}', 'Milk', 'gal', 'Dairy'), ('${BEANS}', '${BIZ}', 'Beans', 'lb', 'Beverages');
  insert into batches (business_id, product_id, qty, cost) values ('${BIZ}', '${MILK}', 10, 4), ('${BIZ}', '${BEANS}', 10, 12);
`);
const as = (who, sql) =>
  db.transaction(async (tx) => {
    await tx.exec(
      `set local role authenticated; select set_config('request.jwt.claim.sub', '${U[who]}', true);`,
    );
    return (await tx.query(sql)).rows;
  });
const stock = async (p) =>
  Number(
    (await db.query(`select coalesce(sum(qty),0) s from batches where product_id = '${p}'`)).rows[0]
      .s,
  );

test("receiving with no cost uses the usual cost instead of $0", async () => {
  await as("staff", `select receive_stock('${MILK}', 2, 0, null, 'Dairy Co')`);
  const b = (
    await db.query(
      `select cost from batches where product_id = '${MILK}' and supplier = 'Dairy Co'`,
    )
  ).rows[0];
  assert.equal(Number(b.cost), 4);
  const m = (
    await db.query(
      `select value from movements where product_id = '${MILK}' and type = 'received' order by created_at desc limit 1`,
    )
  ).rows[0];
  assert.equal(Number(m.value), 8);
});

test("removing a waste entry puts the stock back at what it cost", async () => {
  const before = await stock(MILK);
  const [r] = await as("staff", `select take_stock('${MILK}', 3, 'wasted', 'Dropped') j`);
  assert.equal(await stock(MILK), before - 3);
  await assert.rejects(
    () => as("staff", `select reverse_movement('${r.j.movement_id}')`),
    /Entry not found/,
  );
  const [x] = await as("manager", `select reverse_movement('${r.j.movement_id}') t`);
  assert.match(x.t, /put back/);
  assert.equal(await stock(MILK), before);
  assert.equal(
    (await db.query(`select 1 from movements where id = '${r.j.movement_id}'`)).rows.length,
    0,
  );
});

test("removing a delivery works until some of it is used", async () => {
  const before = await stock(BEANS);
  const [d] = await as("owner", `select receive_stock('${BEANS}', 5, 11) id`);
  assert.equal(await stock(BEANS), before + 5);
  await as("owner", `select reverse_movement('${d.id}')`);
  assert.equal(await stock(BEANS), before);

  const [d2] = await as("owner", `select receive_stock('${BEANS}', 7, 11) id`);
  await db.exec(`update batches set qty = 6 where product_id = '${BEANS}' and qty = 7`);
  await assert.rejects(
    () => as("owner", `select reverse_movement('${d2.id}')`),
    /Use Correct count/,
  );
});

test("removing a menu sale puts its ingredients back; counts can't be removed", async () => {
  const milk0 = await stock(MILK),
    beans0 = await stock(BEANS);
  await as("owner", `select take_stock('${MILK}', 0.5, 'used', 'Menu: Latte')`);
  await as("owner", `select take_stock('${BEANS}', 0.2, 'used', 'Menu: Latte')`);
  await as(
    "owner",
    `insert into movements (business_id, product_name, type, qty, revenue, menu_item_id) values ('${BIZ}', 'Latte', 'sold', 1, 5, '${LATTE}')`,
  );
  const sale = (await db.query(`select id from movements where product_name = 'Latte'`)).rows[0];
  const [x] = await as("owner", `select reverse_movement('${sale.id}') t`);
  assert.match(x.t, /2 ingredients put back/);
  assert.equal(await stock(MILK), milk0);
  assert.equal(await stock(BEANS), beans0);

  await db.exec(
    `insert into movements (business_id, product_id, product_name, type, qty) values ('${BIZ}', '${MILK}', 'Milk', 'adjusted', 1)`,
  );
  const adj = (await db.query(`select id from movements where type = 'adjusted'`)).rows[0];
  await assert.rejects(
    () => as("owner", `select reverse_movement('${adj.id}')`),
    /count that product again/,
  );
});
