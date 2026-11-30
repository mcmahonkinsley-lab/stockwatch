// Purchase orders: creating from the reorder list, sending, receiving against the order (short, damaged,
// late, packs), the credit request, Today's due deliveries, and who may see orders (real Postgres).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { root, loadApp, loadSample, show, tick, plain } from "./helpers.mjs";

// ---------- the app ----------
async function app(role = "owner") {
  const a = await loadApp();
  const w = loadSample(a);
  w.eval(
    'BIZS = [{ id: "b1", name: "Downtown", role: "' +
      role +
      '" }]; biz = BIZS[0]; ROLE = "' +
      role +
      '"; TEAM = []; POS = [];',
  );
  w.load = async () => w.render();
  let n = 1000;
  a.fake.setHandler((t, ops) => {
    const ins = ops.find((o) => o.op === "insert");
    if (t === "purchase_orders" && ins)
      return {
        error: null,
        data: Object.assign({ id: "po1", number: ++n, status: "draft", lines: [] }, ins.args[0]),
      };
    if (t === "purchase_order_lines" && ins)
      return {
        error: null,
        data: ins.args[0].map((l, i) =>
          Object.assign({ id: "l" + i, qty_received: 0, issue: null, note: null }, l),
        ),
      };
    return { error: null, data: ops.some((o) => o.op === "single") ? { id: "x" } : [] };
  });
  return { a, w };
}
// A supplier whose products need ordering: Whole milk (comes in cases of 4) and Heavy cream, both from Valley Dairy.
function setUpReorder(w) {
  const milk = w.P.find((p) => p.name === "Whole milk"),
    rom = w.P.find((p) => p.name === "Heavy cream");
  milk.pack_unit = "case";
  milk.pack_size = 4;
  w.B = w.B.filter((b) => b.product_id !== milk.id && b.product_id !== rom.id);
  milk.min_qty = 6;
  rom.min_qty = 2;
  return { milk, rom, sup: w.SU.find((s) => s.id === milk.supplier_id) };
}

test("Create purchase order turns the reorder list into a draft with quantities and costs", async () => {
  const { a, w } = await app();
  const { milk, sup } = setUpReorder(w);
  const v = show(a, "suppliers");
  assert.ok(
    v.querySelector('[data-po=create][data-id="' + sup.id + '"]'),
    "button on the supplier's order card",
  );
  await w.createPO(sup.id);
  const po = plain(
    a.fake.calls.find((c) => c.table === "purchase_orders").ops.find((o) => o.op === "insert")
      .args[0],
  );
  assert.equal(po.supplier_name, sup.name);
  assert.match(po.expected_on, /^\d{4}-\d{2}-\d{2}$/);
  const lines = plain(
    a.fake.calls.find((c) => c.table === "purchase_order_lines").ops.find((o) => o.op === "insert")
      .args[0],
  );
  const ml = lines.find((l) => l.product_id === milk.id);
  assert.equal(ml.qty_ordered % 4, 0, "milk ordered in whole cases");
  assert.ok(ml.unit_cost > 0);
  assert.equal(w.view, "po");
  assert.match(a.$("view").textContent, /PO-1001 · /);
  assert.match(a.$("view").textContent, /Estimated total \$/);
});

test("the order message lists packs and the delivery date", async () => {
  const { w } = await app();
  const { milk, sup } = setUpReorder(w);
  await w.createPO(sup.id);
  const txt = w.poText(w.POS[0]);
  assert.match(txt, /Purchase order PO-1001 from Downtown/);
  assert.match(txt, /Please deliver by /);
  assert.match(txt, new RegExp("- Whole milk: \\d+ case \\(\\d+ gal\\)"));
});

test("marking as sent, then the delivery shows on Today when it's due", async () => {
  const { a, w } = await app();
  const { sup } = setUpReorder(w);
  await w.createPO(sup.id);
  a.$("view").querySelector("[data-po=markSent]").click();
  await tick(10);
  const po = w.POS[0];
  assert.equal(po.status, "sent");
  assert.match(show(a, "suppliers").textContent, /Open purchase orders/);
  po.expected_on = w.ld();
  assert.match(show(a, "today").textContent, /Delivery due today: .*\(PO-1001\)/);
  po.expected_on = "2020-01-01";
  assert.match(show(a, "today").textContent, /Late delivery: /);
});

