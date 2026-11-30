/* Stockwatch: "Try the sample café". Loaded only when someone clicks the link on the sign-in page.
   Everything lives in this browser tab: no account, and nothing is ever written to the database. */
var DEMO = false;

function demoData() {
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const now = Date.now(),
    DAY = 864e5;
  const iso = (t) => new Date(t).toISOString();
  const dstr = (n) => {
    const d = new Date(now + n * DAY);
    return (
      d.getFullYear() +
      "-" +
      String(d.getMonth() + 1).padStart(2, "0") +
      "-" +
      String(d.getDate()).padStart(2, "0")
    );
  };
  let id = 0;
  const nid = (p) => p + ++id;

  biz = { id: "b1", name: "Maple Street Café" };
  SU = [
    {
      id: "s1",
      name: "FreshCo Produce",
      lead_days: 1,
      email: "orders@freshco.test",
      phone: "555-0101",
    },
    {
      id: "s2",
      name: "Valley Dairy",
      lead_days: 2,
      email: "sales@valleydairy.test",
      phone: "555-0102",
    },
    { id: "s3", name: "Northside Bakery", lead_days: 1, email: "", phone: "555-0103" },
    { id: "s4", name: "Metro Foodservice", lead_days: 4, email: "rep@metrofs.test", phone: "" },
  ];
  const defs = [
    // name, unit, category, supplier, cost, sell, min, use/day, shelf days
    ["Whole milk", "gal", "Dairy", "s2", 4.25, 0, 6, 3, 10],
    ["Oat milk", "carton", "Dairy", "s4", 3.1, 0, 6, 2.5, 30],
    ["Heavy cream", "qt", "Dairy", "s2", 5.4, 0, 3, 1, 14],
    ["Cheddar cheese", "lb", "Dairy", "s2", 6.99, 0, 3, 0.8, 30],
    ["Butter", "lb", "Dairy", "s2", 4.8, 0, 4, 1.2, 45],
    ["Eggs", "dozen", "Dairy", "s2", 3.5, 0, 6, 2, 21],
    ["Greek yogurt", "qt", "Dairy", "s2", 4.2, 0, 2, 0.6, 14],
    ["Romaine", "case", "Produce", "s1", 18, 0, 1, 0.4, 7],
    ["Avocados", "each", "Produce", "s1", 1.25, 0, 20, 12, 5],
    ["Roma tomatoes", "lb", "Produce", "s1", 1.49, 0, 10, 4, 7],
    ["Yellow onions", "lb", "Produce", "s1", 0.79, 0, 10, 2, 30],
    ["Lemons", "each", "Produce", "s1", 0.45, 0, 20, 6, 20],
    ["Spinach", "lb", "Produce", "s1", 3.2, 0, 3, 1.5, 6],
    ["Blueberries", "pint", "Produce", "s1", 3.75, 0, 6, 3, 6],
    ["Bananas", "lb", "Produce", "s1", 0.59, 0, 8, 4, 6],
    ["Sourdough loaf", "loaf", "Bakery", "s3", 4.5, 0, 6, 4, 3],
    ["Croissant", "each", "Bakery", "s3", 1.1, 3.75, 24, 22, 2],
    ["Blueberry muffin", "each", "Bakery", "s3", 0.95, 3.5, 18, 14, 3],
    ["Bagel", "each", "Bakery", "s3", 0.6, 2.75, 24, 16, 3],
    ["Chicken breast", "lb", "Meat", "s4", 3.99, 0, 10, 5, 4],
    ["Bacon", "lb", "Meat", "s4", 5.25, 0, 5, 2, 14],
    ["Smoked salmon", "lb", "Meat", "s4", 14.5, 0, 2, 0.6, 10],
    ["Espresso beans", "lb", "Beverages", "s4", 11, 0, 10, 4, 60],
    ["Decaf beans", "lb", "Beverages", "s4", 12, 0, 2, 0.5, 60],
    ["Cold brew concentrate", "gal", "Beverages", "s4", 9, 0, 2, 0.8, 14],
    ["Orange juice", "gal", "Beverages", "s2", 7.5, 0, 2, 1, 10],
    ["Bottled water", "bottle", "Beverages", "s4", 0.35, 2, 48, 18, 365],
    ["Sparkling water", "bottle", "Beverages", "s4", 0.6, 2.5, 24, 8, 365],
    ["Chai concentrate", "carton", "Beverages", "s4", 4.6, 0, 3, 1, 30],
    ["Vanilla syrup", "bottle", "Dry goods", "s4", 6.5, 0, 2, 0.3, 180],
    ["Caramel syrup", "bottle", "Dry goods", "s4", 6.5, 0, 2, 0.25, 180],
    ["Sugar", "lb", "Dry goods", "s4", 0.7, 0, 10, 1, 365],
    ["Flour", "lb", "Dry goods", "s4", 0.5, 0, 25, 3, 180],
    ["Granola", "lb", "Dry goods", "s4", 4.1, 0, 3, 0.8, 90],
    ["Olive oil", "L", "Dry goods", "s4", 9.8, 0, 2, 0.3, 365],
    ["To-go cups 12oz", "sleeve", "Other", "s4", 6.2, 0, 4, 1.5, 0],
    ["To-go lids", "sleeve", "Other", "s4", 3.9, 0, 4, 1.5, 0],
    ["Napkins", "case", "Other", "s4", 22, 0, 1, 0.1, 0],
    ["Matcha powder", "oz", "Beverages", "s4", 2.4, 0, 8, 1.5, 120],
    ["Almond butter", "lb", "Dry goods", "s4", 7.9, 0, 2, 0.4, 90],
  ];
  P = [];
  B = [];
  M = [];
  defs.forEach((d, i) => {
    const p = {
      id: "p" + i,
      name: d[0],
      unit: d[1],
      category: d[2],
      supplier_id: d[3],
      min_qty: d[6],
      sell_price: d[5],
    };
    P.push(p);
    const sup = SU.find((s) => s.id === d[3]).name;
    // 6 weeks of history: deliveries every few days, daily usage, occasional waste
    let onHand = d[7] * 5;
    for (let day = 42; day >= 0; day--) {
      const t = now - day * DAY;
      if (day % Math.max(2, Math.round(7 / (1 + d[7] / 4))) === 0) {
        const q = Math.max(1, Math.round(d[7] * (3 + rnd() * 3)));
        const cost = +(d[4] * (day < 10 && i % 9 === 0 ? 1.18 : 1) * (0.97 + rnd() * 0.06)).toFixed(
          2,
        );
        M.push({
          id: nid("m"),
          product_id: p.id,
          product_name: p.name,
          type: "received",
          qty: q,
          value: +(q * cost).toFixed(2),
          reason: sup,
          created_at: iso(t - 6 * 36e5),
        });
        onHand += q;
        if (day <= 12)
          B.push({
            id: nid("bt"),
            product_id: p.id,
            qty: q,
            cost,
            exp: d[8] ? dstr(-day + d[8]) : null,
            supplier: sup,
            received_at: iso(t),
          });
      }
      const use = Math.max(0, Math.round(d[7] * (0.6 + rnd() * 0.8) * 10) / 10);
      if (use > 0) {
        const hour = 7 + Math.floor(rnd() * 8);
        const sold = d[5] > 0;
        M.push({
          id: nid("m"),
          product_id: p.id,
          product_name: p.name,
          type: sold ? "sold" : "used",
          qty: use,
          value: +(use * d[4]).toFixed(2),
          revenue: sold ? +(use * d[5]).toFixed(2) : 0,
          reason: sold ? null : "Prep / other",
          created_at: iso(t - (24 - hour) * 36e5 + Math.floor(rnd() * 36e5)),
        });
        onHand -= use;
      }
      if (d[8] && d[8] <= 7 && rnd() < 0.18) {
        const w = Math.max(1, Math.round(d[7] * rnd() * 1.5));
        M.push({
          id: nid("m"),
          product_id: p.id,
          product_name: p.name,
          type: "wasted",
          qty: w,
          value: +(w * d[4]).toFixed(2),
          reason: pick(["Expired", "Spoiled", "Prep error"]),
          created_at: iso(t - 3 * 36e5),
        });
      }
    }
  });
  // Trim batches so some products are low, some expiring, one out of stock
  B = B.filter((b) => !["p7", "p21"].includes(b.product_id) || rnd() < 0.3);
  B.forEach((b) => {
    b.qty = Math.max(1, Math.round(b.qty * (0.2 + rnd() * 0.6)));
  });
  B.push({
    id: nid("bt"),
    product_id: "p13",
    qty: 4,
    cost: 3.75,
    exp: dstr(-1),
    supplier: "FreshCo Produce",
  });
  B.push({
    id: nid("bt"),
    product_id: "p8",
    qty: 9,
    cost: 1.25,
    exp: dstr(0),
    supplier: "FreshCo Produce",
  });
  B = B.filter((b) => b.product_id !== "p24");
  M.sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
  MENU = [
    { id: "d1", name: "Latte", price: 4.75, sell_price: 4.75 },
    { id: "d2", name: "Avocado toast", price: 9.5, sell_price: 9.5 },
    { id: "d3", name: "Breakfast sandwich", price: 8.25, sell_price: 8.25 },
    { id: "d4", name: "Lox bagel", price: 11, sell_price: 11 },
  ];
  MING = [
    { id: "g1", menu_item_id: "d1", product_id: "p0", qty: 0.08 },
    { id: "g2", menu_item_id: "d1", product_id: "p22", qty: 0.04 },
    { id: "g3", menu_item_id: "d2", product_id: "p15", qty: 0.2 },
    { id: "g4", menu_item_id: "d2", product_id: "p8", qty: 1 },
    { id: "g5", menu_item_id: "d3", product_id: "p18", qty: 1 },
    { id: "g6", menu_item_id: "d3", product_id: "p5", qty: 0.17 },
    { id: "g7", menu_item_id: "d3", product_id: "p20", qty: 0.1 },
    { id: "g8", menu_item_id: "d4", product_id: "p18", qty: 1 },
    { id: "g9", menu_item_id: "d4", product_id: "p21", qty: 0.15 },
  ];
  for (let day = 20; day >= 0; day--)
    MENU.forEach((d, k) => {
      const n = [55, 14, 18, 8][k] + Math.floor(rnd() * 8);
      const cost =
        MING.filter((g) => g.menu_item_id === d.id).reduce(
          (a, g) => a + g.qty * defs[+g.product_id.slice(1)][4],
          0,
        ) * n;
      M.push({
        id: nid("m"),
        product_id: null,
        product_name: d.name,
        type: "sold",
        qty: n,
        value: +cost.toFixed(2),
        revenue: n * d.price,
        menu_item_id: d.id,
        created_at: iso(now - day * DAY - (10 - k) * 36e5),
      });
    });
  M.sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
  DEC = [];
}

