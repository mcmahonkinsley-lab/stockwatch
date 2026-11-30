/* Stockwatch: first-run welcome. Runs right after a new business is created:
   1) what kind of business, 2) pick starter products, 3) choose how to add starting stock. */

var OB = null; // { step: "type" | "products" | "next", type, picked: {name: true}, added }

// "Name|unit|category|storage area"
var STARTERS = {
  cafe: [
    "Whole milk|gal|Dairy|Walk-in cooler",
    "Oat milk|carton|Dairy|Walk-in cooler",
    "Half and half|qt|Dairy|Walk-in cooler",
    "Eggs|dozen|Dairy|Walk-in cooler",
    "Butter|lb|Dairy|Walk-in cooler",
    "Avocados|each|Produce|Walk-in cooler",
    "Espresso beans|lb|Beverages|Dry storage",
    "Decaf beans|lb|Beverages|Dry storage",
    "Chai concentrate|carton|Beverages|Walk-in cooler",
    "Vanilla syrup|bottle|Dry goods|Front counter",
    "Sugar|lb|Dry goods|Dry storage",
    "Croissant|each|Bakery|Front counter",
    "Muffin|each|Bakery|Front counter",
    "Bagel|each|Bakery|Front counter",
    "Sourdough loaf|loaf|Bakery|Dry storage",
    "To-go cups|sleeve|Other|Dry storage",
    "To-go lids|sleeve|Other|Dry storage",
    "Napkins|case|Other|Dry storage",
  ],
  restaurant: [
    "Chicken breast|lb|Meat|Walk-in cooler",
    "Ground beef|lb|Meat|Walk-in cooler",
    "Salmon|lb|Meat|Walk-in cooler",
    "Bacon|lb|Meat|Walk-in cooler",
    "Romaine|case|Produce|Walk-in cooler",
    "Tomatoes|lb|Produce|Walk-in cooler",
    "Lemons|each|Produce|Walk-in cooler",
    "Yellow onions|lb|Produce|Dry storage",
    "Potatoes|lb|Produce|Dry storage",
    "Cheddar cheese|lb|Dairy|Walk-in cooler",
    "Butter|lb|Dairy|Walk-in cooler",
    "Heavy cream|qt|Dairy|Walk-in cooler",
    "Eggs|dozen|Dairy|Walk-in cooler",
    "Flour|lb|Dry goods|Dry storage",
    "Rice|lb|Dry goods|Dry storage",
    "Olive oil|L|Dry goods|Dry storage",
    "Fryer oil|gal|Dry goods|Dry storage",
    "French fries|case|Other|Freezer",
    "To-go boxes|case|Other|Dry storage",
  ],
  bakery: [
    "Flour|lb|Dry goods|Dry storage",
    "Sugar|lb|Dry goods|Dry storage",
    "Brown sugar|lb|Dry goods|Dry storage",
    "Yeast|lb|Dry goods|Dry storage",
    "Baking powder|lb|Dry goods|Dry storage",
    "Vanilla extract|bottle|Dry goods|Dry storage",
    "Chocolate chips|lb|Dry goods|Dry storage",
    "Butter|lb|Dairy|Walk-in cooler",
    "Eggs|dozen|Dairy|Walk-in cooler",
    "Whole milk|gal|Dairy|Walk-in cooler",
    "Heavy cream|qt|Dairy|Walk-in cooler",
    "Cream cheese|lb|Dairy|Walk-in cooler",
    "Blueberries|lb|Produce|Freezer",
    "Bread bags|case|Other|Dry storage",
    "Pastry boxes|case|Other|Dry storage",
  ],
  bar: [
    "Vodka|bottle|Beverages|Bar",
    "Gin|bottle|Beverages|Bar",
    "Tequila|bottle|Beverages|Bar",
    "Whiskey|bottle|Beverages|Bar",
    "Rum|bottle|Beverages|Bar",
    "House red wine|bottle|Beverages|Bar",
    "House white wine|bottle|Beverages|Walk-in cooler",
    "Bottled beer|case|Beverages|Walk-in cooler",
    "Draft beer keg|each|Beverages|Walk-in cooler",
    "Club soda|bottle|Beverages|Bar",
    "Tonic water|bottle|Beverages|Bar",
    "Simple syrup|bottle|Dry goods|Bar",
    "Limes|each|Produce|Walk-in cooler",
    "Lemons|each|Produce|Walk-in cooler",
    "Napkins|case|Other|Dry storage",
  ],
  truck: [
    "Ground beef|lb|Meat|Cooler",
    "Chicken thighs|lb|Meat|Cooler",
    "Burger buns|pack|Bakery|Dry storage",
    "Tortillas|pack|Bakery|Dry storage",
    "Cheese slices|lb|Dairy|Cooler",
    "Lettuce|case|Produce|Cooler",
    "Tomatoes|lb|Produce|Cooler",
    "Onions|lb|Produce|Dry storage",
    "French fries|case|Other|Freezer",
    "Fryer oil|gal|Dry goods|Dry storage",
    "Bottled water|case|Beverages|Dry storage",
    "Canned soda|case|Beverages|Dry storage",
    "To-go boxes|case|Other|Dry storage",
    "Napkins|case|Other|Dry storage",
  ],
  other: [
    "Whole milk|gal|Dairy|Walk-in cooler",
    "Eggs|dozen|Dairy|Walk-in cooler",
    "Butter|lb|Dairy|Walk-in cooler",
    "Bread|loaf|Bakery|Dry storage",
    "Flour|lb|Dry goods|Dry storage",
    "Sugar|lb|Dry goods|Dry storage",
    "Bottled water|case|Beverages|Dry storage",
    "Napkins|case|Other|Dry storage",
  ],
};
var BIZ_TYPES = [
  ["cafe", "Café or coffee shop"],
  ["restaurant", "Restaurant"],
  ["bakery", "Bakery"],
  ["bar", "Bar"],
  ["truck", "Food truck"],
  ["other", "Something else"],
];
function starter(line) {
  var x = line.split("|");
  return { name: x[0], unit: x[1], category: x[2], area: x[3] };
}

