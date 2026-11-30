// Receiving (form, AI review, invoice scan), pack sizes, stock counts, onboarding, and the demo.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadApp, loadSample, show, tick, plain } from "./helpers.mjs";

const app = await loadApp();
const w = app.w;
const rpcArgs = (name) =>
  app.fake.calls.filter((c) => c.table === "rpc:" + name).map((c) => c.ops[0].args[0]);

test("receiving 2 cases of a 24-pack adds 48 bottles at the per-bottle cost", async () => {
  loadSample(app);
  const water = w.P.find((p) => p.name === "Bottled water");
  water.pack_unit = "case";
  water.pack_size = 24;
  await w.recv({
    name: "Bottled water",
    qty: 2,
    unit: "CS",
    cost: 9.6,
    exp: "",
    category: "Beverages",
  });
  const args = rpcArgs("receive_stock").pop();
  assert.equal(args.p_qty, 48);
  assert.equal(args.p_cost, 0.4);
});

test("a pack size typed in the import review is saved, then used", async () => {
  loadSample(app);
  await w.recv({
    name: "Orange juice",
    qty: 3,
    unit: "case",
    cost: 30,
    category: "Beverages",
    pack: 4,
  });
  const upd = app.fake.calls.find(
    (c) => c.table === "products" && c.ops.some((o) => o.op === "update" && o.args[0].pack_size),
  );
  assert.deepEqual(plain(upd.ops[0].args[0]), { pack_unit: "case", pack_size: 4 });
  assert.equal(rpcArgs("receive_stock").pop().p_qty, 12);
});

test("a mismatched unit with no pack size gives a clear message", async () => {
  loadSample(app);
  await assert.rejects(
    () => w.recv({ name: "Heavy cream", qty: 1, unit: "case", cost: 20 }),
    /set how many qt come in one case/,
  );
});

test("'gallon' and 'gal' count as the same unit", async () => {
  loadSample(app);
  await w.recv({ name: "Whole milk", qty: 2, unit: "Gallons", cost: 4 });
  assert.equal(rpcArgs("receive_stock").pop().p_qty, 2);
});

test("AI review rows: matching, pack hints, estimated expiry, supplier", () => {
  loadSample(app);
  const water = w.P.find((p) => p.name === "Bottled water");
  water.pack_unit = "case";
  water.pack_size = 24;
  show(app, "receive");
  w.showAiRows(
    [
      {
        name: "Bottled Water 24pk",
        qty: 2,
        unit: "CS",
        cost: 9.6,
        category: "Beverages",
        supplier: "Metro Foodservice",
      },
      { name: "Heavy Cream", qty: 1, unit: "CS", cost: 20, category: "Dairy" },
      { name: "Whole Milk 1 Gal", qty: 6, unit: "gal", cost: 4.4, exp: "", category: "Dairy" },
      {
        name: "Blueberries",
        qty: 12,
        unit: "pint",
        cost: 3.65,
        exp: "2026-12-04",
        category: "Produce",
      },
      { name: "Saffron", qty: 1, unit: "oz", cost: 9, category: "Dry goods" },
    ],
    "",
    "none",
  );
  const rows = [...w.document.querySelectorAll(".airow")];
  assert.equal(rows.length, 5);
  assert.equal(app.$("aisup").value, "Metro Foodservice");
  assert.match(rows[0].textContent, /Adds to your Bottled water/);
  assert.match(rows[0].textContent, /= 48 bottle at \$0\.40 each/);
  assert.match(rows[1].textContent, /1 case = how many qt\?/);
  assert.ok(rows[1].querySelector("[data-k=pack]"));
  assert.match(rows[2].textContent, /estimated/);
  assert.equal(rows[3].querySelector("[data-k=exp]").value, "2026-12-04", "printed dates are kept");
  assert.doesNotMatch(rows[3].textContent, /estimated/);
  assert.match(rows[4].textContent, /New product/);
  assert.equal(rows[4].querySelector("[data-k=exp]").value, "", "dry goods get no guessed date");
});

test("invoice scan sends photos in invoice mode and shows the review", async () => {
  loadSample(app);
  show(app, "receive");
  w.shrinkPhoto = async () => ({ data: "A".repeat(200), mime: "image/jpeg" });
  app.fake.setHandler((t) =>
    t === "fn:clever-handler"
      ? {
          error: null,
          data: { rows: [{ name: "Whole Milk 1 Gal", qty: 6, unit: "gal", cost: 4.4 }] },
        }
      : { error: null, data: [] },
  );
  await w.aiScan([new w.File(["x"], "invoice.jpg", { type: "image/jpeg" })]);
  const body = app.fake.calls.find((c) => c.table === "fn:clever-handler").ops[0].args[0].body;
  assert.equal(body.mode, "invoice");
  assert.equal(body.images.length, 1);
  assert.equal(w.document.querySelectorAll(".airow").length, 1);
  await w.aiScan([1, 2, 3, 4].map((i) => new w.File(["x"], i + ".jpg", { type: "image/jpeg" })));
  assert.match(app.$("aiout").textContent, /up to 3 photos/);
  app.fake.reset();
});

