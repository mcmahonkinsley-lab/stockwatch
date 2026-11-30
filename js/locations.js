/* Stockwatch: multiple locations. Each location is its own business row (own stock, suppliers,
   counts, sales and morning email), all owned by the same login. This file adds the switcher,
   adding/renaming locations (optionally copying products, suppliers and menu), and an
   "All locations" comparison screen. */

function lastBizId() {
  try {
    return user ? localStorage.getItem("sw_biz_" + user.id) : null;
  } catch (e) {
    return null;
  }
}
function rememberBiz(id) {
  try {
    if (user) localStorage.setItem("sw_biz_" + user.id, id);
  } catch (e) {}
}

// Shown above every screen once there is more than one location.
function locationBar() {
  if (typeof DEMO !== "undefined" && DEMO) return "";
  if (!biz || BIZS.length < 2) return "";
  return (
    '<div class="locbar"><label class="row" style="margin:0;font-weight:600"><span class="mut">Location</span>' +
    '<select id="locsel" style="width:auto">' +
    BIZS.map(function (b) {
      return (
        '<option value="' +
        b.id +
        '"' +
        (b.id === biz.id && view !== "alllocs" ? " selected" : "") +
        ">" +
        esc(b.name) +
        "</option>"
      );
    }).join("") +
    (BIZS.some(function (b) {
      return b.role === "owner";
    })
      ? '<option value="__all"' +
        (view === "alllocs" ? " selected" : "") +
        '>All locations</option><option value="__add">+ Add location</option>'
      : "") +
    "</select></label></div>"
  );
}

async function switchBiz(id) {
  var b = BIZS.find(function (x) {
    return x.id === id;
  });
  if (!b) return;
  biz = b;
  ROLE = b.role || "owner";
  rememberBiz(b.id);
  // Screen state belongs to the old location.
  COUNT = null;
  PID = null;
  OB = null;
  todayAll = {};
  q = "";
  cat = "All";
  stockSupplier = "All";
  view = "today";
  P = [];
  B = [];
  M = [];
  $("view").innerHTML = '<p class="mut">Loading ' + esc(b.name) + "…</p>";
  scrollTo(0, 0);
  await load();
}

// Copy products (with areas, packs, minimums, prices), suppliers and menu recipes from one location to another.
// Stock amounts are not copied: every location counts its own.
async function copyLocationSetup(fromId, toId) {
  var get = function (t) {
    return sb.from(t).select("*").eq("business_id", fromId);
  };
  // Products and menu (with their prices) come through stockData, like the rest of the app.
  var sd = await stockData(fromId, new Date().toISOString());
  if (sd.error) throw new Error(sd.error.message);
  var r = await Promise.all([
    get("suppliers"),
    { data: sd.products },
    { data: sd.menu_items || [] },
    get("menu_ingredients"),
  ]);
  if (r[0].error || r[1].error) throw new Error((r[0].error || r[1].error).message);
  var supMap = {},
    prodMap = {},
    copied = { suppliers: 0, products: 0, menu: 0 };
  for (var s of r[0].data) {
    var ns = await sb
      .from("suppliers")
      .insert({
        business_id: toId,
        name: s.name,
        email: s.email,
        phone: s.phone,
        lead_days: s.lead_days,
        notes: s.notes,
      })
      .select("id")
      .single();
    if (!ns.error) {
      supMap[s.id] = ns.data.id;
      copied.suppliers++;
    }
  }
  if (r[1].data.length) {
    var rows = r[1].data.map(function (p) {
      var row = {
        business_id: toId,
        name: p.name,
        category: p.category,
        unit: p.unit,
        min_qty: p.min_qty || 0,
        sell_price: p.sell_price || 0,
        supplier_id: supMap[p.supplier_id] || null,
      };
      ["area", "pack_unit", "pack_size"].forEach(function (k) {
        if (k in p) row[k] = p[k];
      });
      return row;
    });
    var np = await sb.from("products").insert(rows).select("id,name");
    if (np.error) throw new Error("Could not copy products: " + np.error.message);
    r[1].data.forEach(function (p) {
      var m = np.data.find(function (x) {
        return x.name === p.name;
      });
      if (m) prodMap[p.id] = m.id;
    });
    copied.products = np.data.length;
  }
  if (!r[2].error && r[2].data.length) {
    for (var d of r[2].data) {
      var nd = await sb
        .from("menu_items")
        .insert({ business_id: toId, name: d.name, price: d.price })
        .select("id")
        .single();
      if (nd.error) continue;
      var ing = (r[3].data || [])
        .filter(function (g) {
          return g.menu_item_id === d.id && prodMap[g.product_id];
        })
        .map(function (g) {
          return {
            business_id: toId,
            menu_item_id: nd.data.id,
            product_id: prodMap[g.product_id],
            qty: g.qty,
          };
        });
      if (ing.length) await sb.from("menu_ingredients").insert(ing);
      copied.menu++;
    }
  }
  return copied;
}

