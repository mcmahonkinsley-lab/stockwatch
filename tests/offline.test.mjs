// Working without signal and automatic error reports: changes saved on the phone and sent later,
// opening from the saved copy, friendly messages, error reports, the service worker, and the
// error-report database rules (real Postgres).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { PGlite } from "@electric-sql/pglite";
import { root, loadApp, loadSample, show, tick, plain } from "./helpers.mjs";

const NET = { message: "TypeError: Failed to fetch" };

// The sample café, signed in, with a switch to cut the connection.
async function app() {
  const a = await loadApp();
  const w = loadSample(a);
  w.localStorage.clear();
  w.eval('BIZS = [{ id: "b1", name: "Downtown", role: "owner" }]; biz = BIZS[0]; ROLE = "owner";');
  let online = true;
  Object.defineProperty(w.navigator, "onLine", { configurable: true, get: () => online });
  const sent = [];
  a.fake.setHandler((t, ops) => {
    if (!online) return { error: NET, data: null };
    if (t.startsWith("rpc:") || ops.some((o) => o.op === "insert"))
      sent.push({ t, ops: plain(ops) });
    if (t === "rpc:take_stock")
      return {
        error: null,
        data: { movement_id: "m-real", taken: ops[0].args[0].p_qty, value: 1 },
      };
    if (t === "rpc:sw_load")
      return {
        error: null,
        data: { products: w.P, batches: w.B, movements: w.M, menu_items: w.MENU },
      };
    return {
      error: null,
      data: ops.some((o) => o.op === "single" || o.op === "maybeSingle") ? { id: "x" } : [],
    };
  });
  // quiet: change the connection without telling the app (so a test can set up replies first)
  const setOnline = (v, quiet) => {
    online = v;
    if (!quiet) w.dispatchEvent(new w.Event(v ? "online" : "offline"));
  };
  wins.push(w);
  return { a, w, sent, setOnline };
}
// Close every test browser at the end, so retry timers don't keep the test run open.
const wins = [];
after(() => wins.forEach((w) => w.close()));
const prodWithStock = (w) => w.P.find((p) => w.tot(p) >= 2);

test("selling and wasting with no signal: saved on the phone, shown at once, sent in order later", async () => {
  const { a, w, sent, setOnline } = await app();
  const p = prodWithStock(w),
    before = w.tot(p);
  setOnline(false);
  await w.take(p, 1, "sold", null, { price: 4 });
  await w.take(p, 1, "wasted", "Dropped");
  assert.equal(w.tot(p), before - 2, "stock goes down straight away");
  assert.equal(w.outboxFor().length, 2);
  assert.ok(w.M[0].pending && w.M[0].type === "wasted");
  assert.match(a.$("netbar").textContent, /No connection/);
  assert.match(a.$("netbar").textContent, /2 waiting to send/);
  assert.equal(sent.length, 0, "nothing reached the server");

  setOnline(true);
  await tick(20);
  const takes = sent.filter((s) => s.t === "rpc:take_stock").map((s) => s.ops[0].args[0]);
  assert.deepEqual(
    takes.map((x) => x.p_type),
    ["sold", "wasted"],
    "sent in the order they happened",
  );
  assert.ok(takes[0].p_created, "history keeps the time it really happened");
  assert.equal(takes[0].p_price, 4);
  assert.equal(w.outboxFor().length, 0);
  assert.doesNotMatch(a.$("netbar").textContent, /waiting|No connection/);
});

test("a request that fails mid-way is saved instead of lost", async () => {
  const { w, sent } = await app();
  const p = prodWithStock(w);
  a_fail: {
    const orig = w.sb.rpc;
    w.sb.rpc = async () => ({ error: NET, data: null });
    await w.take(p, 1, "used", "Prep");
    w.sb.rpc = orig;
  }
  assert.equal(w.outboxFor().length, 1);
  assert.equal(sent.length, 0);
});

