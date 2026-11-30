/* Stockwatch: stock counts. Pick an area, count each product, review the differences, apply. */

var COUNT_KEY = "sw_count_v1";
var AREA_SUGGESTIONS = ["Walk-in cooler", "Freezer", "Dry storage", "Front counter", "Bar"];
// COUNT is the count in progress: { area, vals: { productId: number }, show: bool, step: "pick"|"count"|"review"|"areas"|"done", result }
var COUNT = null;

function areasReady() {
  return !P.length || "area" in P[0];
}
function areaList() {
  var seen = {},
    out = [];
  P.forEach(function (p) {
    if (p.area && !seen[p.area]) {
      seen[p.area] = 1;
      out.push(p.area);
    }
  });
  return out.sort();
}
function countProducts(area) {
  return P.filter(function (p) {
    return area === "*" || (area === "-" ? !p.area : p.area === area);
  }).sort(function (a, b) {
    return a.name.localeCompare(b.name);
  });
}
function areaName(area) {
  return area === "*" ? "All products" : area === "-" ? "No area set" : area;
}
function saveCount() {
  try {
    if (COUNT && biz) localStorage.setItem(COUNT_KEY, JSON.stringify({ biz: biz.id, c: COUNT }));
    else localStorage.removeItem(COUNT_KEY);
  } catch (e) {}
}
function restoreCount() {
  try {
    var s = JSON.parse(localStorage.getItem(COUNT_KEY) || "null");
    if (s && biz && s.biz === biz.id && s.c && s.c.step === "count") return s.c;
  } catch (e) {}
  return null;
}
function counted() {
  return Object.keys((COUNT && COUNT.vals) || {}).filter(function (k) {
    return COUNT.vals[k] !== "" && COUNT.vals[k] != null && isFinite(+COUNT.vals[k]) && prod(k);
  });
}
function countLines() {
  return counted()
    .map(function (id) {
      var p = prod(id),
        exp = num(tot(p)),
        c = num(+COUNT.vals[id]),
        diff = num(c - exp),
        unit = ucost(p);
      return { p: p, expected: exp, counted: c, diff: diff, value: diff * unit, unit: unit };
    })
    .sort(function (a, b) {
      return a.value - b.value;
    });
}