function startDemo() {
  DEMO = true;
  var blocked = {
    message:
      "This is the sample café, so changes aren't saved. Create a free account to track your own stock.",
  };
  // Every database call answers "not saved" instead of reaching Supabase.
  var q = new Proxy(function () {}, {
    get: function (t, k) {
      if (k === "then")
        return function (res) {
          return Promise.resolve({ error: blocked, data: null, count: 0 }).then(res);
        };
      return function () {
        return q;
      };
    },
  });
  sb = {
    from: function () {
      return q;
    },
    rpc: function () {
      return q;
    },
    functions: {
      invoke: async function () {
        return { error: blocked, data: null };
      },
    },
    auth: sb.auth,
  };
  load = refresh = async function () {
    render();
  };
  demoData();
  var areaOf = {
    Dairy: "Walk-in cooler",
    Produce: "Walk-in cooler",
    Meat: "Walk-in cooler",
    Bakery: "Front counter",
  };
  P.forEach(function (p) {
    p.area = areaOf[p.category] || "Dry storage";
  });
  user = { id: "demo", email: "sample café (demo)" };
  ALERTS = false;
}
function demoBanner() {
  return DEMO
    ? '<div class="card" style="margin-bottom:14px;border-left:4px solid var(--gold)"><b>You are exploring a sample café.</b> <span class="mut">Nothing you do here is saved.</span><div class="row" style="margin-top:8px"><button class="pri" data-demo="exit">Create my free account</button></div></div>'
    : "";
}
document.addEventListener("click", function (e) {
  if (e.target.closest("[data-demo=exit]")) location.reload();
});
