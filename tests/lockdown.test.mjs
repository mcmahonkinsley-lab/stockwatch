// Money lockdown, app side: data comes from sw_load, staff send no money, and staff screens show none.
// (The database side is checked on a real Postgres engine in database.test.mjs.)
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadApp, loadSample, show, tick, plain } from "./helpers.mjs";

async function as(role) {
  const a = await loadApp();
  const w = loadSample(a);
  w.eval(
    'BIZS = [{ id: "b1", name: "Downtown", role: "' +
      role +
      '" }]; biz = BIZS[0]; ROLE = "' +
      role +
      '"; TEAM = [];',
  );
  if (role === "staff") {
    // What sw_load gives staff: no cost, sell_price, value or revenue.
    w.B.forEach((b) => delete b.cost);
    w.P.forEach((p) => delete p.sell_price);
    w.M.forEach((m) => {
      delete m.value;
      delete m.revenue;
    });
    w.MENU.forEach((d) => {
      delete d.price;
      delete d.sell_price;
    });
  }
  return { a, w };
}
const insertOf = (a, table) =>
  plain(
    a.fake.calls
      .find((c) => c.table === table && c.ops.some((o) => o.op === "insert"))
      .ops.find((o) => o.op === "insert").args[0],
  );

test("data is loaded through sw_load when the lockdown SQL has been run", async () => {
  const { a, w } = await as("owner");
  a.fake.reset();
  a.fake.setHandler((t) =>
    t === "rpc:sw_load"
      ? {
          error: null,
          data: {
            role: "owner",
            products: [{ id: "x", name: "Milk" }],
            batches: [],
            movements: [],
            menu_items: [],
          },
        }
      : { error: null, data: [] },
  );
  const d = await w.stockData("b1", null);
  assert.equal(d.products[0].name, "Milk");
  assert.ok(
    !a.fake.calls.some((c) => ["products", "batches", "movements", "menu_items"].includes(c.table)),
    "no direct table reads",
  );
});

test("before the lockdown SQL, the tables are read directly as before", async () => {
  const { a, w } = await as("owner");
  a.fake.reset();
  const d = await w.stockData("b1", new Date().toISOString());
  assert.ok(Array.isArray(d.products));
  assert.ok(a.fake.calls.some((c) => c.table === "products"));
});

test("staff records send no cost or price; a typed sale price is kept", async () => {
  const { a, w } = await as("staff");
  const milk = w.P.find((p) => p.name === "Whole milk");
  await w.mv(milk, "wasted", 1, 4.25, "Spoiled");
  let row = insertOf(a, "movements");
  assert.equal(row.value, null);
  assert.equal(row.revenue, null, "left for the database (0 for waste)");
  a.fake.reset();
  await w.mv(milk, "sold", 2, 8, null, { revenue: 0 });
  assert.equal(
    insertOf(a, "movements").revenue,
    null,
    "no price typed: the database uses the sell price",
  );
  a.fake.reset();
  await w.mv(milk, "sold", 2, 8, null, { revenue: 9 });
  assert.equal(insertOf(a, "movements").revenue, 9);
});

test("owners still send the costs they know", async () => {
  const { a, w } = await as("owner");
  await w.mv(w.P[0], "wasted", 1, 4.25, "Spoiled");
  assert.equal(insertOf(a, "movements").value, 4.25);
});

test("a staff count that finds extra stock lets the database set its cost", async () => {
  const { a, w } = await as("staff");
  const milk = w.P.find((p) => p.name === "Whole milk");
  a.fake.setHandler((t, ops) => ({
    error: null,
    data: ops.some((o) => o.op === "single") ? { id: "m" } : [],
  }));
  await w.applyCountLine({ p: milk, diff: 2, unit: NaN, value: NaN });
  assert.equal(insertOf(a, "batches").cost, null);
});

test("new products only read back their id (sell_price can't be read anymore)", async () => {
  const { a, w } = await as("owner");
  a.fake.setHandler((t, ops) =>
    t === "products" && ops.some((o) => o.op === "insert")
      ? { error: null, data: { id: "np1" } }
      : { error: null, data: null },
  );
  await w.recv({ name: "Saffron", qty: 1, unit: "oz", cost: 9, category: "Dry goods" });
  const call = a.fake.calls.find(
    (c) => c.table === "products" && c.ops.some((o) => o.op === "insert"),
  );
  assert.deepEqual(plain(call.ops.find((o) => o.op === "select").args), ["id"]);
  assert.equal(w.P.find((p) => p.name === "Saffron").id, "np1");
});

test("staff screens show no dollar amounts", async () => {
  const { a, w } = await as("staff");
  for (const v of ["today", "stock", "receive", "sales", "waste", "count", "more"]) {
    w.COUNT = null;
    const t = show(a, v).textContent;
    assert.ok(!/\$\d/.test(t), v + " shows money: " + (t.match(/.{0,40}\$\d.{0,20}/) || [""])[0]);
    assert.ok(!/NaN/.test(t), v + " shows NaN");
  }
  const milk = w.P.find((p) => p.name === "Whole milk");
  w.openProduct(milk.id);
  assert.ok(!/\$\d/.test(a.$("view").textContent), "product page shows money");
});

test("staff can't open Menu & recipes, and don't see its buttons", async () => {
  const { a, w } = await as("staff");
  show(a, "menu");
  assert.equal(w.view, "today");
  assert.equal(show(a, "stock").querySelector('[data-id="menu"]'), null);
  const { a: a2 } = await as("manager");
  assert.ok(show(a2, "stock").querySelector('[data-id="menu"]'));
});

test("the batch editor has no cost field for staff", async () => {
  const { a, w } = await as("staff");
  const milk = w.P.find((p) => p.name === "Whole milk");
  w.openProduct(milk.id);
  a.$("view").querySelector("[data-a=eb]").click();
  await tick();
  assert.equal(a.$("dform").elements.namedItem("cost"), null);
  a.$("dlg").close();
  const { a: o, w: ow } = await as("owner");
  ow.openProduct(ow.P.find((p) => p.name === "Whole milk").id);
  o.$("view").querySelector("[data-a=eb]").click();
  await tick();
  assert.ok(o.$("dform").elements.namedItem("cost"));
});