/* ---------- screens ---------- */
function V_count() {
  if (!COUNT) COUNT = restoreCount() || { step: "pick", vals: {}, show: false };
  var s = COUNT.step;
  if (s === "count") return countScreen();
  if (s === "review") return reviewScreen();
  if (s === "areas") return areasScreen();
  if (s === "done") return doneScreen();
  return pickScreen();
}
function pickScreen() {
  var areas = areaList(),
    noArea = countProducts("-").length,
    btn = function (key, label, n) {
      return (
        '<button class="item" data-c="start" data-id="' +
        esc(key) +
        '" style="width:100%;text-align:left"><span><b>' +
        esc(label) +
        '</b><br><span class="mut">' +
        n +
        " product" +
        (n === 1 ? "" : "s") +
        "</span></span><span>Count →</span></button>"
      );
    };
  var h =
    '<div class="row sp" style="margin-bottom:6px"><h2 style="margin:0">Count stock</h2><button data-a="go" data-id="stock">Back to Stock</button></div>' +
    '<p class="mut" style="margin:0 0 14px">Walk one area at a time and enter what is actually on the shelf. You will see the differences before anything changes.</p>';
  if (!P.length)
    return h + '<div class="card mut">Add products in Receive first, then count them here.</div>';
  if (!areasReady())
    h +=
      '<div class="card" style="margin-bottom:12px;border-left:4px solid var(--gold)"><b>Storage areas are not set up yet.</b><p class="mut" style="margin:2px 0 0">Run the stock counts SQL in Supabase to count by area. You can still count all products at once.</p></div>';
  h += areas
    .map(function (a) {
      return btn(a, a, countProducts(a).length);
    })
    .join("");
  if (areas.length && noArea) h += btn("-", "No area set", noArea);
  h += btn("*", "All products", P.length);
  if (areasReady())
    h +=
      '<button data-c="areas" style="margin-top:6px">' +
      (areas.length ? "Change storage areas" : "Set up storage areas") +
      "</button>";
  setTimeout(countHistory, 0);
  return h + '<div id="counthist" style="margin-top:18px"></div>';
}
function countScreen() {
  var list = countProducts(COUNT.area),
    done = counted().filter(function (id) {
      return list.some(function (p) {
        return p.id === id;
      });
    }).length;
  return (
    '<div class="row sp" style="margin-bottom:6px"><h2 style="margin:0">' +
    esc(areaName(COUNT.area)) +
    '</h2><button data-c="cancel">Cancel</button></div>' +
    '<p class="mut" style="margin:0 0 10px">Enter what you count. Leave a product blank to skip it. <span id="cprog">' +
    done +
    " of " +
    list.length +
    " counted</span></p>" +
    '<label class="row" style="font-weight:500;margin-bottom:10px"><input id="cshow" type="checkbox" style="width:auto"' +
    (COUNT.show ? " checked" : "") +
    "> Show expected amounts</label>" +
    list
      .map(function (p) {
        var v = COUNT.vals[p.id];
        return (
          '<div class="item cntrow"><span style="flex:1;min-width:140px"><b>' +
          esc(p.name) +
          '</b><br><span class="mut">' +
          esc(p.unit) +
          (COUNT.show ? " · expected " + num(tot(p)) : "") +
          '</span></span><span class="row" style="flex-wrap:nowrap"><button class="cbtn" data-c="dec" data-id="' +
          p.id +
          '" aria-label="One less">−</button><input class="cnt" data-id="' +
          p.id +
          '" type="number" inputmode="decimal" step="any" min="0" placeholder="–" value="' +
          (v === undefined || v === null ? "" : esc(v)) +
          '" aria-label="' +
          esc(p.name) +
          ' count"><button class="cbtn" data-c="inc" data-id="' +
          p.id +
          '" aria-label="One more">+</button>' +
          (hasPack(p)
            ? '<button class="cbtn cpack" data-c="incpack" data-id="' +
              p.id +
              '" aria-label="Add one ' +
              esc(p.pack_unit) +
              '">+1 ' +
              esc(p.pack_unit) +
              "</button>"
            : "") +
          "</span></div>"
        );
      })
      .join("") +
    '<div class="countbar"><button class="pri" data-c="review">Review ' +
    '<span id="cnum">' +
    done +
    "</span> counted</button></div>"
  );
}
function reviewScreen() {
  var lines = countLines(),
    changed = lines.filter(function (l) {
      return l.diff !== 0;
    }),
    short = changed.reduce(function (a, l) {
      return a + (l.value < 0 ? l.value : 0);
    }, 0),
    over = changed.reduce(function (a, l) {
      return a + (l.value > 0 ? l.value : 0);
    }, 0);
  var h =
    '<div class="row sp" style="margin-bottom:6px"><h2 style="margin:0">Review count</h2><button data-c="back">Back to counting</button></div>' +
    '<p class="mut" style="margin:0 0 12px">' +
    esc(areaName(COUNT.area)) +
    " · " +
    lines.length +
    " product" +
    (lines.length === 1 ? "" : "s") +
    " counted. Nothing changes until you apply.</p>";
  if (!lines.length) return h + '<div class="card mut">You have not counted anything yet.</div>';
  h +=
    '<div class="grid" style="margin-bottom:14px">' +
    stat(changed.length, "Products that differ", changed.length ? "var(--gold)" : "") +
    (can("costs")
      ? stat(money(-short), "Short (missing stock)", short ? "var(--red)" : "") +
        stat(money(over), "Over (extra stock)") +
        stat(money(short + over), "Net difference", short + over < 0 ? "var(--red)" : "")
      : "") +
    "</div>";
  h += lines
    .map(function (l) {
      var tag =
        l.diff === 0
          ? '<span class="tag">Matches</span>'
          : '<span class="tag ' +
            (l.diff < 0 ? "r" : "g") +
            '">' +
            (l.diff > 0 ? "+" : "") +
            num(l.diff) +
            " " +
            esc(l.p.unit) +
            (can("costs") ? " · " + (l.value > 0 ? "+" : "") + money(l.value) : "") +
            "</span>";
      return (
        '<div class="item"><span><b>' +
        esc(l.p.name) +
        '</b><br><span class="mut">Expected ' +
        num(l.expected) +
        " · counted " +
        num(l.counted) +
        " " +
        esc(l.p.unit) +
        "</span></span>" +
        tag +
        "</div>"
      );
    })
    .join("");
  return (
    h +
    '<div class="countbar"><button class="pri" data-c="apply">' +
    (changed.length
      ? "Apply count and fix " + changed.length + " product" + (changed.length === 1 ? "" : "s")
      : "Finish count") +
    "</button></div>"
  );
}
function doneScreen() {
  var r = COUNT.result || {};
  return (
    '<h2>Count saved</h2><div class="card" style="border-left:4px solid var(--sage)"><b>' +
    esc(areaName(COUNT.area)) +
    ": " +
    (r.fixed || 0) +
    " product" +
    (r.fixed === 1 ? "" : "s") +
    " corrected</b>" +
    '<p class="mut" style="margin:4px 0 0">' +
    (can("costs")
      ? "Short " + money(-(r.short || 0)) + " · over " + money(r.over || 0) + ". "
      : "") +
    "Differences are logged as count adjustments in your history.</p>" +
    (r.errors && r.errors.length
      ? '<p style="color:var(--red);margin:8px 0 0">' +
        r.errors.length +
        " could not be saved: " +
        esc(r.errors[0]) +
        "</p>"
      : "") +
    '</div><div class="row" style="margin-top:12px"><button class="pri" data-c="new">Count another area</button><button data-a="go" data-id="stock">Back to Stock</button></div>'
  );
}
function areasScreen() {
  var areas = areaList(),
    opts = function (cur) {
      var all = AREA_SUGGESTIONS.concat(areas).filter(function (a, i, l) {
        return l.indexOf(a) === i;
      });
      return (
        '<option value="">No area</option>' +
        all
          .map(function (a) {
            return (
              '<option value="' +
              esc(a) +
              '"' +
              (a === cur ? " selected" : "") +
              ">" +
              esc(a) +
              "</option>"
            );
          })
          .join("") +
        '<option value="__new">New area…</option>'
      );
    };
  return (
    '<div class="row sp" style="margin-bottom:6px"><h2 style="margin:0">Storage areas</h2><button data-c="pick">Done</button></div>' +
    '<p class="mut" style="margin:0 0 12px">Put each product where it is stored, so each count is one walk through one area. Changes save as you go.</p>' +
    P.slice()
      .sort(function (a, b) {
        return a.name.localeCompare(b.name);
      })
      .map(function (p) {
        return (
          '<div class="item"><span><b>' +
          esc(p.name) +
          '</b><br><span class="mut">' +
          esc(p.category) +
          '</span></span><select class="areasel" data-id="' +
          p.id +
          '" style="width:auto;min-width:170px">' +
          opts(p.area || "") +
          "</select></div>"
        );
      })
      .join("")
  );
}

