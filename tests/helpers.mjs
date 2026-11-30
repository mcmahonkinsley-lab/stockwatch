// Test harness: loads the real Stockwatch page and scripts into a simulated browser (jsdom),
// with a fake Supabase so tests never touch the real database.
import { JSDOM } from "jsdom";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// A fake Supabase client. Every query is recorded in `calls` as { table, ops: [{ op, args }] }.
// `setHandler(fn)` decides what each query returns: fn(table, ops) -> { error, data }.
export function fakeSupabase() {
  const calls = [];
  let handler = defaultHandler;
  function defaultHandler(table, ops) {
    const single = ops.some((o) => o.op === "single" || o.op === "maybeSingle");
    // Before money-lockdown.sql the sw_load function doesn't exist; tests that need it set a handler.
    if (table === "rpc:sw_load")
      return { error: { message: "Could not find the function public.sw_load" }, data: null };
    if (table.startsWith("rpc:")) return { error: null, data: null };
    if (table.startsWith("fn:")) return { error: null, data: { rows: [] } };
    return { error: null, data: single ? { id: "new-" + calls.length } : [] };
  }
  function query(table) {
    const ops = [];
    const q = new Proxy(
      {},
      {
        get(_t, k) {
          if (k === "then") {
            calls.push({ table, ops });
            const r = handler(table, ops);
            return (res, rej) => Promise.resolve(r).then(res, rej);
          }
          return (...args) => {
            ops.push({ op: k, args });
            return q;
          };
        },
      },
    );
    return q;
  }
  const sb = {
    from: (t) => query(t),
    rpc: (fn, args) => {
      const ops = [{ op: "rpc", args: [args] }];
      calls.push({ table: "rpc:" + fn, ops });
      return Promise.resolve(handler("rpc:" + fn, ops));
    },
    functions: {
      invoke: async (fn, o) => {
        const ops = [{ op: "invoke", args: [o] }];
        calls.push({ table: "fn:" + fn, ops });
        return handler("fn:" + fn, ops);
      },
    },
    auth: {
      getSession: async () => ({ data: { session: null } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
      signInWithPassword: async () => ({ error: { message: "test sign-in disabled" } }),
      signUp: async () => ({ error: { message: "test sign-up disabled" } }),
      signOut: async () => ({}),
      getUser: async () => ({ data: { user: null } }),
      resetPasswordForEmail: async () => ({}),
      updateUser: async () => ({ error: { message: "test" } }),
    },
  };
  return {
    sb,
    calls,
    setHandler(fn) {
      handler = fn || defaultHandler;
    },
    reset() {
      calls.length = 0;
      handler = defaultHandler;
    },
    // Compact list like ["batches.delete", "movements.insert"] for assertions.
    writes() {
      return calls
        .map((c) => {
          const op = c.ops.find((o) =>
            ["insert", "update", "delete", "upsert", "rpc"].includes(o.op),
          );
          return op
            ? c.table.replace(/^rpc:/, "rpc.") + (op.op === "rpc" ? "" : "." + op.op)
            : null;
        })
        .filter(Boolean);
    },
  };
}

// Load index.html and every app script, in the same order the page uses.
export async function loadApp() {
  const page = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const scripts = [...page.matchAll(/<script src="(js\/[^"?]+)/g)].map((m) => m[1]);
  const html = page.replace(/<script[\s\S]*?<\/script>/g, "");
  const dom = new JSDOM(html, {
    url: "https://stockwatch.test/",
    runScripts: "outside-only",
    pretendToBeVisual: true,
  });
  const w = dom.window;
  const fake = fakeSupabase();
  w.supabase = { createClient: () => fake.sb };
  w.scrollTo = () => {};
  w.confirm = () => true;
  w.prompt = () => null;
  w.matchMedia =
    w.matchMedia || (() => ({ matches: false, addListener() {}, removeListener() {} }));
  if (!w.HTMLDialogElement.prototype.showModal) {
    w.HTMLDialogElement.prototype.showModal = function () {
      this.open = true;
    };
    w.HTMLDialogElement.prototype.close = function () {
      this.open = false;
    };
  }
  for (const f of scripts)
    w.eval(fs.readFileSync(path.join(root, f), "utf8") + "\n//# sourceURL=" + f);
  await tick();
  return { w, fake, $: (id) => w.document.getElementById(id), scripts };
}

// Fill the app with the built-in sample café (the same data as the "Try a sample café" demo).
export function loadSample(app) {
  const { w } = app;
  w.demoData();
  w.eval(
    'user = { id: "u1", email: "owner@test.test" }; ALERTS = false; COUNT = null; todayAll = {}; itab = "summary";',
  );
  const areaOf = {
    Dairy: "Walk-in cooler",
    Produce: "Walk-in cooler",
    Meat: "Walk-in cooler",
    Bakery: "Front counter",
  };
  w.P.forEach((p) => {
    p.area = areaOf[p.category] || "Dry storage";
    p.pack_unit = null;
    p.pack_size = null;
  });
  w.showApp();
  app.fake.reset();
  return w;
}

export function show(app, view) {
  app.w.view = view;
  app.w.render();
  return app.$("view");
}

// Objects made inside the test browser compare unequal to plain ones; copy them out first.
export const plain = (x) => JSON.parse(JSON.stringify(x));

export const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
