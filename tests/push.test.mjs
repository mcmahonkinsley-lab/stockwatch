// Phone alerts: the More-page card on different devices, turning alerts on/off, and preferences.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { loadApp, loadSample, show, tick, plain, root } from "./helpers.mjs";

async function app(opts = {}) {
  const a = await loadApp();
  const w = loadSample(a);
  w.eval(
    'BIZS = [{ id: "b1", name: "Downtown", role: "owner" }]; biz = BIZS[0]; ROLE = "owner"; TEAM = [];',
  );
  if (opts.supported) {
    const sub = {
      endpoint: "https://push.example/abc",
      toJSON: () => ({ endpoint: "https://push.example/abc", keys: { p256dh: "P", auth: "A" } }),
    };
    let current = opts.alreadySubscribed ? sub : null;
    const reg = {
      pushManager: {
        getSubscription: async () => current,
        subscribe: async (o) => {
          a.subscribeOptions = o;
          current = sub;
          return sub;
        },
      },
    };
    Object.defineProperty(w.navigator, "serviceWorker", {
      value: { ready: Promise.resolve(reg) },
      configurable: true,
    });
    w.PushManager = function () {};
    w.Notification = {
      permission: opts.permission || "default",
      requestPermission: async () => opts.answer || "granted",
    };
  }
  w.PUSHST = null;
  return { a, w };
}
const cardText = (a) =>
  [...a.$("view").querySelectorAll(".card")].find((c) => c.textContent.startsWith("Phone alerts"))
    ?.textContent || "";

test("browsers without push get a clear message", async () => {
  const { a } = await app();
  show(a, "more");
  await tick(10);
  assert.match(cardText(a), /can't show alerts|home screen/);
});

test("alerts off: one button to turn them on", async () => {
  const { a } = await app({ supported: true });
  show(a, "more");
  await tick(10);
  assert.match(cardText(a), /Turn on alerts on this phone/);
});

test("blocked by the phone: explains how to allow", async () => {
  const { a } = await app({ supported: true, permission: "denied" });
  show(a, "more");
  await tick(10);
  assert.match(cardText(a), /blocked/);
});

test("turning on asks permission, subscribes with our key, and saves this phone", async () => {
  const { a, w } = await app({ supported: true });
  a.fake.setHandler((t, ops) =>
    t === "push_subscriptions" && ops.some((o) => o.op === "upsert")
      ? {
          error: null,
          data: Object.assign(
            { id: "s1", prefs: { expiry: true, reorder: true, price: false } },
            ops.find((o) => o.op === "upsert").args[0],
          ),
        }
      : { error: null, data: null },
  );
  show(a, "more");
  await tick(10);
  await w.pushOn();
  assert.equal(a.subscribeOptions.userVisibleOnly, true);
  assert.equal(
    a.subscribeOptions.applicationServerKey.length,
    65,
    "the public push key decodes to 65 bytes",
  );
  const up = a.fake.calls.find(
    (c) => c.table === "push_subscriptions" && c.ops.some((o) => o.op === "upsert"),
  ).ops;
  assert.deepEqual(plain(up.find((o) => o.op === "upsert").args[0]), {
    business_id: "b1",
    endpoint: "https://push.example/abc",
    p256dh: "P",
    auth: "A",
  });
  assert.deepEqual(plain(up.find((o) => o.op === "upsert").args[1]), {
    onConflict: "business_id,endpoint",
  });
  const t = cardText(a);
  assert.match(t, /On for Downtown on this phone/);
  assert.match(t, /Stock expired or expiring/);
  assert.match(t, /Supplier price increases/, "owners can choose price alerts");
});

test("saying no to the permission prompt leaves alerts off", async () => {
  const { a, w } = await app({ supported: true, answer: "denied" });
  show(a, "more");
  await tick(10);
  await w.pushOn();
  assert.match(cardText(a), /blocked/);
  assert.ok(!a.fake.calls.some((c) => c.table === "push_subscriptions"));
});

test("an existing subscription shows as on, and staff don't get price alerts", async () => {
  const { a, w } = await app({ supported: true, permission: "granted", alreadySubscribed: true });
  w.ROLE = "staff";
  a.fake.setHandler((t) =>
    t === "push_subscriptions"
      ? { error: null, data: { id: "s1", prefs: { expiry: true, reorder: false } } }
      : { error: null, data: [] },
  );
  show(a, "more");
  await tick(20);
  const t = cardText(a);
  assert.match(t, /On for Downtown/);
  assert.doesNotMatch(t, /price increases/);
});

test("changing a preference and turning off update this phone's row", async () => {
  const { a, w } = await app({ supported: true, permission: "granted", alreadySubscribed: true });
  a.fake.setHandler((t) =>
    t === "push_subscriptions"
      ? { error: null, data: { id: "s1", prefs: { expiry: true, reorder: true } } }
      : { error: null, data: [] },
  );
  show(a, "more");
  await tick(20);
  a.fake.reset();
  await w.pushPref("reorder", false);
  const upd = a.fake.calls.find((c) => c.ops.some((o) => o.op === "update"));
  assert.deepEqual(plain(upd.ops.find((o) => o.op === "update").args[0]), {
    prefs: { expiry: true, reorder: false },
  });
  await w.pushOff();
  assert.ok(
    a.fake.calls.some(
      (c) => c.table === "push_subscriptions" && c.ops.some((o) => o.op === "delete"),
    ),
  );
  assert.match(cardText(a), /Turn on alerts/);
});

test("the test button asks the server for a test alert for this location", async () => {
  const { a, w } = await app({ supported: true, permission: "granted", alreadySubscribed: true });
  a.fake.setHandler((t) =>
    t === "push_subscriptions"
      ? { error: null, data: { id: "s1", prefs: {} } }
      : t.startsWith("fn:")
        ? { error: null, data: { sent: 1 } }
        : { error: null, data: [] },
  );
  show(a, "more");
  await tick(20);
  await w.pushTest();
  const body = a.fake.calls.find((c) => c.table === "fn:morning-digest").ops[0].args[0].body;
  assert.deepEqual(plain(body), { test: true, push: true, business_id: "b1" });
  assert.match(a.$("ptest").textContent, /Sent/);
});

test("the service worker shows alerts and opens the app when tapped", () => {
  const sw = fs.readFileSync(path.join(root, "sw.js"), "utf8");
  assert.match(sw, /addEventListener\("push"/);
  assert.match(sw, /showNotification/);
  assert.match(sw, /addEventListener\("notificationclick"/);
  assert.doesNotMatch(sw, /caches\./, "the service worker never stores copies of the site");
});