/* ---------- applying a count ---------- */
async function applyCountLine(l) {
  var p = l.p;
  if (l.diff < 0) {
    var left = -l.diff;
    for (var b of bs(p)) {
      if (left <= 0) break;
      var t = Math.min(left, +b.qty);
      left = num(left - t);
      var r =
        t >= +b.qty
          ? await sb.from("batches").delete().eq("id", b.id)
          : await sb
              .from("batches")
              .update({ qty: num(+b.qty - t) })
              .eq("id", b.id);
      if (r.error) throw new Error(r.error.message);
    }
    histErr(await mv(p, "adjusted", -l.diff, -l.diff * l.unit, "Count down"));
  } else {
    var ins = await sb.from("batches").insert({
      business_id: biz.id,
      product_id: p.id,
      qty: l.diff,
      cost: can("costs") ? l.unit || 0 : null, // staff: the database fills in the average cost
      exp: null,
      supplier: "Count adjustment",
    });
    if (ins.error) throw new Error(ins.error.message);
    histErr(await mv(p, "adjusted", l.diff, l.diff * l.unit, "Count up"));
  }
}
async function applyCount() {
  var lines = countLines(),
    changed = lines.filter(function (l) {
      return l.diff !== 0;
    }),
    res = { fixed: 0, short: 0, over: 0, errors: [] };
  for (var l of changed) {
    try {
      await applyCountLine(l);
      res.fixed++;
      if (l.value < 0) res.short += l.value;
      else res.over += l.value;
    } catch (e) {
      res.errors.push(l.p.name + ": " + (e.message || "failed"));
    }
  }
  if (lines.length) {
    // History row. If the stock_counts table is missing, the count itself still worked.
    await sb.from("stock_counts").insert({
      business_id: biz.id,
      area: COUNT.area === "*" ? null : areaName(COUNT.area),
      items: lines.length,
      short_value: num(res.short),
      over_value: num(res.over),
      lines: lines.map(function (l) {
        return {
          product: l.p.name,
          unit: l.p.unit,
          expected: l.expected,
          counted: l.counted,
          diff: l.diff,
          value: num(l.value),
        };
      }),
    });
  }
  if (lines.length) bizFlag("counted", true); // ticks "Count what's on your shelves" on Today
  COUNT = { step: "done", area: COUNT.area, vals: {}, result: res };
  saveCount();
  await refresh();
}
async function countHistory() {
  var el = $("counthist");
  if (!el) return;
  var r = await sb
    .from("stock_counts")
    .select("area,items,short_value,over_value,created_at")
    .eq("business_id", biz.id)
    .order("created_at", { ascending: false })
    .limit(5);
  if (r.error || !r.data || !r.data.length || !$("counthist")) return;
  $("counthist").innerHTML =
    "<h3>Recent counts</h3>" +
    r.data
      .map(function (c) {
        return (
          '<div class="item"><span><b>' +
          esc(c.area || "All products") +
          '</b><br><span class="mut">' +
          new Date(c.created_at).toLocaleDateString("en-US", { month: "short", day: "numeric" }) +
          " · " +
          c.items +
          ' counted</span></span><span class="tag ' +
          (+c.short_value < 0 ? "r" : "") +
          '">Short ' +
          money(-c.short_value) +
          " · over " +
          money(+c.over_value) +
          "</span></div>"
        );
      })
      .join("");
}

