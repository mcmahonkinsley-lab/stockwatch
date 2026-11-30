// A brand-new company's first days: the getting-started checklist ticking off as they set up,
// hiding it, the Help page, Send feedback (and its database rules on a real Postgres engine).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { root, loadApp, loadSample, show, tick, plain } from "./helpers.mjs";

// A new owner with nothing set up yet.
async function newCompany() {
  const a = await loadApp();
  const w = a.w;
  w.localStorage.clear();
  w.eval(
    'user = { id: "u9", email: "new@test.test" }; biz = { id: "nb", name: "Corner Bakery" }; BIZS = [{ id: "nb", name: "Corner Bakery", role: "owner" }]; ROLE = "owner";' +
      "P = []; B = []; M = []; SU = []; MENU = []; MING = []; DEC = []; ALERTS = false; COUNT = null; TEAM = []; POS = []; PUSHST = null; todayAll = {}; DEMO = false;",
  );
  w.load = async () => w.render();
  w.showApp();
  a.fake.reset();
  return { a, w };
}
const card = (a) => a.$("view").textContent;

test("a new company sees every first step, three at a time, and ticks them off", async () => {
  const { a, w } = await newCompany();
  let t = card(show(a, "today") && a);
  assert.match(t, /Getting started: 0 of 8 done/);
  assert.match(t, /Add your products/);
  assert.match(t, /Count what's on your shelves/);
  assert.doesNotMatch(t, /Invite your team/, "only the next three until See all steps");
  assert.doesNotMatch(t, /All clear/, "no misleading all-clear before there's any stock");

  a.$("view").querySelector("[data-h=all]").click();
  t = card(a);
  for (const s of [
    "Add your suppliers",
    "Set prices or build your menu",
    "Connect Square or log your sales",
    "Get alerts on your phone",
    "Invite your team",
    "Send your first purchase order",
  ])
    assert.ok(t.includes(s), s);

  // Each step jumps to the right page.
  const go = (label) =>
    [...a.$("view").querySelectorAll("[data-a=go]")].find((b) => b.textContent.includes(label));
  assert.equal(go("Add your products").dataset.id, "receive");
  assert.equal(go("Count what's on your shelves").dataset.id, "count");
  assert.equal(go("Add your suppliers").dataset.id, "suppliers");

  // Set up the business step by step.
  w.eval(`
    P = [{ id: "p1", name: "Flour", unit: "kg", category: "Dry goods", sell_price: 0, min_qty: 5 }];
    SU = [{ id: "s1", name: "Mill Co" }];
  `);
  assert.match(card(show(a, "today") && a), /Getting started: 2 of 8 done/);
  w.bizFlag("counted", true);
  w.eval(`
    MENU = [{ id: "m1", name: "Loaf", price: 6 }];
    M = [{ id: "x", product_id: "p1", type: "sold", qty: 1, created_at: new Date().toISOString() }];
    PUSHST = { biz: "nb", status: "on" };
    TEAM = [{ email: "sam@test.test", role: "staff" }];
  `);
  assert.match(card(show(a, "today") && a), /Getting started: 7 of 8 done/);
  w.eval('POS = [{ id: "po", number: 1001, status: "draft", lines: [] }];');
  assert.doesNotMatch(
    card(show(a, "today") && a),
    /Getting started/,
    "gone once everything is done",
  );
});

test("steps whose setup SQL isn't run yet are left out", async () => {
  const { a, w } = await newCompany();
  w.eval("TEAM = false; POS = false;");
  assert.match(card(show(a, "today") && a), /Getting started: 0 of 6 done/);
});

test("Hide keeps the checklist away for this location, and Help is still there", async () => {
  const { a, w } = await newCompany();
  show(a, "today");
  a.$("view").querySelector("[data-h=hide]").click();
  await tick();
  assert.doesNotMatch(card(a), /Getting started/);
  assert.equal(w.bizFlag("gs_hidden"), true);
  w.eval('biz = { id: "other", name: "Second spot" };');
  assert.match(card(show(a, "today") && a), /Getting started/, "other locations still show it");
});

test("staff, managers and the sample café don't see the owner checklist", async () => {
  for (const role of ["staff", "manager"]) {
    const { a, w } = await newCompany();
    w.eval(`ROLE = "${role}";`);
    assert.doesNotMatch(card(show(a, "today") && a), /Getting started/, role);
  }
  const a = await loadApp();
  loadSample(a);
  a.w.eval("DEMO = true;");
  assert.doesNotMatch(card(show(a, "today") && a), /Getting started/, "demo");
});

test("a finished count ticks the count step", async () => {
  const { a, w } = await newCompany();
  w.eval(
    'P = [{ id: "p1", name: "Flour", unit: "kg", category: "Dry goods", area: "Dry storage" }]; COUNT = { step: "review", area: "*", vals: { p1: "3" } };',
  );
  w.refresh = async () => {};
  await w.applyCount();
  assert.equal(w.bizFlag("counted"), true);
  assert.match(card(show(a, "today") && a), /Getting started: 2 of 8 done/);
});

test("Help answers every area and links to privacy; reachable from More and Today", async () => {
  const { a } = await newCompany();
  const v = show(a, "help");
  const t = v.textContent;
  for (const s of [
    "Receiving deliveries",
    "Counting stock",
    "Sales",
    "Ordering",
    "Numbers",
    "Team, locations and alerts",
  ])
    assert.ok(t.includes(s), s);
  assert.ok(v.querySelectorAll("details").length >= 15);
  assert.ok(v.querySelector('a[href="privacy.html"]'));
  assert.ok(show(a, "more").querySelector('[data-a=go][data-id="help"]'));
  assert.ok(show(a, "today").querySelector('[data-a=go][data-id="help"]'));
  for (const role of ["staff", "manager"]) {
    a.w.eval(`ROLE = "${role}";`);
    assert.equal((show(a, "help"), a.w.view), "help", role + " can open Help");
  }
});

test("Send feedback saves the message with the page, version and location", async () => {
  const { a, w } = await newCompany();
  show(a, "help");
  a.$("fbtext").value = "  The count page should remember my area  ";
  a.$("view").querySelector("[data-h=send]").click();
  await tick(10);
  const ins = a.fake.calls.find((c) => c.table === "feedback");
  const row = plain(ins.ops.find((o) => o.op === "insert").args[0]);
  assert.equal(row.message, "The count page should remember my area");
  assert.equal(row.business_id, "nb");
  assert.equal(row.page, "help");
  assert.equal(row.role, "owner");
  assert.ok(row.version);
  assert.equal(a.$("fbtext").value, "", "box cleared");
  assert.match(a.$("fbmsg").textContent, /Thanks/);
});

test("feedback is never lost when the table isn't there yet", async () => {
  const { a } = await newCompany();
  a.fake.setHandler(() => ({
    error: { message: 'relation "public.feedback" does not exist' },
  }));
  show(a, "help");
  a.$("fbtext").value = "Love it";
  a.$("view").querySelector("[data-h=send]").click();
  await tick(10);
  assert.equal(a.$("fbtext").value, "Love it");
  assert.match(a.$("fbmsg").textContent, /feedback\.sql/);
});

test("the sign-in page links to the privacy page, and it exists", async () => {
  const a = await loadApp();
  assert.ok(a.$("auth").querySelector('a[href="privacy.html"]'));
  const p = fs.readFileSync(path.join(root, "privacy.html"), "utf8");
  assert.match(p, /<title>[^<]*Privacy/);
  assert.match(p, /Staff/);
});

// ---------- database rules ----------
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
const db = new PGlite();
await db.exec(read("tests/sql/base-schema.sql"));
await db.exec(read("supabase/sql/feedback.sql"));
await db.exec(read("supabase/sql/feedback.sql")); // safe to run twice
const A = "00000000-0000-0000-0000-0000000000a1",
  X = "00000000-0000-0000-0000-0000000000a2";
await db.exec(`insert into auth.users values ('${A}', 'a@t', now()), ('${X}', 'x@t', now());`);
const as = (who, sql) =>
  db.transaction(async (tx) => {
    await tx.exec(
      who === "anon"
        ? "set local role anon;"
        : `set local role authenticated; select set_config('request.jwt.claim.sub', '${who}', true);`,
    );
    return (await tx.query(sql)).rows;
  });

test("anyone signed in can send feedback, nobody can read or change it from the app", async () => {
  await as(A, `insert into feedback (message, page) values ('Great app', 'help')`);
  const [row] = (await db.query("select user_id, message from feedback")).rows;
  assert.equal(row.user_id, A, "stamped with who sent it");
  await assert.rejects(() => as(A, "select * from feedback"), /permission denied/);
  await assert.rejects(() => as(X, "delete from feedback"), /permission denied/);
  await assert.rejects(
    () => as(X, `insert into feedback (user_id, message) values ('${A}', 'pretending')`),
    /row-level security/,
  );
  await assert.rejects(
    () => as("anon", `insert into feedback (message) values ('hi')`),
    /permission denied/,
  );
  await assert.rejects(
    () => as(A, `insert into feedback (message) values ('')`),
    /check constraint/,
  );
});