test("receiving a known product offline works; a brand-new product says it needs signal", async () => {
  const { w, setOnline, sent } = await app();
  const p = w.P[0],
    before = w.tot(p);
  setOnline(false);
  await w.recv({ name: p.name, qty: 5, unit: p.unit, cost: 2, supplier: "FreshCo" });
  assert.equal(w.tot(p), before + 5);
  assert.equal(w.outboxFor()[0].fn, "receive_stock");
  await assert.rejects(
    () => w.recv({ name: "Dragonfruit", qty: 3, unit: "each", cost: 1 }),
    /No connection\. Dragonfruit is a new product/,
  );
  setOnline(true);
  await tick(20);
  const r = sent.find((s) => s.t === "rpc:receive_stock").ops[0].args[0];
  assert.equal(r.p_product, p.id);
  assert.equal(r.p_qty, 5);
});

test("Undo on an offline change just takes it back off the phone", async () => {
  const { a, w, setOnline } = await app();
  const p = prodWithStock(w),
    before = w.tot(p);
  setOnline(false);
  await w.undoable(
    p,
    () => "Threw away 1",
    () => w.take(p, 1, "wasted", null),
  );
  assert.equal(w.outboxFor().length, 1);
  assert.match(a.$("toast").textContent, /saved on this phone/);
  a.$("undo").click();
  await tick(10);
  assert.equal(w.outboxFor().length, 0);
  assert.equal(w.tot(p), before);
});