/* ---------- events ---------- */
function updateCountProgress() {
  if (!COUNT || COUNT.step !== "count") return;
  var list = countProducts(COUNT.area),
    n = counted().filter(function (id) {
      return list.some(function (p) {
        return p.id === id;
      });
    }).length;
  if ($("cprog")) $("cprog").textContent = n + " of " + list.length + " counted";
  if ($("cnum")) $("cnum").textContent = n;
}
$("view").addEventListener("click", async function (e) {
  var t = e.target.closest("[data-c]");
  if (!t) return;
  var c = t.dataset.c,
    id = t.dataset.id;
  if (c === "inc" || c === "dec" || c === "incpack") {
    var inp = document.querySelector('.cnt[data-id="' + id + '"]'),
      cur = inp.value === "" ? 0 : +inp.value,
      step = c === "incpack" ? +prod(id).pack_size : c === "inc" ? 1 : -1,
      nv = Math.max(0, num(cur + step));
    inp.value = nv;
    COUNT.vals[id] = nv;
    saveCount();
    updateCountProgress();
    return;
  }
  if (c === "start") COUNT = { step: "count", area: id, vals: {}, show: false };
  else if (c === "review") COUNT.step = "review";
  else if (c === "back") COUNT.step = "count";
  else if (c === "areas") COUNT.step = "areas";
  else if (c === "pick" || c === "new") COUNT = { step: "pick", vals: {}, show: false };
  else if (c === "cancel") {
    if (counted().length && !confirm("Cancel this count? What you entered will be discarded."))
      return;
    COUNT = { step: "pick", vals: {}, show: false };
  } else if (c === "apply") {
    if (busy) return;
    if (offlineNow())
      return toast(
        "No connection. Your count is saved on this phone; tap Apply again when you have signal.",
      );
    busy = true;
    t.disabled = true;
    t.textContent = "Saving…";
    try {
      await applyCount();
    } catch (x) {
      toast(x.message || "Could not save the count");
    } finally {
      busy = false;
    }
  }
  saveCount();
  render();
  scrollTo(0, 0);
});
$("view").addEventListener("input", function (e) {
  if (!e.target.classList.contains("cnt") || !COUNT) return;
  var v = e.target.value;
  if (v === "") delete COUNT.vals[e.target.dataset.id];
  else COUNT.vals[e.target.dataset.id] = +v;
  saveCount();
  updateCountProgress();
});
$("view").addEventListener("change", async function (e) {
  if (e.target.id === "cshow" && COUNT) {
    COUNT.show = e.target.checked;
    saveCount();
    render();
    return;
  }
  if (!e.target.classList.contains("areasel")) return;
  var v = e.target.value,
    pid = e.target.dataset.id;
  if (v === "__new") {
    v = (prompt("Name of the new storage area (for example Walk-in cooler):") || "").trim();
    if (!v) return render();
  }
  var r = await sb
    .from("products")
    .update({ area: v || null })
    .eq("id", pid);
  if (r.error) return toast("Could not save: " + r.error.message);
  var p = prod(pid);
  if (p) p.area = v || null;
  toast("Saved");
  render();
});
