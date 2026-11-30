// Staff accounts: what each role sees, invites, and loading the locations someone works at.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { loadApp, loadSample, show, tick, plain, root } from "./helpers.mjs";

async function as(role) {
  const app = await loadApp();
  const w = loadSample(app);
  w.eval(
    'BIZS = [{ id: "b1", name: "Downtown", role: "' +
      role +
      '" }]; biz = BIZS[0]; ROLE = "' +
      role +
      '"; TEAM = [];',
  );
  return { app, w };
}
const navLabels = (app) => [...app.$("nav").querySelectorAll("button")].map((b) => b.textContent);

test("owner sees everything", async () => {
  const { app } = await as("owner");
  show(app, "today");
  assert.deepEqual(plain(navLabels(app)), [
    "Today",
    "Stock",
    "Receive",
    "Sales",
    "Suppliers",
    "Decisions",
    "More",
  ]);
  const more = show(app, "more").textContent;
  assert.match(more, /Team at Downtown/);
  assert.match(more, /Locations/);
});

test("staff: no Decisions, no Suppliers, no money, no settings", async () => {
  const { app, w } = await as("staff");
  show(app, "today");
  assert.deepEqual(plain(navLabels(app)), ["Today", "Stock", "Receive", "Sales", "More"]);
  assert.equal(show(app, "insights") && w.view, "today", "opening Decisions falls back to Today");
  assert.equal(show(app, "suppliers") && w.view, "today");
  const today = show(app, "today").textContent;
  assert.doesNotMatch(today, /Stock on hand/);
  assert.doesNotMatch(today, /Thrown away, last 30 days/);
  const more = show(app, "more").textContent;
  assert.match(more, /You are Staff at Downtown/);
  assert.doesNotMatch(more, /Team at/);
  assert.doesNotMatch(more, /Morning email/);
  assert.doesNotMatch(more, /Add location/);
  const milk = w.P.find((p) => p.name === "Whole milk");
  w.openProduct(milk.id);
  const pv = app.$("view");
  assert.equal(pv.querySelector("[data-a=ep]"), null, "staff can't edit products");
  assert.doesNotMatch(pv.textContent, /Stock value|Average cost|margin/);
  assert.ok(
    pv.querySelector("[data-a=psell]") && pv.querySelector("[data-a=pcount]"),
    "staff can still sell and count",
  );
});

test("manager: suppliers, product edits and costs, but no Decisions", async () => {
  const { app, w } = await as("manager");
  show(app, "today");
  assert.deepEqual(plain(navLabels(app)), [
    "Today",
    "Stock",
    "Receive",
    "Sales",
    "Suppliers",
    "More",
  ]);
  assert.match(show(app, "today").textContent, /Stock on hand/);
  const milk = w.P.find((p) => p.name === "Whole milk");
  w.openProduct(milk.id);
  assert.ok(app.$("view").querySelector("[data-a=ep]"));
  assert.match(show(app, "more").textContent, /You are a Manager at Downtown/);
});

test("loading locations: owned ones plus ones you were invited to, with roles", async () => {
  const { app, w } = await as("owner");
  app.fake.setHandler((t) => {
    if (t === "businesses")
      return {
        error: null,
        data: [
          { id: "b1", name: "Downtown", owner_id: "u1" },
          { id: "b2", name: "Airport", owner_id: "other" },
          { id: "b3", name: "Stranger", owner_id: "other" },
        ],
      };
    if (t === "memberships") return { error: null, data: [{ business_id: "b2", role: "staff" }] };
    return { error: null, data: [] };
  });
  const r = await w.loadMyLocations({ id: "u1" });
  assert.deepEqual(plain(r.data.map((b) => [b.name, b.role])), [
    ["Downtown", "owner"],
    ["Airport", "staff"],
  ]);
});

test("before the staff SQL is run, owners still load normally", async () => {
  const { app, w } = await as("owner");
  app.fake.setHandler((t) =>
    t === "memberships"
      ? { error: { message: 'relation "memberships" does not exist' }, data: null }
      : { error: null, data: [{ id: "b1", name: "Downtown", owner_id: "u1" }] },
  );
  const r = await w.loadMyLocations({ id: "u1" });
  assert.equal(r.data.length, 1);
  assert.equal(await w.loadTeam(), false);
  w.TEAM = false;
  assert.match(show(app, "more").textContent, /Run the staff accounts SQL/);
});

