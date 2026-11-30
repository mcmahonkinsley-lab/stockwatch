// Multiple locations: switcher, switching, adding with copy, renaming, the All locations screen.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadApp, loadSample, show, tick, plain } from "./helpers.mjs";

async function twoLocations() {
  const app = await loadApp();
  const w = loadSample(app);
  w.eval(
    'BIZS = [{ id: "b1", name: "Downtown", role: "owner" }, { id: "b2", name: "Airport", role: "owner" }]; biz = BIZS[0];',
  );
  return { app, w };
}

test("one location: no switcher, but More offers Add location", async () => {
  const app = await loadApp();
  const w = loadSample(app);
  w.eval("BIZS = [biz];");
  assert.equal(show(app, "today").querySelector("#locsel"), null);
  const more = show(app, "more");
  assert.match(more.textContent, /Run more than one store\?/);
  assert.ok(more.querySelector("[data-l=add]"));
});

test("two locations: the switcher shows on every screen", async () => {
  const { app } = await twoLocations();
  for (const s of ["today", "stock", "receive", "insights", "more"]) {
    const sel = show(app, s).querySelector("#locsel");
    assert.ok(sel, s);
    assert.deepEqual(plain([...sel.options].map((o) => o.textContent)), [
      "Downtown",
      "Airport",
      "All locations",
      "+ Add location",
    ]);
  }
});

test("switching location reloads that location's data and resets the screen", async () => {
  const { app, w } = await twoLocations();
  w.view = "stock";
  w.q = "milk";
  let loadedFor = null;
  w.load = async () => {
    loadedFor = w.biz.id;
    w.render();
  };
  await w.switchBiz("b2");
  assert.equal(loadedFor, "b2");
  assert.equal(w.biz.name, "Airport");
  assert.equal(w.view, "today");
  assert.equal(w.q, "");
  assert.equal(w.lastBizId(), "b2", "remembered for next time");
});

test("adding a location copies products, suppliers, and menu with new ids", async () => {
  const { app, w } = await twoLocations();
  const src = {
    suppliers: [{ id: "s1", name: "FreshCo", lead_days: 1 }],
    products: [
      {
        id: "p1",
        name: "Milk",
        category: "Dairy",
        unit: "gal",
        min_qty: 4,
        sell_price: 0,
        supplier_id: "s1",
        area: "Walk-in cooler",
        pack_unit: "case",
        pack_size: 4,
      },
    ],
    menu_items: [{ id: "d1", name: "Latte", price: 4.5 }],
    menu_ingredients: [{ id: "g1", menu_item_id: "d1", product_id: "p1", qty: 0.1 }],
  };
  app.fake.setHandler((t, ops) => {
    const insert = ops.find((o) => o.op === "insert");
    if (insert && t === "products")
      return { error: null, data: insert.args[0].map((r, i) => ({ id: "np" + i, name: r.name })) };
    if (insert) return { error: null, data: { id: "new-" + t } };
    if (ops.some((o) => o.op === "eq" && o.args[1] === "b1"))
      return { error: null, data: src[t] || [] };
    return { error: null, data: [] };
  });
  const copied = await w.copyLocationSetup("b1", "b9");
  assert.deepEqual(plain(copied), { suppliers: 1, products: 1, menu: 1 });
  const ins = (t) =>
    app.fake.calls
      .find((c) => c.table === t && c.ops.some((o) => o.op === "insert"))
      .ops.find((o) => o.op === "insert").args[0];
  const prod = plain(ins("products"))[0];
  assert.equal(prod.business_id, "b9");
  assert.equal(prod.supplier_id, "new-suppliers", "supplier link points at the copied supplier");
  assert.equal(prod.area, "Walk-in cooler");
  assert.equal(prod.pack_size, 4);
  assert.equal(
    plain(ins("menu_ingredients"))[0].product_id,
    "np0",
    "recipe points at the copied product",
  );
  assert.ok(
    !app.fake.calls.some((c) => c.table === "batches" && c.ops.some((o) => o.op === "insert")),
    "stock is not copied",
  );
});

test("Add location dialog creates the business and opens it", async () => {
  const { app, w } = await twoLocations();
  w.load = async () => w.render();
  app.fake.setHandler((t, ops) =>
    t === "businesses" && ops.some((o) => o.op === "insert")
      ? { error: null, data: { id: "b3", name: "Northside" } }
      : { error: null, data: [] },
  );
  w.addLocation();
  const f = app.$("dform");
  f.elements.namedItem("name").value = "Northside";
  f.elements.namedItem("copy").value = "Start empty";
  f.requestSubmit();
  await tick(20);
  assert.equal(w.biz.id, "b3");
  assert.deepEqual(plain(w.BIZS.map((b) => b.name)), ["Airport", "Downtown", "Northside"]);
  const created = app.fake.calls
    .find((c) => c.table === "businesses")
    .ops.find((o) => o.op === "insert").args[0];
  assert.equal(created.owner_id, "u1");
});

test("duplicate location names are refused", async () => {
  const { app, w } = await twoLocations();
  w.addLocation();
  app.$("dform").elements.namedItem("name").value = "airport";
  app.$("dform").requestSubmit();
  await tick(10);
  assert.match(app.$("toast").textContent, /already have a location called airport/);
  assert.ok(!app.fake.calls.some((c) => c.table === "businesses"));
});

test("location numbers for the comparison screen", async () => {
  const { w } = await twoLocations();
  const today = w.ld();
  const r = w.locationStats(
    { id: "b1", name: "Downtown" },
    [
      { id: "a", min_qty: 5 },
      { id: "b", min_qty: 0 },
    ],
    [
      { product_id: "a", qty: 2, cost: 3, exp: today },
      { product_id: "b", qty: 10, cost: 1, exp: null },
    ],
    [
      { type: "sold", revenue: 100, value: 30 },
      { type: "wasted", value: 7 },
    ],
  );
  assert.equal(r.value, 16);
  assert.equal(r.urgent, 1);
  assert.equal(r.low, 1);
  assert.equal(r.revenue, 100);
  assert.equal(r.foodCost, 0.3);
  assert.equal(r.waste, 7);
});

test("All locations screen lists every location with totals", async () => {
  const { app, w } = await twoLocations();
  app.fake.setHandler((t) => {
    if (t === "products") return { error: null, data: [{ id: "a", min_qty: 0 }] };
    if (t === "batches")
      return { error: null, data: [{ product_id: "a", qty: 1, cost: 10, exp: null }] };
    return { error: null, data: [{ type: "sold", revenue: 50, value: 10 }] };
  });
  w.ALLLOC = null;
  show(app, "alllocs");
  await tick(20);
  const v = app.$("view");
  assert.equal(v.querySelectorAll("button[data-l=open]").length, 2);
  assert.match(v.textContent, /\$100\.00\s*Revenue, all locations/);
  assert.match(v.textContent, /food cost 20%/);
  assert.equal(v.querySelector("#locsel").value, "__all");
});
