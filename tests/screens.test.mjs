// Every screen renders, with real-looking data and with a brand-new empty business.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadApp, loadSample, show } from "./helpers.mjs";

const app = await loadApp();
const w = app.w;
const SCREENS = [
  "help",
  "today",
  "stock",
  "receive",
  "sales",
  "suppliers",
  "insights",
  "menu",
  "waste",
  "more",
  "count",
];

test("every screen renders with the sample café", () => {
  loadSample(app);
  for (const s of SCREENS) {
    w.COUNT = null;
    const v = show(app, s);
    assert.ok(
      !v.textContent.includes("could not be shown"),
      s + " failed: " + v.textContent.slice(0, 200),
    );
    assert.ok(v.textContent.length > 50, s + " is empty");
  }
});

test("every Decisions tab renders", () => {
  loadSample(app);
  for (const t of ["summary", "todo", "charts", "menu", "history"]) {
    w.itab = t;
    const v = show(app, "insights");
    assert.ok(!v.textContent.includes("could not be shown"), t);
    assert.equal(v.querySelector(".tabs .on").dataset.id, t);
  }
  w.itab = "summary";
  const v = show(app, "insights");
  assert.match(v.textContent, /Top things to act on/);
  assert.match(v.textContent, /Food cost/);
});

test("charts: labeled sales-dollar bars, waste by category, no scatter", () => {
  loadSample(app);
  w.itab = "charts";
  const v = show(app, "insights");
  const titles = [...v.querySelectorAll(".card h3")].map((h) => h.textContent);
  assert.ok(titles.includes("Where your sales dollars go"));
  assert.ok(titles.includes("Waste by category"));
  assert.ok(!titles.includes("Popularity vs margin"));
  assert.ok(!titles.includes("Waste by reason"));
  const dollars = [...v.querySelectorAll(".card")].find((c) =>
    c.textContent.startsWith("Where your sales dollars go"),
  );
  assert.match(dollars.textContent, /Ingredients\s*\d+%/);
  assert.equal(
    dollars.querySelectorAll("svg text").length,
    0,
    "labels are plain text, not drawn in an image",
  );
});

test("a brand-new business sees helpful empty screens", () => {
  w.eval(
    'user = { id: "n", email: "n@test" }; biz = { id: "nb", name: "New Spot" }; P = []; B = []; M = []; SU = []; MENU = []; MING = []; DEC = []; ALERTS = false; COUNT = null;',
  );
  w.showApp();
  for (const s of SCREENS) {
    const v = show(app, s);
    assert.ok(!v.textContent.includes("could not be shown"), s);
  }
  assert.match(show(app, "sales").textContent, /Add your products first/);
  assert.match(show(app, "waste").textContent, /Add your products first/);
  assert.match(show(app, "today").textContent, /Getting started: 0 of \d+ done/);
  assert.match(show(app, "today").textContent, /Add your products/);
});

test("sign-in screen states", () => {
  w.showScreen("signin");
  assert.equal(app.$("auth").style.display, "block");
  assert.equal(app.$("pitch").hidden, false);
  assert.equal(app.$("demolink").hidden, false);
  w.showScreen("business");
  assert.equal(app.$("bform").hidden, false);
  assert.equal(app.$("aform").hidden, true);
  w.showScreen("app");
  assert.equal(app.$("auth").style.display, "none");
  assert.equal(app.$("shell").style.display, "block");
});

test("pressing Enter in email or password presses Sign in", () => {
  let clicks = 0;
  const orig = app.$("si").onclick;
  app.$("si").onclick = () => clicks++;
  for (const id of ["em", "pw"])
    app.$(id).dispatchEvent(new w.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  app.$("si").onclick = orig;
  assert.equal(clicks, 2);
});

test("startup copes with an old cached page missing new elements", async () => {
  const app2 = await loadApp();
  app2.$("demolink").remove();
  app2.w.showScreen("signin"); // must not throw
  assert.equal(app2.$("auth").style.display, "block");
});