test("changes the database refuses are shown, reported, never silently dropped", async () => {
  const { a, w, setOnline } = await app();
  const p = prodWithStock(w);
  setOnline(false);
  await w.take(p, 1, "sold", null);
  setOnline(true, true);
  const reports = [];
  a.fake.setHandler((t, ops) => {
    if (t === "rpc:take_stock") return { error: { message: "permission denied" } };
    if (t === "app_errors") reports.push(plain(ops[0].args[0]));
    return {
      error: null,
      data:
        t === "rpc:sw_load" ? { products: w.P, batches: w.B, movements: w.M, menu_items: [] } : [],
    };
  });
  await w.flushOutbox();
  await tick(10);
  assert.equal(w.outboxFor().length, 0);
  assert.match(a.$("netbar").textContent, /couldn't be recorded/);
  assert.match(a.$("netbar").textContent, /permission denied/);
  assert.ok(reports.flat().some((r) => r.kind === "outbox"));
  a.$("netbar").querySelector("[data-net=clear]").click();
  assert.doesNotMatch(a.$("netbar").textContent, /couldn't be recorded/);
});

test("an expired sign-in keeps changes waiting instead of failing them", async () => {
  const { a, w, setOnline } = await app();
  setOnline(false);
  await w.take(prodWithStock(w), 1, "sold", null);
  setOnline(true, true);
  a.fake.setHandler(() => ({ error: { message: "JWT expired" } }));
  await w.flushOutbox();
  assert.equal(w.outboxFor().length, 1);
});

test("counts, orders and new products explain they need signal instead of 'Failed to fetch'", async () => {
  const { a, w, setOnline } = await app();
  setOnline(false);
  w.COUNT = { step: "review", area: "*", vals: { [w.P[0].id]: "1" } };
  show(a, "count");
  a.$("view").querySelector("[data-c=apply]").click();
  await tick();
  assert.match(a.$("toast").textContent, /Your count is saved on this phone/);
  w.toast("Could not save: TypeError: Failed to fetch");
  assert.match(a.$("toast").textContent, /^No connection\. This needs signal/);
});

test("Stockwatch opens with no signal from the copy saved on this phone", async () => {
  const { w } = await app();
  await w.load(); // saves the copy
  const names = w.P.map((p) => p.name);
  const b = await loadApp();
  wins.push(b.w);
  for (let i = 0; i < w.localStorage.length; i++) {
    const k = w.localStorage.key(i);
    b.w.localStorage.setItem(k, w.localStorage.getItem(k));
  }
  Object.defineProperty(b.w.navigator, "onLine", { configurable: true, get: () => false });
  assert.equal(b.w.openOffline("u1"), true);
  assert.deepEqual(plain(b.w.P.map((p) => p.name)), plain(names));
  assert.equal(b.$("shell").style.display, "block");
  assert.match(b.$("netbar").textContent, /Showing stock as of/);
  assert.equal(b.w.openOffline("someone-else"), false, "never another person's copy");
});

test("signing out removes the copy from the phone", async () => {
  const { w } = await app();
  await w.load();
  assert.ok(w.readSnapshot());
  w.clearSnapshot();
  assert.equal(w.readSnapshot(), null);
  const auth = fs.readFileSync(path.join(root, "js/auth.js"), "utf8");
  assert.match(auth, /SIGNED_OUT[\s\S]{0,80}clearSnapshot\(\)/);
});

test("one network blip doesn't leave the app stuck offline", async () => {
  const { w } = await app();
  w.setOffline(true);
  assert.equal(w.offlineNow(), true);
  w.eval("OFFLINE_AT = Date.now() - 61000;");
  assert.equal(w.offlineNow(), false);
});

test("the sample café never queues or reports anything", async () => {
  const a = await loadApp();
  loadSample(a);
  a.w.startDemo();
  Object.defineProperty(a.w.navigator, "onLine", { configurable: true, get: () => false });
  assert.equal(a.w.offlineNow(), false);
  a.w.reportError("script", "demo problem");
  await a.w.sendErrors();
  assert.equal(a.w.outbox().length, 0);
});

/* ---------- error reports ---------- */
test("errors are reported once each, with page, version and location, never the URL's secrets", async () => {
  const { a, w } = await app();
  const rows = [];
  a.fake.setHandler((t, ops) => {
    if (t === "app_errors") rows.push(...plain(ops[0].args[0]));
    return { error: null, data: [] };
  });
  w.view = "stock";
  w.reportError("script", "x is not defined (views.js:10)", "stack here");
  w.reportError("script", "x is not defined (views.js:10)");
  await tick(10);
  assert.equal(rows.length, 1, "same problem sent once");
  assert.equal(rows[0].page, "stock");
  assert.equal(rows[0].business_id, "b1");
  assert.equal(rows[0].kind, "script");
  assert.ok(rows[0].version && rows[0].happened_at);
  assert.equal(rows[0].path, "/");
  assert.ok(!("at" in rows[0]));
});

test("a page that can't be shown and an error message on screen are both reported", async () => {
  const { a, w } = await app();
  const rows = [];
  a.fake.setHandler((t, ops) => {
    if (t === "app_errors") rows.push(...plain(ops[0].args[0]));
    return { error: null, data: [] };
  });
  w.eval("V_stock = function () { throw new Error('boom'); }; console.error = function () {};");
  show(a, "stock");
  w.toast("Could not save the supplier: duplicate key");
  w.toast("Sold 1 of Milk"); // not an error
  await tick(10);
  assert.ok(rows.some((r) => r.kind === "page" && /boom/.test(r.message)));
  assert.ok(rows.some((r) => r.kind === "shown" && /duplicate key/.test(r.message)));
  assert.ok(!rows.some((r) => /Sold 1/.test(r.message)));
});

test("reports made before sign-in wait on the phone and go once someone signs in", async () => {
  const a = await loadApp();
  const rows = [];
  a.fake.setHandler((t, ops) => {
    if (t === "app_errors") rows.push(...plain(ops[0].args[0]));
    return { error: null, data: [] };
  });
  a.w.reportError("script", "early problem");
  await tick(10);
  assert.equal(rows.length, 0);
  a.w.eval('user = { id: "u1", email: "o@t.t" };');
  await a.w.sendErrors();
  assert.equal(rows.length, 1);
  assert.equal(a.w.errQueue().length, 0);
});

/* ---------- the service worker ---------- */
function loadSW(fetchImpl) {
  const store = new Map(),
    listeners = {};
  const cache = {
    put: async (k, r) => store.set(typeof k === "string" ? k : k.url, r),
    match: async (k, o) => {
      const u = typeof k === "string" ? k : k.url;
      if (store.has(u)) return store.get(u);
      if (o && o.ignoreSearch)
        for (const [key, v] of store) if (key.split("?")[0] === u.split("?")[0]) return v;
      return undefined;
    },
    keys: async () => [...store.keys()].map((url) => ({ url })),
    delete: async (k) => store.delete(k.url),
  };
  const ctx = {
    self: {
      location: { origin: "https://app.test" },
      addEventListener: (n, f) => (listeners[n] = f),
      skipWaiting() {},
      clients: { claim() {} },
      registration: { scope: "https://app.test/" },
    },
    caches: { open: async () => cache },
    fetch: fetchImpl,
    URL,
    Request: class {
      constructor(u) {
        this.url = u;
      }
    },
    setTimeout,
    Promise,
  };
  vm.runInNewContext(fs.readFileSync(path.join(root, "sw.js"), "utf8"), ctx);
  const get = async (url, mode = "no-cors") => {
    let p;
    listeners.fetch({ request: { method: "GET", url, mode }, respondWith: (x) => (p = x) });
    return p ? await p : "not handled";
  };
  return { get, store };
}
const ok = (body) => ({
  ok: true,
  type: "basic",
  body,
  clone() {
    return this;
  },
});

test("service worker: fresh copy when online, saved copy when offline, never Supabase data", async () => {
  let online = true;
  const sw = loadSW(async (req) => {
    if (!online) throw new TypeError("Failed to fetch");
    return ok("v2 of " + req.url);
  });
  assert.equal(
    (await sw.get("https://app.test/js/core.js?v=2")).body,
    "v2 of https://app.test/js/core.js?v=2",
  );
  assert.equal((await sw.get("https://app.test/", "navigate")).body, "v2 of https://app.test/");
  online = false;
  assert.equal(
    (await sw.get("https://app.test/js/core.js?v=2")).body,
    "v2 of https://app.test/js/core.js?v=2",
  );
  assert.equal(
    (await sw.get("https://app.test/?square=done", "navigate")).body,
    "v2 of https://app.test/",
    "the app opens offline",
  );
  assert.equal(
    await sw.get("https://watmifdjgtbavzynbcaa.supabase.co/rest/v1/products"),
    "not handled",
  );
  assert.ok(![...sw.store.keys()].some((k) => k.includes("supabase.co")));
});

test("service worker: only one copy of each file is kept as versions change", async () => {
  const sw = loadSW(async (req) => ok(req.url));
  await sw.get("https://app.test/js/core.js?v=1");
  await sw.get("https://app.test/js/core.js?v=2");
  const keys = [...sw.store.keys()].filter((k) => k.includes("core.js"));
  assert.deepEqual(keys, ["https://app.test/js/core.js?v=2"]);
});

/* ---------- database rules ---------- */
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
const db = new PGlite();
await db.exec(read("tests/sql/base-schema.sql"));
await db.exec(read("supabase/sql/error-reports.sql"));
await db.exec(read("supabase/sql/error-reports.sql")); // safe to run twice
const A = "00000000-0000-0000-0000-0000000000b1";
await db.exec(`insert into auth.users values ('${A}', 'a@t', now());`);
const as = (who, sql) =>
  db.transaction(async (tx) => {
    await tx.exec(
      who === "anon"
        ? "set local role anon;"
        : `set local role authenticated; select set_config('request.jwt.claim.sub', '${who}', true);`,
    );
    return (await tx.query(sql)).rows;
  });

test("error reports: anyone signed in can send, nobody can read them from the app", async () => {
  await as(
    A,
    `insert into app_errors (kind, message, page) values ('script', 'boom', 'today'), ('script', 'boom', 'stock')`,
  );
  const [s] = (await db.query("select times, people from error_summary where message = 'boom'"))
    .rows;
  assert.equal(Number(s.times), 2);
  assert.equal(Number(s.people), 1);
  await assert.rejects(() => as(A, "select * from app_errors"), /permission denied/);
  await assert.rejects(() => as(A, "select * from error_summary"), /permission denied/);
  await assert.rejects(() => as(A, "delete from app_errors"), /permission denied/);
  await assert.rejects(
    () => as("anon", `insert into app_errors (message) values ('x')`),
    /permission denied/,
  );
  await assert.rejects(
    () => as(A, `insert into app_errors (kind, message) values ('hack', 'x')`),
    /check constraint/,
  );
});
