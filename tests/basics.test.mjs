// Small building blocks: money, units, pack sizes, dates, the built-in text reader.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadApp, loadSample, plain } from "./helpers.mjs";

const app = await loadApp();
const w = app.w;

test("money has commas, two decimals, and a leading minus", () => {
  assert.equal(w.money(8037.79), "$8,037.79");
  assert.equal(w.money(1234567.5), "$1,234,567.50");
  assert.equal(w.money(0), "$0.00");
  assert.equal(w.money(-5), "-$5.00");
  assert.equal(w.money("abc"), "$0.00");
  assert.equal(w.FIN.$(1101.894), "$1,101.89");
});

test("unit spellings and invoice shorthand are normalized", () => {
  const cases = {
    Gallons: "gal",
    gallon: "gal",
    LBS: "lb",
    CS: "case",
    Cases: "case",
    ctn: "carton",
    BTL: "bottle",
    dz: "dozen",
    ea: "each",
    L: "L",
    l: "L",
    Liters: "L",
    PK: "pack",
  };
  for (const [input, expected] of Object.entries(cases))
    assert.equal(w.normUnit(input), expected, input);
  assert.equal(w.normUnit(""), "");
  assert.equal(w.normUnit("Sleeve"), "sleeve");
});

test("pack sizes convert cases to stock units and per-unit cost", () => {
  const water = { unit: "bottle", pack_unit: "case", pack_size: 24 };
  assert.deepEqual(plain(w.packConvert(water, 2, 9.6, "CS")), {
    qty: 48,
    cost: 0.4,
    unit: "bottle",
  });
  assert.deepEqual(plain(w.packConvert(water, 5, 0.4, "bottles")), {
    qty: 5,
    cost: 0.4,
    unit: "bottle",
  });
  assert.equal(w.packConvert(water, 1, 1, "lb"), null, "unrelated unit is refused");
  assert.equal(w.packConvert({ unit: "qt" }, 1, 20, "case"), null, "no pack size set");
  assert.equal(w.packText(water, 48), "2 case");
  assert.equal(w.hasPack({ unit: "lb" }), false);
});

test("today's date is YYYY-MM-DD", () => {
  assert.match(w.ld(), /^\d{4}-\d{2}-\d{2}$/);
});

test("the built-in reader understands typical pasted lists", () => {
  const rows = w.FIN.parseItems("2 cases romaine, 15 lb carrots, milk x8 exp 12/2", "2026-11-29");
  assert.deepEqual(plain(rows.map((r) => [r.name, r.qty, r.unit, r.exp])), [
    ["romaine", 2, "case", ""],
    ["carrots", 15, "lb", ""],
    ["milk", 8, "each", "2026-12-02"],
  ]);
  assert.equal(w.FIN.parseItems("", "2026-11-29").length, 0);
});

test("import summary always reports failures", () => {
  assert.equal(w.importSummary(5, "sale", []), "Recorded 5 sales");
  assert.equal(w.importSummary(1, "sale", []), "Recorded 1 sale");
  assert.equal(
    w.importSummary(5, "sale", ["Latte: No stock available", "Mocha: x"]),
    "Recorded 5 sales. 2 failed: Latte: No stock available (and more)",
  );
});

test("invoice rows are matched to existing products, not duplicated", () => {
  loadSample(app);
  assert.equal(w.matchProduct("Whole Milk 1 Gal").name, "Whole milk");
  assert.equal(w.matchProduct("whole milk").name, "Whole milk");
  assert.equal(w.matchProduct("Heavy Cream 32oz").name, "Heavy cream");
  assert.equal(w.matchProduct("Saffron threads"), null);
  assert.equal(w.matchProduct(""), null);
});

test("estimated expiry uses shelf life, and skips dry goods", () => {
  loadSample(app);
  const inDays = (d) =>
    Math.round((new Date(d + "T12:00:00") - new Date(w.ld() + "T12:00:00")) / 864e5);
  assert.equal(inDays(w.guessExp(null, "Produce")), 7);
  assert.equal(inDays(w.guessExp(null, "Bakery")), 3);
  assert.equal(w.guessExp(null, "Dry goods"), null);
  assert.equal(w.guessExp(null, "Other"), null);
  const milk = w.P.find((p) => p.name === "Whole milk");
  assert.ok(
    inDays(w.guessExp(milk, "Dairy")) > 0,
    "known product gets a future date from its batches",
  );
});
