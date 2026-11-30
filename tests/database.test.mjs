// Database security rules, checked on a real Postgres engine (PGlite).
// Applies the actual setup files from supabase/sql/ to a stand-in of the live database, then signs in
// as an owner, a manager, a staff member and an outsider to confirm what each can read and do.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { root } from "./helpers.mjs";

const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
const SETUP = [
  "supabase/sql/stock-counts.sql",
  "supabase/sql/pack-sizes.sql",
  "supabase/sql/morning-email.sql",
  "supabase/sql/staff-accounts.sql",
  "supabase/sql/phone-alerts.sql",
  "supabase/sql/money-lockdown.sql",
];
const U = {
  owner: "00000000-0000-0000-0000-00000000000a",
  manager: "00000000-0000-0000-0000-00000000000b",
  staff: "00000000-0000-0000-0000-00000000000c",
  outsider: "00000000-0000-0000-0000-00000000000d",
  unconfirmed: "00000000-0000-0000-0000-00000000000e",
};
const BIZ = "10000000-0000-0000-0000-000000000001";
const OTHER = "10000000-0000-0000-0000-000000000002";

const db = new PGlite();
await db.exec(read("tests/sql/base-schema.sql"));
for (const f of SETUP) await db.exec(read(f));
await db.exec(`
  insert into auth.users values
    ('${U.owner}', 'owner@cafe.test', now()), ('${U.manager}', 'mo@cafe.test', now()),
    ('${U.staff}', 'sam@cafe.test', now()), ('${U.outsider}', 'x@other.test', now()),
    ('${U.unconfirmed}', 'pat@cafe.test', null);
  insert into businesses (id, owner_id, name) values ('${BIZ}', '${U.owner}', 'Downtown'), ('${OTHER}', '${U.outsider}', 'Elsewhere');
`);

// Run queries signed in as someone, like the app does through Supabase.
async function as(who, fn) {
  return db.transaction(async (tx) => {
    await tx.exec(
      `set local role authenticated; select set_config('request.jwt.claim.sub', '${U[who]}', true);`,
    );
    return fn({
      q: async (sql, params) => (await tx.query(sql, params)).rows,
      one: async (sql, params) => (await tx.query(sql, params)).rows[0],
    });
  });
}
async function fails(who, sql, pattern) {
  await assert.rejects(() => as(who, ({ q }) => q(sql)), pattern);
}

// Setup used by most tests: the owner adds a product and stock and invites a manager and staff.
let MILK;
await as("owner", async ({ one, q }) => {
  MILK = (
    await one(
      `insert into products (business_id, name, unit, sell_price) values ('${BIZ}', 'Whole milk', 'gal', 6) returning id`,
    )
  ).id;
  await q(`select receive_stock('${MILK}', 10, 4, null, 'Valley Dairy')`);
  await q(
    `insert into memberships (business_id, email, role) values ('${BIZ}', 'mo@cafe.test', 'manager'), ('${BIZ}', 'SAM@cafe.test', 'staff'), ('${BIZ}', 'pat@cafe.test', 'staff')`,
  );
  await q(`insert into suppliers (business_id, name) values ('${BIZ}', 'Valley Dairy')`);
});
await as("manager", ({ q }) => q("select accept_invites()"));
await as("staff", ({ q }) => q("select accept_invites()"));

const hasKey = (rows, k) => rows.some((r) => k in r);

test("all setup files apply cleanly, and can be run again safely", async () => {
  for (const f of SETUP) await db.exec(read(f));
});

test("invites: staff and manager joined; an unconfirmed email cannot claim one", async () => {
  assert.equal(
    await as("staff", async ({ one }) => (await one(`select sw_role('${BIZ}') r`)).r),
    "staff",
  );
  assert.equal(
    await as("manager", async ({ one }) => (await one(`select sw_role('${BIZ}') r`)).r),
    "manager",
  );
  assert.equal(
    await as("unconfirmed", async ({ one }) => (await one("select accept_invites() n")).n),
    0,
  );
  assert.equal(
    await as("unconfirmed", async ({ one }) => (await one(`select sw_role('${BIZ}') r`)).r),
    null,
  );
});

test("owner's load has costs, prices and revenue", async () => {
  const d = await as("owner", async ({ one }) => (await one(`select sw_load('${BIZ}') d`)).d);
  assert.equal(d.role, "owner");
  assert.equal(Number(d.batches[0].cost), 4);
  assert.equal(Number(d.products[0].sell_price), 6);
  assert.ok(hasKey(d.movements, "value") && hasKey(d.movements, "revenue"));
});

test("manager's load has costs and prices but no revenue", async () => {
  const d = await as("manager", async ({ one }) => (await one(`select sw_load('${BIZ}') d`)).d);
  assert.ok(
    hasKey(d.batches, "cost") && hasKey(d.products, "sell_price") && hasKey(d.movements, "value"),
  );
  assert.ok(!hasKey(d.movements, "revenue"));
});

test("staff's load has no money at all", async () => {
  const d = await as("staff", async ({ one }) => (await one(`select sw_load('${BIZ}') d`)).d);
  assert.equal(d.role, "staff");
  assert.equal(d.products.length, 1);
  assert.ok(!hasKey(d.batches, "cost"));
  assert.ok(!hasKey(d.products, "sell_price"));
  assert.ok(!hasKey(d.movements, "value") && !hasKey(d.movements, "revenue"));
  assert.ok(!hasKey(d.menu_items, "price"));
});

