// Today page, Stock list, product page, quick actions, and what they write to the database.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadApp, loadSample, show, tick } from "./helpers.mjs";

const app = await loadApp();
const w = app.w;

test("Today groups by product and stays short", () => {
  loadSample(app);
  const v = show(app, "today");
  assert.ok(v.querySelectorAll("button").length < 30, "Today should not be a wall of buttons");
  const useRows = v.querySelectorAll(".cols > div:first-child .item");
  assert.ok(useRows.length <= 5, "only the top 5 products are shown at first");
  const names = [...useRows].map((r) => r.querySelector("b").textContent);
  assert.equal(new Set(names).size, names.length, "one row per product");
  assert.match(
    v.querySelector("[data-a=clrexp]").textContent,
    /Throw away all expired \(\d+ products · \$[\d,]+\.\d\d\)/,
  );
});

test("Show all expands the Today list", () => {
  loadSample(app);
  w.todayAll = { use: true };
  const v = show(app, "today");
  assert.ok(v.querySelectorAll(".cols > div:first-child .item").length > 5);
  w.todayAll = {};
});

test("groupBatches combines a product's batches", () => {
  loadSample(app);
  const p = w.P.find((x) => w.bs(x).length > 1);
  const g = w.groupBatches(w.bs(p));
  assert.equal(g.length, 1);
  assert.equal(g[0].b.length, w.bs(p).length);
  assert.ok(Math.abs(g[0].qty - w.tot(p)) < 1e-9);
});

test("Stock list: one tappable row per product, including ones with no stock", () => {
  loadSample(app);
  w.P.push({
    id: "pz",
    name: "Zucchini",
    unit: "lb",
    category: "Produce",
    min_qty: 0,
    sell_price: 0,
  });
  const v = show(app, "stock");
  assert.equal(v.querySelectorAll(".prow").length, w.P.length);
  assert.ok(
    v.querySelectorAll("button").length < w.P.length + 5,
    "actions live on the product page, not the list",
  );
  assert.match(v.textContent, /Zucchini/);
});

test("product page shows numbers, actions, batches, and history", () => {
  loadSample(app);
  const milk = w.P.find((p) => p.name === "Whole milk");
  w.openProduct(milk.id);
  const v = app.$("view");
  assert.equal(v.querySelector("h2").textContent, "Whole milk");
  for (const a of ["psell", "pused", "pthrow", "pcount", "precv", "ep"])
    assert.ok(v.querySelector("[data-a=" + a + "]"), a);
  assert.equal(v.querySelectorAll("[data-a=eb]").length, w.bs(milk).length);
  assert.match(v.textContent, /Recent history/);
  assert.equal(app.$("nav").querySelector(".on").textContent, "Stock", "Stock stays highlighted");
});

test("Receive more pre-fills the delivery form", () => {
  loadSample(app);
  const milk = w.P.find((p) => p.name === "Whole milk");
  w.receiveMore(milk);
  const f = app.$("rf");
  assert.equal(f.elements.namedItem("name").value, "Whole milk");
  assert.equal(f.elements.namedItem("unit").value, "gal");
  assert.equal(f.elements.namedItem("supplier").value, "Valley Dairy");
});

test("throw away expired removes only that product's expired batches", async () => {
  loadSample(app);
  w.refresh = async () => w.render(); // no reload in tests
  const pid = w.B.find((b) => w.dl(b.exp) < 0).product_id;
  const expected = w.B.filter((b) => b.product_id === pid && w.dl(b.exp) < 0).length;
  app.fake.reset();
  app.fake.setHandler((t, ops) => ({
    error: null,
    data: ops.some((o) => o.op === "single") ? { id: "m" } : [],
  }));
  await w.throwExpired(pid);
  const writes = app.fake.writes();
  assert.equal(writes.filter((x) => x === "batches.delete").length, expected);
  assert.equal(writes.filter((x) => x === "movements.insert").length, expected);
  assert.match(app.$("toast").textContent, /Threw away \d+ expired batch/);
});

test("a failed throw-away never claims success", async () => {
  loadSample(app);
  const pid = w.B.find((b) => w.dl(b.exp) < 0).product_id;
  app.fake.setHandler(() => ({ error: { message: "network down" }, data: null }));
  await w.throwExpired(pid);
  assert.equal(app.$("toast").textContent, "network down");
  app.fake.reset();
});

test("quick refresh adds new history without duplicates", async () => {
  const app2 = await loadApp();
  const w2 = loadSample(app2);
  const before = w2.M.length;
  const fresh = {
    id: "new1",
    product_id: "p0",
    product_name: "Whole milk",
    type: "sold",
    qty: 1,
    value: 4,
    created_at: new Date().toISOString(),
  };
  app2.fake.setHandler((t) => {
    if (t === "movements") return { error: null, data: [fresh, w2.M[0]] };
    if (t === "products") return { error: null, data: w2.P };
    if (t === "batches") return { error: null, data: w2.B };
    if (t === "suppliers") return { error: null, data: w2.SU };
    return { error: null, data: null };
  });
  await w2.refresh();
  assert.equal(w2.M.length, before + 1);
  assert.equal(w2.M[0].id, "new1");
  const q = app2.fake.calls.find((c) => c.table === "movements");
  assert.ok(
    q.ops.some((o) => o.op === "gte"),
    "only recent history is fetched",
  );
});

test("reorders round up to whole packs and say so in the order text", () => {
  loadSample(app);
  const water = w.P.find((p) => p.name === "Bottled water");
  water.pack_unit = "case";
  water.pack_size = 24;
  water.min_qty = 48;
  w.B = w.B.filter((b) => b.product_id !== water.id);
  const r = w.recs().find((x) => x.p.id === water.id);
  assert.equal(r.q % 24, 0);
  assert.match(w.orderQty(r), /^\d+ case \(\d+ bottle\)$/);
  assert.match(w.ordTxt([r], w.SU[0]), /Bottled water: \d+ case/);
});