test("stock count: review totals and the right writes on apply", async () => {
  loadSample(app);
  w.refresh = async () => w.render();
  const list = w.countProducts("Walk-in cooler");
  const [a, b, c] = list.filter((p) => w.tot(p) > 2);
  w.COUNT = { step: "count", area: "Walk-in cooler", vals: {}, show: false };
  w.COUNT.vals[a.id] = w.num(w.tot(a)); // matches
  w.COUNT.vals[b.id] = w.num(w.tot(b)) - 2; // short
  w.COUNT.vals[c.id] = w.num(w.tot(c)) + 3; // over
  const lines = w.countLines();
  assert.equal(lines.length, 3);
  assert.deepEqual(plain(lines.map((l) => l.diff).sort((x, y) => x - y)), [-2, 0, 3]);
  w.COUNT.step = "review";
  const v = show(app, "count");
  assert.match(v.textContent, /Apply count and fix 2 products/);
  app.fake.reset();
  app.fake.setHandler((t, ops) => ({
    error: null,
    data: ops.some((o) => o.op === "single") ? { id: "m" } : [],
  }));
  await w.applyCount();
  const writes = app.fake.writes();
  assert.equal(
    writes.filter((x) => x === "movements.insert").length,
    2,
    "one adjustment per changed product",
  );
  assert.equal(
    writes.filter((x) => x === "batches.insert").length,
    1,
    "extra stock becomes a batch",
  );
  assert.equal(
    writes.filter((x) => x === "stock_counts.insert").length,
    1,
    "the count is saved to history",
  );
  assert.equal(w.COUNT.step, "done");
  app.fake.reset();
});

test("count screen has big buttons and +1 case when the product comes in packs", () => {
  loadSample(app);
  const p = w.countProducts("*")[0];
  p.pack_unit = "case";
  p.pack_size = 12;
  w.COUNT = { step: "count", area: "*", vals: {}, show: false };
  const v = show(app, "count");
  assert.equal(v.querySelector('[data-c=incpack][data-id="' + p.id + '"]').textContent, "+1 case");
  v.querySelector('[data-c=incpack][data-id="' + p.id + '"]').click();
  v.querySelector('[data-c=inc][data-id="' + p.id + '"]').click();
  assert.equal(v.querySelector('.cnt[data-id="' + p.id + '"]').value, "13");
  assert.ok(
    ![...v.querySelectorAll(".cntrow")].some((r) => r.textContent.includes("expected")),
    "expected amounts are hidden by default",
  );
  w.COUNT = null;
});

test("first-run setup adds the picked starter products with areas", async () => {
  w.eval(
    'user = { id: "n", email: "n@test" }; biz = { id: "nb", name: "Corner Bakery" }; P = []; B = []; M = []; SU = []; MENU = []; MING = []; DEC = []; ALERTS = false; OB = null;',
  );
  w.showApp();
  w.refresh = async () => w.render();
  app.fake.reset();
  show(app, "welcome");
  app.$("view").querySelector("[data-o=type][data-id=bakery]").click();
  await tick();
  const boxes = [...w.document.querySelectorAll(".obpick")];
  assert.equal(boxes.length, w.STARTERS.bakery.length);
  boxes[0].checked = false;
  boxes[0].dispatchEvent(new w.Event("change", { bubbles: true }));
  w.document.querySelector("[data-o=add]").click();
  await tick(10);
  const ins = app.fake.calls.find(
    (c) => c.table === "products" && c.ops.some((o) => o.op === "insert"),
  );
  const rows = ins.ops.find((o) => o.op === "insert").args[0];
  assert.equal(rows.length, boxes.length - 1);
  assert.ok(rows.every((r) => r.business_id === "nb" && r.area && w.CATS.includes(r.category)));
});

test("starter product lists are well-formed", () => {
  for (const [type, lines] of Object.entries(w.STARTERS)) {
    for (const line of lines) {
      const s = w.starter(line);
      assert.ok(s.name && s.unit && s.area, type + ": " + line);
      assert.ok(w.CATS.includes(s.category), type + ": bad category in " + line);
    }
  }
});

test("the demo never writes to the database", async () => {
  const app2 = await loadApp();
  app2.$("trydemo").click();
  await tick();
  assert.equal(app2.w.DEMO, true);
  assert.match(app2.$("view").textContent, /You are exploring a sample café/);
  await app2.w.throwExpired(null);
  assert.match(app2.$("toast").textContent, /changes aren't saved/);
  assert.equal(app2.fake.calls.length, 0, "the real client was never used");
});