test("sign-in claims waiting invites", async () => {
  const { app, w } = await as("owner");
  app.fake.reset();
  app.fake.setHandler((t) =>
    t === "businesses"
      ? { error: null, data: [{ id: "b1", name: "Downtown", owner_id: "u1" }] }
      : { error: null, data: [] },
  );
  w.load = async () => {};
  await w.enter({ id: "u1", email: "owner@test.test" });
  assert.equal(app.fake.calls[0].table, "rpc:accept_invites");
  assert.equal(w.ROLE, "owner");
});

test("inviting: validation, the saved row, and the message to send", async () => {
  const { app, w } = await as("owner");
  show(app, "more");
  const invite = async (email, role = "staff") => {
    app.$("tmail").value = email;
    app.$("trole").value = role;
    await w.inviteMember();
  };
  await invite("not-an-email");
  assert.match(app.$("toast").textContent, /valid email/);
  await invite("OWNER@test.test");
  assert.match(app.$("toast").textContent, /your own email/);
  app.fake.setHandler((t, ops) =>
    t === "memberships" && ops.some((o) => o.op === "insert")
      ? {
          error: null,
          data: Object.assign(
            { id: "m1", user_id: null },
            ops.find((o) => o.op === "insert").args[0],
          ),
        }
      : { error: null, data: [] },
  );
  await invite("  Sam@Example.com ", "manager");
  const row = plain(
    app.fake.calls.find((c) => c.table === "memberships").ops.find((o) => o.op === "insert")
      .args[0],
  );
  assert.deepEqual(row, { business_id: "b1", email: "sam@example.com", role: "manager" });
  assert.match(app.$("view").textContent, /sam@example\.com\s*Invited/);
  assert.match(app.$("tinvite").value, /sign up with sam@example\.com/);
  assert.match(app.$("tinvite").value, /https:\/\/stockwatch\.test\//);
  await invite("sam@example.com");
  assert.match(app.$("toast").textContent, /already on the team/);
});

test("removing a team member deletes their membership", async () => {
  const { app, w } = await as("owner");
  w.TEAM = [{ id: "m1", email: "sam@example.com", role: "staff", user_id: "u2" }];
  show(app, "more").querySelector("[data-t=remove]").click();
  await tick(10);
  const del = app.fake.calls.find(
    (c) => c.table === "memberships" && c.ops.some((o) => o.op === "delete"),
  );
  assert.ok(del);
  assert.equal(w.TEAM.length, 0);
});

test("history says who did it", async () => {
  const { app, w } = await as("owner");
  w.TEAM = [{ id: "m1", email: "sam@example.com", role: "staff", user_id: "u2" }];
  assert.equal(w.whoDid({ created_by: "u1" }), "you");
  assert.equal(w.whoDid({ created_by: "u2" }), "sam");
  assert.equal(w.whoDid({ created_by: "someone-else" }), "");
  assert.equal(w.whoDid({}), "");
  const milk = w.P.find((p) => p.name === "Whole milk");
  w.M.unshift({
    id: "x",
    product_id: milk.id,
    product_name: "Whole milk",
    type: "sold",
    qty: 1,
    value: 4,
    revenue: 6,
    created_at: new Date().toISOString(),
    created_by: "u2",
  });
  w.openProduct(milk.id);
  assert.match(app.$("view").textContent, /by sam/);
});

test("the staff SQL covers every table and keeps owner-only areas owner-only", () => {
  const sql = fs.readFileSync(path.join(root, "supabase/sql/staff-accounts.sql"), "utf8");
  for (const t of [
    "products",
    "batches",
    "movements",
    "menu_items",
    "menu_ingredients",
    "stock_counts",
    "decisions",
  ])
    assert.ok(sql.includes("'" + t + "'"), t + " gets team access");
  assert.match(
    sql,
    /on public\.memberships for all to authenticated\s+using \(public\.sw_is_owner\(business_id\)\)/,
  );
  assert.match(sql, /"owner updates business" on public\.businesses for update/);
  assert.match(sql, /"owner only" on public\.alert_settings/);
  assert.match(sql, /email_confirmed_at/, "invites can only be claimed by a confirmed email");
  assert.match(sql, /managers edit suppliers/);
});