function addLocation() {
  var names = BIZS.map(function (b) {
    return b.name;
  });
  ask(
    "Add a location",
    [
      { k: "name", l: "Location name, e.g. Maple Street Café Downtown" },
      {
        k: "copy",
        l: "Copy products, suppliers and menu from",
        options: names.concat(["Start empty"]),
        v: biz ? biz.name : names[0],
      },
    ],
    async function (o) {
      var name = (o.name || "").trim();
      if (!name) return toast("Enter a name for the location.");
      if (
        BIZS.some(function (b) {
          return b.name.toLowerCase() === name.toLowerCase();
        })
      )
        return toast("You already have a location called " + name + ".");
      var r = await sb
        .from("businesses")
        .insert({ owner_id: user.id, name: name })
        .select("id,name")
        .single();
      if (r.error) return toast("Could not add the location: " + r.error.message);
      BIZS.push(r.data);
      BIZS.sort(function (a, b) {
        return a.name.localeCompare(b.name);
      });
      var from = BIZS.find(function (b) {
          return b.name === o.copy;
        }),
        note = "";
      if (from && from.id !== r.data.id) {
        toast("Copying products and suppliers…");
        try {
          var c = await copyLocationSetup(from.id, r.data.id);
          note =
            " with " +
            c.products +
            " products, " +
            c.suppliers +
            " suppliers and " +
            c.menu +
            " menu items";
        } catch (e) {
          note = ". Copying stopped early: " + e.message;
        }
      }
      await switchBiz(r.data.id);
      toast("Added " + name + note + ". Count its stock to get started.");
    },
    "Add location",
  );
}

function renameLocation(id) {
  var b = BIZS.find(function (x) {
    return x.id === id;
  });
  if (!b) return;
  ask("Rename location", [{ k: "name", l: "Name", v: b.name }], async function (o) {
    var name = (o.name || "").trim();
    if (!name) return toast("Enter a name.");
    var r = await sb.from("businesses").update({ name: name }).eq("id", id);
    if (r.error) return toast(r.error.message);
    b.name = name;
    if (biz && biz.id === id) biz.name = name;
    render();
    toast("Renamed to " + name);
  });
}

// Card on the More page.
function locationsCard() {
  if ((typeof DEMO !== "undefined" && DEMO) || ROLE !== "owner") return "";
  return (
    '<div class="card" style="margin-top:12px"><b>Locations</b><p class="mut" style="margin:2px 0 8px">' +
    (BIZS.length > 1
      ? "Each location tracks its own stock, suppliers, counts, sales and morning email."
      : "Run more than one store? Add each location to track it separately.") +
    "</p>" +
    BIZS.map(function (b) {
      return (
        '<div class="row sp" style="margin-bottom:6px"><span>' +
        esc(b.name) +
        (b.id === biz.id ? ' <span class="tag">Open now</span>' : "") +
        '</span><span class="row">' +
        (b.id !== biz.id ? '<button data-l="open" data-id="' + b.id + '">Open</button>' : "") +
        '<button data-l="rename" data-id="' +
        b.id +
        '">Rename</button></span></div>'
      );
    }).join("") +
    '<div class="row" style="margin-top:8px"><button data-l="add">Add location</button>' +
    (BIZS.length > 1 ? '<button data-l="all">Compare all locations</button>' : "") +
    "</div></div>"
  );
}

/* ---------- All locations ---------- */
var ALLLOC = null; // { loading, rows, error }

async function loadAllLocations() {
  ALLLOC = { loading: true };
  render();
  var since = new Date(Date.now() - 30 * 864e5).toISOString();
  try {
    var rows = await Promise.all(
      BIZS.filter(function (b) {
        return b.role === "owner";
      }).map(async function (b) {
        var sd = await stockData(b.id, since);
        if (sd.error) throw new Error(sd.error.message);
        return locationStats(
          b,
          sd.products,
          sd.batches,
          sd.movements.filter(function (m) {
            return m.type === "sold" || m.type === "wasted";
          }),
        );
      }),
    );
    ALLLOC = { rows: rows };
  } catch (e) {
    ALLLOC = { error: e.message };
  }
  if (view === "alllocs") render();
}

