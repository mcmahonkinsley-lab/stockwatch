/* Stockwatch: loading and saving data, AI import, CSV parsing */
/* ---------- data ---------- */
async function allMoves(bizId) {
  var out = [],
    from = 0;
  for (var i = 0; i < 20; i++) {
    var r = await sb
      .from("movements")
      .select("*")
      .eq("business_id", bizId || biz.id)
      .order("created_at", { ascending: false })
      .order("id", { ascending: true })
      .range(from, from + 999);
    if (r.error) return r;
    out = out.concat(r.data);
    if (r.data.length < 1000) break;
    from += 1000;
  }
  return { data: out };
}
// Products, batches, history and menu for a location. After money-lockdown.sql, these come from the
// sw_load function, which leaves out the money each role may not see (staff get no costs, prices or
// revenue). Before that SQL is run, the tables are read directly as before.
// Resolves to { products, batches, movements, menu_items } or { error }.
async function stockData(bizId, since) {
  var r = await sb.rpc("sw_load", { b: bizId, since: since || null });
  if (!r.error && r.data && Array.isArray(r.data.products)) return r.data;
  if (r.error && !RPCMISSING.test(r.error.message || "")) return { error: r.error };
  var f = function (t) {
      return sb.from(t).select("*").eq("business_id", bizId);
    },
    moves = since
      ? sb.from("movements").select("*").eq("business_id", bizId).gte("created_at", since)
      : allMoves(bizId),
    x = await Promise.all([f("products"), f("batches"), moves, f("menu_items")]),
    e = x.slice(0, 3).find(function (y) {
      return y.error;
    });
  if (e) return { error: e.error };
  return {
    products: x[0].data,
    batches: x[1].data,
    movements: x[2].data,
    menu_items: x[3].error ? null : x[3].data,
  };
}
async function load() {
  var f = function (t) {
    return sb.from(t).select("*").eq("business_id", biz.id);
  };
  SOFTFAIL = [];
  var soft = function (q, n) {
    return q.then(function (x) {
      if (x.error) {
        SOFTFAIL.push(n);
        return { data: [] };
      }
      return x;
    });
  };
  // Changes saved while offline go first, so what loads already includes them (js/offline.js).
  if (outboxFor().length && navigator.onLine !== false) await flushOutbox(true);
  var sd = await stockData(biz.id, null);
  if (sd.error && isNetErr(sd.error)) {
    // No signal: keep what's on screen, or the copy saved on this phone.
    setOffline(true);
    var snap = readSnapshot();
    if (!P.length && snap && snap.biz === biz.id) useSnapshot(user && user.id);
    render();
    return;
  }
  if (sd.error) return toast("Could not load: " + sd.error.message);
  setOffline(false);
  SNAP_AT = null;
  if (!sd.menu_items) SOFTFAIL.push("menu_items");
  var r = await Promise.all([
    { data: sd.products },
    { data: sd.batches },
    { data: sd.movements },
    f("suppliers"),
    { data: sd.menu_items || [] },
    soft(f("menu_ingredients"), "menu_ingredients"),
    ROLE === "owner" ? soft(f("decisions"), "decisions") : { data: [] },
    sb
      .from("alert_settings")
      .select("*")
      .eq("business_id", biz.id)
      .maybeSingle()
      .then(function (x) {
        return x.error ? { data: false } : x;
      }),
  ]);
  var e = r.find(function (x) {
    return x.error;
  });
  if (e) {
    toast("Could not load: " + e.error.message);
    return;
  }
  P = r[0].data;
  B = r[1].data;
  M = r[2].data;
  SU = r[3].data;
  MENU = r[4].data.map(function (d) {
    return Object.assign({ sell_price: +d.price || 0 }, d);
  });
  MING = r[5].data;
  DEC = r[6].data;
  ALERTS = r[7].data;
  if (ALERTS === null && ROLE === "owner") {
    // First visit since morning emails launched: create default settings in the user's time zone.
    var ins = await sb
      .from("alert_settings")
      .insert({ business_id: biz.id, timezone: browserTz() })
      .select()
      .single();
    ALERTS = ins.error ? false : ins.data;
  }
  if (ROLE !== "owner") ALERTS = null; // morning email settings are the owner's
  TEAM = await loadTeam();
  POS = await loadPOs();
  render();
  saveSnapshot();
}
// Quick refresh after a single action (Sold 1, Throw away, receive, edits). Re-reads the small
// tables but only the newest history, instead of the full history that load() downloads.
// Anything that backdates history (imports, a past date) or deletes history (undo) uses load().
async function refresh() {
  if (!biz) return;
  if (offlineNow()) return render(); // the change is already on screen and waiting to send
  if (!M.length) return load();
  var newest = 0;
  for (var i = 0; i < M.length; i++) {
    var t = new Date(M[i].created_at).getTime();
    if (t > newest) newest = t;
  }
  var since = new Date(Math.min(newest, Date.now()) - 15 * 60000).toISOString(),
    f = function (t) {
      return sb.from(t).select("*").eq("business_id", biz.id);
    },
    soft = function (q) {
      return q.then(function (x) {
        return x.error ? { data: null } : x;
      });
    };
  var sd = await stockData(biz.id, since);
  if (sd.error) return load();
  var r = await Promise.all([
    { data: sd.products },
    { data: sd.batches },
    f("suppliers"),
    { data: sd.movements },
    { data: sd.menu_items },
    soft(f("menu_ingredients")),
    ROLE === "owner" ? soft(f("decisions")) : { data: null },
  ]);
  var e = r.find(function (x) {
    return x.error;
  });
  if (e) return load();
  P = r[0].data;
  B = r[1].data;
  SU = r[2].data;
  var byId = {};
  M.forEach(function (m) {
    byId[m.id] = m;
  });
  r[3].data.forEach(function (m) {
    byId[m.id] = m;
  });
  M = Object.keys(byId)
    .map(function (k) {
      return byId[k];
    })
    .sort(function (a, b) {
      return new Date(b.created_at) - new Date(a.created_at);
    });
  if (r[4].data)
    MENU = r[4].data.map(function (d) {
      return Object.assign({ sell_price: +d.price || 0 }, d);
    });
  if (r[5].data) MING = r[5].data;
  if (r[6].data) DEC = r[6].data;
  render();
  saveSnapshot();
}
// After an action: a quick refresh, or a full load when history was written with a past date.
function reload(x) {
  return x && x.created_at ? load() : refresh();
}
function mv(p, type, qty, value, reason, x) {
  var row = Object.assign(
    {
      business_id: biz.id,
      product_id: p.id,
      product_name: p.name,
      type: type,
      qty: qty,
      value: value,
      reason: reason || null,
    },
    x || {},
  );
  // Staff can't see costs or prices, so they send none and the database fills them in
  // (money-lockdown.sql). A sale price they typed themselves is kept.
  if (!can("costs")) {
    row.value = null;
    if (!(+row.revenue > 0)) row.revenue = null;
  }
  if (!isFinite(+row.value)) row.value = null;
  if (offlineNow()) return Promise.resolve(mvOffline(row));
  return sb
    .from("movements")
    .insert(row)
    .select("id")
    .single()
    .then(function (r) {
      return r && r.error && isNetErr(r.error) ? mvOffline(row) : r;
    });
}
async function logSale(p, qty, type, x, deduct) {
  if (deduct) return take(p, qty, type, null, x);
  var ex = Object.assign({}, x),
    pc = ex.price,
    nl = ex.noload;
  delete ex.price;
  delete ex.noload;
  if (type === "sold") ex.revenue = (pc || 0) * qty;
  histErr(await mv(p, type, qty, qty * ucost(p), null, ex));
  if (!nl) await reload(ex);
}
var RPCMISSING = /could not find the function|PGRST202|schema cache/i;
function histErr(m) {
  if (m && m.error)
    throw new Error(
      "Stock changed, but the history entry failed to save (" +
        m.error.message +
        "). Reload and check this product.",
    );
  return m;
}
async function take(p, qty, type, reason, x) {
  var ex = Object.assign({}, x || {}),
    nl = ex.noload,
    price = ex.price;
  var args = {
    p_product: p.id,
    p_qty: qty,
    p_type: type,
    p_reason: reason || null,
    p_price: price || 0,
    p_created: ex.created_at || null,
    p_menu_item: ex.menu_item_id || null,
  };
  take.queued = null;
  var rp = offlineNow() ? null : await sb.rpc("take_stock", args);
  if (!rp || (rp.error && isNetErr(rp.error))) {
    // No signal: saved on this phone and sent later (js/offline.js).
    takeOffline(p, qty, type, reason, args);
    if (!nl) render();
    return;
  }
  if (!rp.error) {
    var o = rp.data || {};
    take.last = o.movement_id || null;
    take.val = +o.value || 0;
    if (take.ids && o.movement_id) take.ids.push(o.movement_id);
    if (+o.taken < qty) toast("Only " + num(+o.taken) + " " + p.unit + " were in stock.");
    if (!nl) await reload(ex);
    return;
  }
  if (!RPCMISSING.test(rp.error.message || "")) throw new Error(rp.error.message);
  return takeLegacy(p, qty, type, reason, x);
}
async function takeLegacy(p, qty, type, reason, x) {
  var left = qty,
    val = 0;
  for (var b of bs(p)) {
    if (left <= 0) break;
    var t = Math.min(left, +b.qty);
    val += t * (+b.cost || 0);
    left -= t;
    var r =
      t >= +b.qty
        ? await sb.from("batches").delete().eq("id", b.id)
        : await sb
            .from("batches")
            .update({ qty: num(+b.qty - t) })
            .eq("id", b.id);
    if (r.error) throw new Error(r.error.message);
    if (t >= +b.qty)
      B = B.filter(function (z) {
        return z.id !== b.id;
      });
    else b.qty = num(+b.qty - t);
  }
  var ex = Object.assign({}, x || {}),
    nl = ex.noload;
  delete ex.noload;
  if (ex.price != null) {
    ex.revenue = ex.price * (qty - left);
    delete ex.price;
  }
  take.last = null;
  take.val = val;
  if (qty - left > 0) {
    var mr = histErr(await mv(p, type, qty - left, val, reason, ex));
    take.last = mr.data && mr.data.id;
    if (take.ids && mr.data) take.ids.push(mr.data.id);
  }
  if (left > 0) toast("Only " + num(qty - left) + " " + p.unit + " were in stock.");
  if (!nl) await reload(ex);
}
async function recv(o) {
  o.unit = normUnit(o.unit);
  if (offlineNow()) return recvNoSignal(o);
  var pre = P.find(function (x) {
    return x.name.toLowerCase() === o.name.toLowerCase();
  });
  if (pre && o.unit && pre.unit && o.unit.toLowerCase() !== normUnit(pre.unit).toLowerCase()) {
    // A pack size typed in the import review ("1 case = 24 bottle") is saved on the product first.
    if (o.pack > 0) {
      var sp = await sb
        .from("products")
        .update({ pack_unit: o.unit, pack_size: o.pack })
        .eq("id", pre.id);
      if (sp.error) throw new Error("Could not save the pack size: " + sp.error.message);
      pre.pack_unit = o.unit;
      pre.pack_size = o.pack;
    }
    var conv = packConvert(pre, o.qty, o.cost, o.unit);
    if (!conv)
      throw new Error(
        pre.name +
          " is counted in " +
          pre.unit +
          ", not " +
          o.unit +
          ". Enter the delivery in " +
          pre.unit +
          ". If it came by the " +
          o.unit +
          ", open the product, tap Edit and set how many " +
          pre.unit +
          " are in one " +
          o.unit +
          ".",
      );
    o.qty = conv.qty;
    o.cost = conv.cost;
    o.unit = conv.unit;
  }
  if (o.supplier && o.supplier.trim() && !sid(o.supplier)) {
    var rs = await sb
      .from("suppliers")
      .insert({ business_id: biz.id, name: o.supplier.trim() })
      .select()
      .single();
    if (!rs.error) SU.push(rs.data);
  }
  var p = P.find(function (x) {
    return x.name.toLowerCase() === o.name.toLowerCase();
  });
  if (!p) {
    var newP = {
      business_id: biz.id,
      name: o.name,
      category: o.category || "Other",
      unit: o.unit || "each",
      min_qty: o.min || 0,
      sell_price: o.sell || 0,
      supplier_id: sid(o.supplier),
    };
    // Only the id comes back: after the money lockdown nobody reads sell_price directly.
    var r = await sb.from("products").insert(newP).select("id").single();
    if (r.error) throw r.error;
    p = Object.assign(newP, { id: r.data.id });
    P.push(p);
  } else {
    var u = {};
    if (o.min > 0) u.min_qty = o.min;
    if (o.sell > 0) u.sell_price = o.sell;
    if (!p.supplier_id && sid(o.supplier)) u.supplier_id = sid(o.supplier);
    if (o.category) u.category = o.category;
    if (Object.keys(u).length) {
      await sb.from("products").update(u).eq("id", p.id);
    }
  }
  var rr = await sb.rpc("receive_stock", {
    p_product: p.id,
    p_qty: o.qty,
    p_cost: o.cost || 0,
    p_exp: o.exp || null,
    p_supplier: o.supplier || null,
  });
  if (rr.error && isNetErr(rr.error)) {
    setOffline(true);
    return recvOffline(p, o);
  }
  if (rr.error) {
    if (!RPCMISSING.test(rr.error.message || "")) throw new Error(rr.error.message);
    var r2 = await sb.from("batches").insert({
      business_id: biz.id,
      product_id: p.id,
      qty: o.qty,
      cost: o.cost || 0,
      exp: o.exp || null,
      supplier: o.supplier || null,
    });
    if (r2.error) throw new Error(r2.error.message);
    histErr(await mv(p, "received", o.qty, o.qty * (o.cost || 0), o.supplier));
  }
}
// Receiving with no signal: fine for products already stocked; a new product needs the database.
function recvNoSignal(o) {
  var p = P.find(function (x) {
    return x.name.toLowerCase() === o.name.toLowerCase();
  });
  if (!p)
    throw new Error(
      "No connection. " +
        o.name +
        " is a new product, and adding one needs signal. Products you already stock can still be received.",
    );
  if (o.unit && p.unit && o.unit.toLowerCase() !== normUnit(p.unit).toLowerCase()) {
    var conv = !(o.pack > 0) && packConvert(p, o.qty, o.cost, o.unit);
    if (!conv)
      throw new Error(
        "No connection. " +
          p.name +
          " is stocked in " +
          p.unit +
          "; receive it in " +
          p.unit +
          " or try again with signal.",
      );
    o.qty = conv.qty;
    o.cost = conv.cost;
    o.unit = conv.unit;
  }
  recvOffline(p, o);
}
function normUnit(u) {
  u = String(u || "").trim();
  var m = {
    lbs: "lb",
    pound: "lb",
    pounds: "lb",
    ounce: "oz",
    ounces: "oz",
    gallon: "gal",
    gallons: "gal",
    gals: "gal",
    quart: "qt",
    quarts: "qt",
    liter: "L",
    liters: "L",
    litre: "L",
    litres: "L",
    l: "L",
    kgs: "kg",
    kilogram: "kg",
    kilograms: "kg",
    gram: "g",
    grams: "g",
    ea: "each",
    pc: "each",
    pcs: "each",
    piece: "each",
    pieces: "each",
    cases: "case",
    boxes: "box",
    bags: "bag",
    bottles: "bottle",
    sleeves: "sleeve",
    doz: "dozen",
    dozens: "dozen",
    dz: "dozen",
    cs: "case",
    ca: "case",
    ctn: "carton",
    cartons: "carton",
    pt: "pint",
    pints: "pint",
    pk: "pack",
    pkg: "pack",
    packs: "pack",
    bx: "box",
    btl: "bottle",
    bt: "bottle",
    cans: "can",
    jars: "jar",
    tubs: "tub",
    bunches: "bunch",
    loaves: "loaf",
    each: "each",
  };
  var k = u.toLowerCase();
  return m[k] || (k === "l" ? "L" : k);
}
// Pack sizes: a product stocked in bottles can "come in" cases of 24.
function hasPack(p) {
  return !!(p && +p.pack_size > 0 && p.pack_unit);
}
function packReady() {
  return !P.length || "pack_size" in P[0];
}
// Converts a quantity in the product's pack unit (2 case @ $36) into its stock unit (48 bottle @ $1.50).
// Returns null when the unit is neither the stock unit nor the pack unit.
function packConvert(p, qty, cost, unit) {
  var u = normUnit(unit);
  if (u.toLowerCase() === normUnit(p.unit).toLowerCase())
    return { qty: qty, cost: cost, unit: p.unit };
  if (!hasPack(p) || u.toLowerCase() !== normUnit(p.pack_unit).toLowerCase()) return null;
  var n = +p.pack_size;
  return { qty: num(qty * n), cost: Math.round(((+cost || 0) / n) * 10000) / 10000, unit: p.unit };
}
// "2 case (48 bottle)" style text for an amount in stock units.
function packText(p, qty) {
  if (!hasPack(p) || !(qty > 0)) return "";
  var packs = qty / +p.pack_size;
  return num(packs) + " " + p.pack_unit;
}
function ld() {
  var d = new Date();
  return (
    d.getFullYear() +
    "-" +
    ("0" + (d.getMonth() + 1)).slice(-2) +
    "-" +
    ("0" + d.getDate()).slice(-2)
  );
}
async function aiSalesRead() {
  var t = $("ast").value.trim(),
    o = $("asout");
  if (!t) {
    o.textContent = "Paste your sales first.";
    return;
  }
  o.textContent = "Reading your sales…";
  var r = await sb.functions.invoke(FN, { body: { mode: "sales", text: t, today: ld() } });
  var down = "";
  if (r.error || !r.data || r.data.error) {
    down = (r.data && r.data.error) || (await fnErr(r)) || "unknown error";
    r = { data: { rows: FIN.parseSales(t, ld()) } };
  }
  var rows = (r.data.rows || []).filter(function (x) {
    return x && x.name && +x.qty > 0;
  });
  if (!rows.length) {
    o.textContent = "No sales found. Include item names and quantities, like Latte x 42.";
    return;
  }
  var opts = function (sel) {
    return (
      '<option value="">Skip this row</option>' +
      P.map(function (p) {
        return (
          "<option value='" +
          p.id +
          "'" +
          (p.id === sel ? " selected" : "") +
          ">" +
          esc(p.name) +
          "</option>"
        );
      }).join("") +
      (MENU.length ? '<optgroup label="Menu items">' + menuOpts(sel) + "</optgroup>" : "")
    );
  };
  o.innerHTML =
    banner(down) +
    '<p class="mut">Match each row to a product and fix anything wrong. Rows set to Skip are ignored. Nothing is saved until you click Record.</p>' +
    rows
      .map(function (x) {
        var nm = String(x.name).toLowerCase(),
          m =
            MENU.find(function (d) {
              return d.name.toLowerCase() === nm;
            }) ||
            P.find(function (p) {
              return p.name.toLowerCase() === nm;
            }) ||
            P.find(function (p) {
              var pn = p.name.toLowerCase();
              return nm.indexOf(pn) >= 0 || pn.indexOf(nm) >= 0;
            }),
          ex = /^\d{4}-\d{2}-\d{2}$/.test(x.date || "") ? x.date : ld(),
          pc = +x.price > 0 ? x.price : m && +m.sell_price ? m.sell_price : "";
        return (
          '<div class="assrow form" style="padding:10px;border:1px solid var(--line);border-radius:8px;margin-bottom:8px"><label>' +
          esc(x.name) +
          ' is<select data-k="pid">' +
          opts(m && (MENU.indexOf(m) >= 0 ? "m:" + m.id : m.id)) +
          '</select></label><label>Qty<input data-k="qty" type="number" step="any" value="' +
          esc(x.qty) +
          '"></label><label>Price each ($)<input data-k="price" type="number" step="0.01" value="' +
          esc(pc) +
          '"></label><label>Date<input data-k="date" type="date" value="' +
          ex +
          '"></label><label>Time<input data-k="time" type="time" value="' +
          esc(x.time || "") +
          '"></label></div>'
        );
      })
      .join("") +
    '<label class="row" style="font-weight:500"><input id="asded" type="checkbox" style="width:auto"> Also remove from stock</label><button class="pri" data-a="asimp" style="margin-top:8px">Record these sales</button>';
}
async function aiSalesImport() {
  var rows = document.querySelectorAll(".assrow"),
    dd = $("asded").checked,
    ok = 0,
    fails = [];
  for (var row of rows) {
    var g = function (k) {
        return row.querySelector("[data-k='" + k + "']").value;
      },
      p = prod(g("pid")),
      dm = g("pid").indexOf("m:") === 0 ? ptd(g("pid")) : null;
    if (dm && +g("qty") > 0) {
      var xd = {};
      if (g("date")) xd.created_at = wh(g("date"), g("time"));
      try {
        await sellDish(dm, +g("qty"), +g("price") || 0, xd, dd, true);
        ok++;
      } catch (e) {
        fails.push(dm.name + ": " + (e.message || "failed"));
      }
      continue;
    }
    if (!p || !(+g("qty") > 0)) continue;
    var x = { price: +g("price") || 0, noload: true };
    if (g("date")) x.created_at = wh(g("date"), g("time"));
    try {
      if (dd) await take(p, +g("qty"), "sold", null, x);
      else await logSale(p, +g("qty"), "sold", x, false);
      ok++;
    } catch (e) {
      fails.push(p.name + ": " + (e.message || "failed"));
    }
  }
  await load();
  toast(importSummary(ok, "sale", fails));
}
// "Recorded 5 sales. 2 failed: Latte: No stock available…" so failures are never silent.
function importSummary(ok, noun, fails, extra) {
  var t = "Recorded " + ok + " " + noun + (ok === 1 ? "" : "s");
  if (fails.length)
    t += ". " + fails.length + " failed: " + fails[0] + (fails.length > 1 ? " (and more)" : "");
  return t + (extra || "");
}
async function fnErr(r) {
  var e = r.error,
    st = e && e.context && e.context.status,
    m = (e && e.message) || "";
  try {
    var j = await e.context.json();
    m = j.error || j.message || j.msg || m;
  } catch (x) {}
  if (st === 404 || /not found/i.test(m))
    return (
      "The function named " +
      FN +
      " was not found in Supabase. Check its exact name under Edge Functions."
    );
  if (st === 401 || /jwt/i.test(m))
    return "Supabase rejected the request. Turn off Verify JWT for the function, or sign out and back in.";
  if (st === 502) return "The AI provider said: " + m;
  if (!st) return "Could not reach Supabase functions (" + m + "). Check your connection.";
  return m || "unknown error";
}
var aiRows = [];
async function aiRead() {
  var t = $("aitxt").value.trim(),
    o = $("aiout");
  if (!t) {
    o.textContent = "Paste a list first.";
    return;
  }
  o.textContent = "Reading your list…";
  var r = await sb.functions.invoke(FN, { body: { text: t, today: ld() } });
  var down = "";
  if (r.error || !r.data || r.data.error) {
    down = (r.data && r.data.error) || (await fnErr(r)) || "unknown error";
    r = { data: { rows: FIN.parseItems(t, ld()) } };
  }
  showAiRows(r.data.rows, down, "No items found. Try including quantities, like 2 cases romaine.");
}
// Shrink a photo to at most 1600 px on its longest side and re-encode as JPEG, so it uploads fast
// and stays well under the AI services' size limits. Resolves to { data: base64, mime }.
function shrinkPhoto(file) {
  return new Promise(function (resolve, reject) {
    var url = URL.createObjectURL(file),
      img = new Image();
    img.onload = function () {
      var max = 1600,
        s = Math.min(1, max / Math.max(img.width, img.height)),
        c = document.createElement("canvas");
      c.width = Math.round(img.width * s);
      c.height = Math.round(img.height * s);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve({ data: c.toDataURL("image/jpeg", 0.82).split(",")[1], mime: "image/jpeg" });
    };
    img.onerror = function () {
      URL.revokeObjectURL(url);
      reject(new Error("That file could not be opened as a photo."));
    };
    img.src = url;
  });
}
async function aiScan(files) {
  var o = $("aiout");
  files = [].slice.call(files || []).filter(function (f) {
    return /^image\//.test(f.type);
  });
  if (!files.length) return;
  if (files.length > 3) {
    o.textContent = "Pick up to 3 photos at a time (one per invoice page).";
    return;
  }
  o.textContent = "Reading your invoice… this can take up to a minute.";
  try {
    var images = [];
    for (var f of files) images.push(await shrinkPhoto(f));
  } catch (e) {
    o.textContent = e.message;
    return;
  }
  var r = await sb.functions.invoke(FN, { body: { mode: "invoice", images: images, today: ld() } });
  if (r.error || !r.data || r.data.error) {
    o.innerHTML =
      '<div class="card" style="border-left:4px solid var(--red)"><b>The photo could not be read.</b><br><span class="mut">' +
      esc((r.data && r.data.error) || (await fnErr(r)) || "unknown error") +
      " You can paste the invoice text instead, or add items by hand below.</span></div>";
    return;
  }
  showAiRows(
    r.data.rows,
    "",
    "No product lines were found in that photo. Try a sharper, closer picture with the whole invoice flat and well lit.",
  );
}
// Use the existing product's name when an AI row clearly refers to it ("Whole Milk 1 Gal" -> "Whole milk"),
// so a delivery adds to that product instead of creating a near-duplicate.
function matchProduct(name) {
  var n = String(name || "").toLowerCase();
  if (!n) return null;
  return (
    P.find(function (p) {
      return p.name.toLowerCase() === n;
    }) ||
    P.slice()
      .sort(function (a, b) {
        return b.name.length - a.name.length;
      })
      .find(function (p) {
        var pn = p.name.toLowerCase();
        return pn.length >= 4 && (n.indexOf(pn) >= 0 || pn.indexOf(n) >= 0);
      }) ||
    null
  );
}
// In the import review: when a row's unit is not the product's stock unit, either show the conversion
// ("= 48 bottle") or ask for the pack size once ("1 case = [ ] bottle"), which is saved on import.
function packHint(m, x) {
  if (!m || !x.unit) return "";
  var u = normUnit(x.unit);
  if (u.toLowerCase() === normUnit(m.unit).toLowerCase()) return "";
  var conv = packConvert(m, +x.qty || 0, +x.cost || 0, u);
  if (conv)
    return (
      '<div class="mut" style="align-self:center">= ' +
      num(conv.qty) +
      " " +
      esc(m.unit) +
      " at " +
      money(conv.cost) +
      " each</div>"
    );
  if (!packReady()) return "";
  return (
    "<label>1 " +
    esc(u) +
    " = how many " +
    esc(m.unit) +
    '? <span class="tag g">needed</span><input data-k="pack" type="number" step="any" min="0" placeholder="e.g. 24"></label>'
  );
}
// Suggest an expiry date when none was given: the product's usual shelf life from its current batches
// (received -> expiry), or a cautious default for perishable categories. Returns YYYY-MM-DD or null.
var SHELF_DAYS = { Produce: 7, Dairy: 10, Bakery: 3, Meat: 4 };
function guessExp(p, category) {
  var days = null;
  if (p) {
    var spans = bs(p)
      .filter(function (b) {
        return b.exp && b.received_at;
      })
      .map(function (b) {
        return Math.round((new Date(b.exp + "T12:00:00") - new Date(b.received_at)) / 864e5);
      })
      .filter(function (d) {
        return d > 0 && d < 400;
      })
      .sort(function (a, b) {
        return a - b;
      });
    if (spans.length) days = spans[Math.floor(spans.length / 2)];
  }
  if (days === null) days = SHELF_DAYS[(p && p.category) || category] || null;
  if (!days) return null;
  var d = new Date(Date.now() + days * 864e5);
  return (
    d.getFullYear() +
    "-" +
    ("0" + (d.getMonth() + 1)).slice(-2) +
    "-" +
    ("0" + d.getDate()).slice(-2)
  );
}
function showAiRows(raw, down, emptyMsg) {
  var o = $("aiout"),
    rows = (raw || []).filter(function (x) {
      return x && x.name && +x.qty > 0;
    });
  if (!rows.length) {
    o.textContent = emptyMsg;
    return;
  }
  aiRows = rows;
  var sup = (
    rows.find(function (x) {
      return x.supplier;
    }) || {}
  ).supplier;
  o.innerHTML =
    banner(down) +
    '<p class="mut">Check each row and fix anything wrong. A blank date means none was given.</p>' +
    '<label style="margin-bottom:10px">Supplier for this delivery<input id="aisup" list="aisul" value="' +
    esc(sup || "") +
    '" placeholder="Optional"><datalist id="aisul">' +
    SU.map(function (x) {
      return "<option value='" + esc(x.name) + "'>";
    }).join("") +
    "</datalist></label>" +
    rows
      .map(function (x, i) {
        var ex = /^\d{4}-\d{2}-\d{2}$/.test(x.exp || "") ? x.exp : "",
          m = matchProduct(x.name),
          cat = m ? m.category : CATS.indexOf(x.category) >= 0 ? x.category : "Other",
          est = ex ? null : guessExp(m, cat);
        if (est) ex = est;
        return (
          '<div class="airow form" data-i="' +
          i +
          '" style="padding:10px;border:1px solid var(--line);border-radius:8px;margin-bottom:8px"><label>Name' +
          (m
            ? ' <span class="tag">Adds to your ' + esc(m.name) + "</span>"
            : ' <span class="tag g">New product</span>') +
          '<input data-k="name" value="' +
          esc(m ? m.name : x.name) +
          '"></label><label>Qty<input data-k="qty" type="number" step="any" value="' +
          esc(x.qty) +
          '"></label><label>Unit<input data-k="unit" value="' +
          esc(x.unit || (m ? m.unit : "")) +
          '"></label>' +
          packHint(m, x) +
          "<label>Expires" +
          (est
            ? ' <span class="tag g" title="Not printed on the invoice. Based on how long this usually lasts.">estimated</span>'
            : "") +
          '<input data-k="exp" type="date" value="' +
          ex +
          '"></label><label>Cost per unit ($)<input data-k="cost" type="number" step="0.01" value="' +
          esc(+x.cost || 0) +
          '"></label><label>Category<select data-k="category">' +
          CATS.map(function (c) {
            return "<option" + (c === cat ? " selected" : "") + ">" + c + "</option>";
          }).join("") +
          '</select></label><div><button class="bad" data-a="airm">Remove</button></div></div>'
        );
      })
      .join("") +
    '<button class="pri" data-a="aiimp">Import these items</button>';
}
async function aiImport() {
  var rows = document.querySelectorAll(".airow"),
    ok = 0,
    bad = 0,
    fe = "";
  for (var row of rows) {
    var g = function (k) {
        var el = row.querySelector("[data-k='" + k + "']");
        return el ? el.value : "";
      },
      x = aiRows[+row.dataset.i] || {};
    try {
      await recv({
        name: g("name").trim(),
        qty: +g("qty"),
        unit: g("unit").trim(),
        exp: g("exp"),
        cost: +g("cost") || 0,
        sell: +x.sell || 0,
        category: g("category"),
        min: +x.min || 0,
        supplier: $("aisup") ? $("aisup").value.trim() : x.supplier || "",
        pack: +g("pack") || 0,
      });
      ok++;
    } catch (e) {
      bad++;
      if (!fe) fe = e.message;
    }
  }
  await load();
  toast(
    "Imported " + ok + " item" + (ok === 1 ? "" : "s") + (bad ? ", " + bad + " failed. " + fe : ""),
  );
}
function csv(text) {
  return text
    .replace(/\r/g, "")
    .split("\n")
    .filter(function (l) {
      return l.trim();
    })
    .map(function (l) {
      var c = [],
        cur = "",
        q = false;
      for (var i = 0; i < l.length; i++) {
        var ch = l[i];
        if (ch === '"') {
          if (q && l[i + 1] === '"') {
            cur += '"';
            i++;
          } else q = !q;
        } else if (ch === "," && !q) {
          c.push(cur.trim());
          cur = "";
        } else cur += ch;
      }
      c.push(cur.trim());
      return c;
    });
}
function hmap(h) {
  h = h.toLowerCase().replace(/[^a-z]/g, "");
  if (/^(name|item|product|description)/.test(h)) return "name";
  if (/^(qty|quantity|count|onhand)/.test(h)) return "qty";
  if (/^(unit|uom)/.test(h)) return "unit";
  if (/^(exp|expir|bestby|useby)/.test(h)) return "exp";
  if (/^(sell|retail|sale)/.test(h)) return "sell";
  if (/^(cost|price)/.test(h)) return "cost";
  if (/^cat/.test(h)) return "category";
  if (/^(min|reorder|par)/.test(h)) return "min";
  if (/^supplier|vendor/.test(h)) return "supplier";
  return h;
}
