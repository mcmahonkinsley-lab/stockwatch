import { test } from "node:test";
import assert from "node:assert/strict";
import { loadApp, loadSample, show } from "./helpers.mjs";

test("the app loads in the test browser", async () => {
  const app = await loadApp();
  assert.ok(app.scripts.length >= 10, "index.html lists the app scripts");
  assert.equal(typeof app.w.render, "function");
  assert.equal(app.$("auth").style.display, "block", "signed-out visitors see the sign-in screen");
  assert.equal(app.$("boot").style.display, "none", "the Loading screen is hidden");
});

test("sample café data loads", async () => {
  const app = await loadApp();
  const w = loadSample(app);
  assert.equal(w.P.length, 40);
  assert.ok(w.M.length > 1000);
  const v = show(app, "today");
  assert.match(v.textContent, /Today/);
});