test("staff cannot read money columns directly, even with their own queries", async () => {
  await fails("staff", "select cost from batches", /permission denied/);
  await fails("staff", "select * from batches", /permission denied/);
  await fails("staff", "select sell_price from products", /permission denied/);
  await fails("staff", "select value, revenue from movements", /permission denied/);
  await fails("staff", "select price from menu_items", /permission denied/);
  const rows = await as("staff", ({ q }) => q("select id, qty, exp from batches"));
  assert.equal(rows.length, 1, "non-money columns are still readable");
});

test("staff can sell; the database records the right cost and revenue without showing them", async () => {
  const res = await as(
    "staff",
    async ({ one }) => (await one(`select take_stock('${MILK}', 2, 'sold') r`)).r,
  );
  assert.equal(Number(res.taken), 2);
  assert.equal(res.value, null, "staff aren't told the cost");
  const mv = await as(
    "owner",
    async ({ one }) => (await one(`select (sw_load('${BIZ}')->'movements'->0) m`)).m,
  );
  assert.equal(mv.type, "sold");
  assert.equal(Number(mv.value), 8, "2 gal at $4 cost");
  assert.equal(Number(mv.revenue), 12, "no price typed, so the $6 sell price is used");
});

test("staff records with blank money are filled in from average cost and sell price", async () => {
  await as("staff", ({ q }) =>
    q(
      `insert into movements (business_id, product_id, product_name, type, qty, value, revenue) values ('${BIZ}', '${MILK}', 'Whole milk', 'wasted', 1, null, null)`,
    ),
  );
  await as("staff", ({ q }) =>
    q(
      `insert into batches (business_id, product_id, qty, cost, supplier) values ('${BIZ}', '${MILK}', 3, null, 'Count adjustment')`,
    ),
  );
  const d = await as("owner", async ({ one }) => (await one(`select sw_load('${BIZ}') d`)).d);
  const waste = d.movements.find((m) => m.type === "wasted");
  assert.equal(Number(waste.value), 4);
  const added = d.batches.find((b) => b.supplier === "Count adjustment");
  assert.equal(Number(added.cost), 4);
});

test("staff can undo (re-insert a batch without its cost)", async () => {
  await as("staff", ({ q }) =>
    q(`insert into batches (id, business_id, product_id, qty, exp) values ('20000000-0000-0000-0000-000000000001', '${BIZ}', '${MILK}', 2, null)
       on conflict (id) do update set qty = excluded.qty, exp = excluded.exp`),
  );
  const d = await as("owner", async ({ one }) => (await one(`select sw_load('${BIZ}') d`)).d);
  assert.equal(
    Number(d.batches.find((b) => b.id === "20000000-0000-0000-0000-000000000001").cost),
    4,
  );
});

test("outsiders can't see or touch another business", async () => {
  await assert.rejects(
    () => as("outsider", ({ q }) => q(`select sw_load('${BIZ}')`)),
    /do not have access/,
  );
  assert.equal((await as("outsider", ({ q }) => q("select id from products"))).length, 0);
  await assert.rejects(
    () => as("outsider", ({ q }) => q(`select take_stock('${MILK}', 1, 'sold')`)),
    /Product not found/,
  );
  await assert.rejects(
    () => as("outsider", ({ q }) => q(`select receive_stock('${MILK}', 1, 1)`)),
    /Product not found/,
  );
});

test("staff can save counts but not read count dollars; managers can", async () => {
  await as("staff", ({ q }) =>
    q(
      `insert into stock_counts (business_id, area, items, short_value) values ('${BIZ}', 'Cooler', 1, -4)`,
    ),
  );
  assert.equal((await as("staff", ({ q }) => q("select id from stock_counts"))).length, 0);
  assert.equal(
    (await as("manager", ({ q }) => q("select short_value from stock_counts"))).length,
    1,
  );
});

test("suppliers: staff can read but not change; managers can change", async () => {
  assert.equal((await as("staff", ({ q }) => q("select name from suppliers"))).length, 1);
  assert.equal(
    (await as("staff", ({ q }) => q(`update suppliers set name = 'X' returning id`))).length,
    0,
  );
  assert.equal(
    (await as("manager", ({ q }) => q(`update suppliers set lead_days = 3 returning id`))).length,
    1,
  );
});

test("owner-only: team, morning email settings, decisions, renaming the location", async () => {
  assert.equal(
    (await as("staff", ({ q }) => q("select id from memberships where email = 'mo@cafe.test'")))
      .length,
    0,
  );
  await as("owner", ({ q }) =>
    q(`insert into alert_settings (business_id) values ('${BIZ}') on conflict do nothing`),
  );
  assert.equal(
    (await as("staff", ({ q }) => q("select business_id from alert_settings"))).length,
    0,
  );
  assert.equal(
    (await as("manager", ({ q }) => q("select business_id from alert_settings"))).length,
    0,
  );
  await assert.rejects(
    () =>
      as("staff", ({ q }) =>
        q(`insert into decisions (business_id, key, status) values ('${BIZ}', 'k', 'done')`),
      ),
    /row-level security/,
  );
  assert.equal(
    (await as("staff", ({ q }) => q(`update businesses set name = 'Hacked' returning id`))).length,
    0,
  );
  assert.equal(
    (
      await as("owner", ({ q }) =>
        q(`update businesses set name = 'Downtown' where id = '${BIZ}' returning id`),
      )
    ).length,
    1,
  );
});

test("everyone (owners too) reads money only through sw_load", async () => {
  await fails("owner", "select * from batches", /permission denied/);
});