function V_welcome() {
  if (!OB) OB = { step: "type", picked: {} };
  var head = function (n, title, sub) {
    return (
      '<div class="mut" style="text-transform:uppercase;letter-spacing:.06em">Step ' +
      n +
      ' of 3</div><h2 style="margin-bottom:4px">' +
      title +
      '</h2><p class="mut" style="margin:0 0 14px">' +
      sub +
      "</p>"
    );
  };
  if (OB.step === "type")
    return (
      head(
        1,
        "Welcome to Stockwatch, " + esc(biz.name),
        "What kind of business is it? We'll suggest products to start with.",
      ) +
      BIZ_TYPES.map(function (t) {
        return (
          '<button class="item" data-o="type" data-id="' +
          t[0] +
          '" style="width:100%;text-align:left"><b>' +
          t[1] +
          "</b><span>→</span></button>"
        );
      }).join("") +
      '<button data-o="skip" style="margin-top:6px">Skip setup</button>'
    );
  if (OB.step === "products") {
    var list = STARTERS[OB.type].map(starter),
      areas = [];
    list.forEach(function (s) {
      if (areas.indexOf(s.area) < 0) areas.push(s.area);
    });
    var n = Object.keys(OB.picked).length;
    return (
      head(
        2,
        "What do you stock?",
        "Untick anything you don't carry. You can add, rename, or remove products any time.",
      ) +
      areas
        .map(function (a) {
          return (
            "<h3>" +
            esc(a) +
            "</h3>" +
            list
              .filter(function (s) {
                return s.area === a;
              })
              .map(function (s) {
                return (
                  '<label class="item" style="cursor:pointer;margin-bottom:6px"><span><b>' +
                  esc(s.name) +
                  '</b> <span class="mut">' +
                  esc(s.unit) +
                  '</span></span><input type="checkbox" class="obpick" data-name="' +
                  esc(s.name) +
                  '" style="width:22px;height:22px"' +
                  (OB.picked[s.name] ? " checked" : "") +
                  "></label>"
                );
              })
              .join("")
          );
        })
        .join("") +
      '<div class="countbar"><button class="pri" data-o="add" id="obadd">' +
      (n ? "Add " + n + " product" + (n === 1 ? "" : "s") : "Continue without products") +
      '</button></div><button data-o="back">Back</button>'
    );
  }
  var card = function (act, id, title, sub) {
    return (
      '<button class="item" data-o="' +
      act +
      '" data-id="' +
      id +
      '" style="width:100%;text-align:left"><span><b>' +
      title +
      '</b><br><span class="mut">' +
      sub +
      "</span></span><span>→</span></button>"
    );
  };
  return (
    head(
      3,
      OB.added ? "Added " + OB.added + " products" : "You're set up",
      "Now add what's on your shelves today. Pick whichever is easiest.",
    ) +
    (P.length
      ? card(
          "go",
          "count",
          "Count what you have now",
          "Walk your shelves and enter amounts. Best for a first setup.",
        )
      : "") +
    card(
      "go",
      "receive",
      "Paste a delivery or invoice",
      "AI turns your text into stock rows with costs and dates.",
    ) +
    card(
      "go",
      "suppliers",
      "Add your suppliers",
      "So Stockwatch can tell you what to order and from whom.",
    ) +
    card("go", "today", "Explore first", "Look around. The Today page lists what's left to set up.")
  );
}
async function obAddProducts() {
  var list = STARTERS[OB.type].map(starter).filter(function (s) {
      return OB.picked[s.name];
    }),
    withArea = areasReady() && "area" in (P[0] || { area: 1 });
  if (!list.length) {
    OB.step = "next";
    return render();
  }
  var rows = list.map(function (s) {
    var r = {
      business_id: biz.id,
      name: s.name,
      unit: s.unit,
      category: s.category,
      min_qty: 0,
      sell_price: 0,
    };
    if (withArea) r.area = s.area;
    return r;
  });
  var res = await sb.from("products").insert(rows);
  if (res.error && withArea && /area/i.test(res.error.message)) {
    // The stock counts SQL has not been run yet: add the products without storage areas.
    rows.forEach(function (r) {
      delete r.area;
    });
    res = await sb.from("products").insert(rows);
  }
  if (res.error) return toast("Could not add products: " + res.error.message);
  OB.added = rows.length;
  OB.step = "next";
  await refresh();
}
$("view").addEventListener("click", async function (e) {
  var t = e.target.closest("[data-o]");
  if (!t) return;
  var o = t.dataset.o,
    id = t.dataset.id;
  if (o === "type") {
    OB.type = id;
    OB.picked = {};
    STARTERS[id].forEach(function (l) {
      OB.picked[starter(l).name] = true;
    });
    OB.step = "products";
  } else if (o === "back") OB.step = "type";
  else if (o === "skip") {
    OB = null;
    view = "today";
  } else if (o === "add") {
    if (busy) return;
    busy = true;
    t.disabled = true;
    t.textContent = "Adding…";
    try {
      await obAddProducts();
    } finally {
      busy = false;
    }
  } else if (o === "go") {
    OB = null;
    if (id === "count") COUNT = { step: "count", area: "*", vals: {}, show: false };
    view = id;
  }
  render();
  scrollTo(0, 0);
});
$("view").addEventListener("change", function (e) {
  if (!e.target.classList.contains("obpick") || !OB) return;
  if (e.target.checked) OB.picked[e.target.dataset.name] = true;
  else delete OB.picked[e.target.dataset.name];
  var n = Object.keys(OB.picked).length;
  $("obadd").textContent = n
    ? "Add " + n + " product" + (n === 1 ? "" : "s")
    : "Continue without products";
});