test("receiving against the order: packs convert, problems are flagged, credit request is written", async () => {
  const { a, w } = await app();
  const { milk, rom, sup } = setUpReorder(w);
  sup.email = "orders@freshco.test";
  await w.createPO(sup.id);
  const po = w.POS[0];
  po.status = "sent";
  po.expected_on = "2020-01-01"; // so it's late
  w.openPO(po.id, "receive");
  const row = (pid) =>
    [...a.$("view").querySelectorAll(".porow")].find(
      (r) => r.dataset.id === po.lines.find((l) => l.product_id === pid).id,
    );
  const milkLine = po.lines.find((l) => l.product_id === milk.id);
  // Milk: one case short. Romaine: arrived damaged.
  row(milk.id).querySelector('[data-r="qty"]').value = milkLine.qty_ordered - 4;
  row(rom.id).querySelector('[data-r="issue"]').value = "damaged";
  a.fake.reset();
  await w.receivePO();
  const received = a.fake.calls
    .filter((c) => c.table === "rpc:receive_stock")
    .map((c) => c.ops[0].args[0]);
  assert.equal(received.find((r) => r.p_product === milk.id).p_qty, milkLine.qty_ordered - 4);
  assert.equal(milkLine.issue, "short");
  assert.equal(po.lines.find((l) => l.product_id === rom.id).issue, "damaged");
  assert.equal(po.status, "received");
  const t = a.$("view").textContent;
  assert.match(t, /2 items didn't arrive as ordered/);
  assert.match(t, /This delivery was late/);
  const credit = a.$("po-credit").value;
  assert.match(credit, /Whole milk: ordered \d+ case .* received/);
  assert.match(credit, /Heavy cream: .* arrived damaged/);
  assert.match(credit, /Please credit \$[\d,]+\.\d\d/);
  assert.ok(
    a.$("view").querySelector('a[href^="mailto:orders@freshco.test"]'),
    "one tap to email it",
  );
});

test("everything arriving as ordered closes the order with no credit request", async () => {
  const { a, w } = await app();
  const { sup } = setUpReorder(w);
  await w.createPO(sup.id);
  const po = w.POS[0];
  po.status = "sent";
  po.expected_on = "2999-01-01";
  w.openPO(po.id, "receive");
  await w.receivePO();
  assert.equal(po.status, "received");
  assert.ok(po.lines.every((l) => !l.issue));
  assert.match(a.$("view").textContent, /Everything arrived as ordered/);
  assert.equal(a.$("po-credit"), null);
});

test("staff can't open purchase orders", async () => {
  const { a, w } = await app("staff");
  w.POS = [{ id: "p", number: 1, status: "sent", lines: [], supplier_name: "X" }];
  w.PO_ID = "p";
  show(a, "po");
  assert.equal(w.view, "today");
  assert.doesNotMatch(show(a, "today").textContent, /Delivery due/);
});

// ---------- database rules ----------
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
const db = new PGlite();
await db.exec(read("tests/sql/base-schema.sql"));
for (const f of [
  "stock-counts",
  "pack-sizes",
  "morning-email",
  "staff-accounts",
  "money-lockdown",
  "purchase-orders",
])
  await db.exec(read(`supabase/sql/${f}.sql`));
const U = {
  owner: "00000000-0000-0000-0000-00000000000a",
  manager: "00000000-0000-0000-0000-00000000000b",
  staff: "00000000-0000-0000-0000-00000000000c",
  outsider: "00000000-0000-0000-0000-00000000000d",
};
const BIZ = "10000000-0000-0000-0000-000000000001";
await db.exec(`
  insert into auth.users values ('${U.owner}', 'o@t', now()), ('${U.manager}', 'm@t', now()), ('${U.staff}', 's@t', now()), ('${U.outsider}', 'x@t', now());
  insert into businesses (id, owner_id, name) values ('${BIZ}', '${U.owner}', 'Downtown');
  insert into memberships (business_id, email, user_id, role) values ('${BIZ}', 'm@t', '${U.manager}', 'manager'), ('${BIZ}', 's@t', '${U.staff}', 'staff');
`);
const as = (who, sql) =>
  db.transaction(async (tx) => {
    await tx.exec(
      `set local role authenticated; select set_config('request.jwt.claim.sub', '${U[who]}', true);`,
    );
    return (await tx.query(sql)).rows;
  });

test("managers and owners create and read orders; staff and outsiders can't", async () => {
  const [po] = await as(
    "manager",
    `insert into purchase_orders (business_id, supplier_name) values ('${BIZ}', 'FreshCo') returning id, number, status`,
  );
  assert.equal(po.status, "draft");
  assert.ok(Number(po.number) > 0);
  await as(
    "manager",
    `insert into purchase_order_lines (po_id, business_id, product_name, qty_ordered, unit_cost) values ('${po.id}', '${BIZ}', 'Romaine', 4, 18)`,
  );
  assert.equal((await as("owner", "select id from purchase_order_lines")).length, 1);
  assert.equal((await as("staff", "select id from purchase_orders")).length, 0);
  assert.equal(
    (await as("staff", "select unit_cost from purchase_order_lines")).length,
    0,
    "staff never see order costs",
  );
  assert.equal((await as("outsider", "select id from purchase_orders")).length, 0);
  await assert.rejects(
    () => as("staff", `insert into purchase_orders (business_id) values ('${BIZ}')`),
    /row-level security/,
  );
  await assert.rejects(
    () =>
      as(
        "manager",
        `insert into purchase_order_lines (po_id, business_id, product_name, qty_ordered) values ('${po.id}', '${BIZ}', 'X', 0)`,
      ),
    /check constraint/,
  );
});