// Pure numbers for one location (also used by the tests).
function locationStats(b, prods, batches, moves) {
  var onHand = {},
    value = 0,
    urgent = 0;
  batches.forEach(function (x) {
    onHand[x.product_id] = (onHand[x.product_id] || 0) + +x.qty;
    value += x.qty * (+x.cost || 0);
    if (x.exp && dl(x.exp) <= 1) urgent++;
  });
  var low = prods.filter(function (p) {
      return +p.min_qty > 0 && (onHand[p.id] || 0) <= +p.min_qty;
    }).length,
    rev = 0,
    cogs = 0,
    waste = 0;
  moves.forEach(function (m) {
    if (m.type === "sold") {
      rev += +m.revenue || 0;
      cogs += +m.value || 0;
    } else if (m.type === "wasted") waste += +m.value || 0;
  });
  return {
    biz: b,
    products: prods.length,
    value: value,
    urgent: urgent,
    low: low,
    revenue: rev,
    foodCost: rev ? cogs / rev : null,
    waste: waste,
  };
}

function V_alllocs() {
  var h =
    '<h2 style="margin-bottom:4px">All locations</h2><p class="mut" style="margin:0 0 14px">Last 30 days. Tap a location to open it.</p>';
  if (!ALLLOC || (!ALLLOC.rows && !ALLLOC.loading && !ALLLOC.error)) {
    setTimeout(loadAllLocations, 0);
    return h + '<p class="mut">Loading…</p>';
  }
  if (ALLLOC.loading) return h + '<p class="mut">Loading every location…</p>';
  if (ALLLOC.error)
    return (
      h +
      '<div class="card" style="border-left:4px solid var(--red)">Could not load: ' +
      esc(ALLLOC.error) +
      "</div>"
    );
  var rows = ALLLOC.rows,
    sum = function (k) {
      return rows.reduce(function (a, r) {
        return a + (r[k] || 0);
      }, 0);
    };
  h +=
    '<div class="grid" style="margin-bottom:14px">' +
    stat(money(sum("revenue")), "Revenue, all locations") +
    stat(money(sum("waste")), "Waste, all locations", sum("waste") ? "var(--red)" : "") +
    stat(money(sum("value")), "Stock on hand, all locations") +
    stat(
      sum("urgent"),
      "Batches expired or expiring by tomorrow",
      sum("urgent") ? "var(--red)" : "",
    ) +
    "</div>";
  return (
    h +
    rows
      .map(function (r) {
        return (
          '<button class="item prow" data-l="open" data-id="' +
          r.biz.id +
          '"><span class="prow-name"><b>' +
          esc(r.biz.name) +
          '</b><br><span class="mut">' +
          r.products +
          " products · " +
          money(r.value) +
          " in stock · revenue " +
          money(r.revenue) +
          (r.foodCost !== null ? " · food cost " + Math.round(r.foodCost * 100) + "%" : "") +
          '</span></span><span class="row" style="justify-content:flex-end">' +
          (r.urgent ? '<span class="tag r">' + r.urgent + " expiring</span>" : "") +
          (r.low ? '<span class="tag g">' + r.low + " low</span>" : "") +
          (r.waste ? '<span class="tag r">' + money(r.waste) + " waste</span>" : "") +
          (!r.urgent && !r.low && !r.waste ? '<span class="tag">All clear</span>' : "") +
          "</span></button>"
        );
      })
      .join("")
  );
}

/* ---------- events ---------- */
$("view").addEventListener("change", function (e) {
  if (e.target.id !== "locsel") return;
  var v = e.target.value;
  if (v === "__add") {
    e.target.value = view === "alllocs" ? "__all" : biz.id;
    return addLocation();
  }
  if (v === "__all") {
    ALLLOC = null;
    view = "alllocs";
    return render();
  }
  switchBiz(v);
});
$("view").addEventListener("click", function (e) {
  var t = e.target.closest("[data-l]");
  if (!t) return;
  var a = t.dataset.l,
    id = t.dataset.id;
  if (a === "open") switchBiz(id);
  else if (a === "rename") renameLocation(id);
  else if (a === "add") addLocation();
  else if (a === "all") {
    ALLLOC = null;
    view = "alllocs";
    render();
  }
});
