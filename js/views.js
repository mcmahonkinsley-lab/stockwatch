/* Stockwatch: dialogs and the main screens */
/* ---------- dialogs ---------- */
function ask(title, fields, cb, btn) {
  $("dform").innerHTML =
    "<h3 style='margin-top:0'>" +
    esc(title) +
    "</h3>" +
    fields
      .map(function (f) {
        var inp = f.options
          ? "<select name='" +
            f.k +
            "'>" +
            f.options
              .map(function (o) {
                return "<option" + (o === f.v ? " selected" : "") + ">" + esc(o) + "</option>";
              })
              .join("") +
            "</select>"
          : "<input name='" +
            f.k +
            "' type='" +
            (f.t || "text") +
            "' step='any' value='" +
            esc(f.v == null ? "" : f.v) +
            "'>";
        return "<label style='margin-bottom:10px'>" + esc(f.l) + inp + "</label>";
      })
      .join("") +
    "<div class='row' style='justify-content:flex-end'><button type='button' id='dc'>Cancel</button><button class='pri' type='submit'>" +
    (btn || "Save changes") +
    "</button></div>";
  $("dc").onclick = function () {
    $("dlg").close();
  };
  $("dform").onsubmit = async function (e) {
    e.preventDefault();
    var o = {};
    new FormData($("dform")).forEach(function (v, k) {
      o[k] = v;
    });
    $("dlg").close();
    try {
      await cb(o);
    } catch (x) {
      toast(x.message || "Something went wrong");
    }
  };
  $("dlg").showModal();
}

/* ---------- views ---------- */
function stat(v, l, c) {
  return (
    '<div class="card" style="border-left:4px solid ' +
    (c || "var(--sage)") +
    '"><div style="font-weight:700;font-size:30px;letter-spacing:-.02em;line-height:1.15;color:' +
    (c || "inherit") +
    '">' +
    v +
    '</div><div class="mut">' +
    l +
    "</div></div>"
  );
}
function V_today() {
  var urgent = B.filter(function (b) {
      return dl(b.exp) <= 3;
    }).sort(function (a, b) {
      return a.exp < b.exp ? -1 : 1;
    }),
    expd = urgent.filter(function (b) {
      return dl(b.exp) < 0;
    }),
    risk = urgent.reduce(function (a, b) {
      return a + b.qty * b.cost;
    }, 0),
    rc = recs(),
    c30 = Date.now() - 30 * 864e5;
  var soon = B.filter(function (b) {
    var n = dl(b.exp);
    return n > 3 && n <= 7;
  }).sort(function (a, b) {
    return a.exp < b.exp ? -1 : 1;
  });
  var wv = M.filter(function (m) {
      return m.type === "wasted" && new Date(m.created_at) > c30;
    }).reduce(function (a, m) {
      return a + +m.value;
    }, 0),
    sv = B.reduce(function (a, b) {
      return a + b.qty * b.cost;
    }, 0),
    lowN = P.filter(function (p) {
      return p.min_qty > 0 && tot(p) <= p.min_qty;
    }).length,
    creep = priceInfo().filter(function (x) {
      return x.ch >= 0.1;
    });
  var gs = gettingStarted();
  var h =
    '<div class="mut" style="text-transform:uppercase;letter-spacing:.06em">' +
    new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" }) +
    '</div><h2 style="margin-bottom:12px">Today</h2>';
  h += gs.html; // the getting-started checklist (js/help.js), shown until it's done or hidden
  if (!gs.showing) h += installBanner();
  // Nothing stocked yet: "All clear" and a row of zeros would only mislead, so just point at step one.
  if (!P.length && !SOFTFAIL.length)
    return (
      h +
      (gs.showing
        ? '<p class="mut">Once your products are in, this page shows what to use first, what to order and what you\'re losing to waste, every morning.</p>'
        : '<div class="card"><b>No products yet.</b><p class="mut" style="margin:4px 0 10px">Add what you stock to see what to use, order and throw away each day.</p>' +
          (can("edit") || ROLE === "owner"
            ? '<button class="pri" data-a="go" data-id="receive">Add products</button>'
            : '<span class="mut">Ask the owner to add products.</span>') +
          "</div>")
    );
  if (SOFTFAIL.length)
    h +=
      '<div class="card" style="margin-bottom:14px;border-left:4px solid var(--red)"><b>Some data could not be loaded:</b> ' +
      esc(SOFTFAIL.join(", ")) +
      '. <span class="mut">Run the latest database SQL, then reload. Features that use these tables will look empty until then.</span></div>';
  var pri = [],
    od = rc.filter(function (r) {
      return r.by <= 0;
    }).length;
  var ug = groupBatches(urgent),
    eg = ug.filter(function (x) {
      return x.exp > 0;
    }),
    sg = ug.filter(function (x) {
      return x.exp === 0;
    });
  if (expd.length)
    pri.push([
      "r",
      "Expired stock: " +
        eg.length +
        " product" +
        (eg.length === 1 ? "" : "s") +
        cmoney(
          expd.reduce(function (a, b) {
            return a + b.qty * b.cost;
          }, 0),
          " (",
          ")",
        ),
      "Throw it away or use it so your counts stay accurate.",
      "stock",
    ]);
  if (od)
    pri.push([
      "r",
      "Order today: " + od + " product" + (od === 1 ? "" : "s"),
      "These will run out before a delivery could arrive.",
      can("suppliers") ? "suppliers" : "stock",
    ]);
  poDue().forEach(function (po) {
    var late = po.expected_on < ld();
    pri.push([
      late ? "r" : "g",
      (late ? "Late delivery: " : "Delivery due today: ") +
        (po.supplier_name || "supplier") +
        " (" +
        poLabel(po) +
        ")",
      late
        ? "Expected " + niceDate(po.expected_on) + ". Call the supplier, or receive it if it came."
        : "When it arrives, receive it against the order to catch anything short.",
      "suppliers",
    ]);
  });
  if (creep.length && can("costs"))
    pri.push([
      "g",
      "Price increase on " + creep.length + " product" + (creep.length === 1 ? "" : "s"),
      "A supplier charged 10% or more than last time.",
      "suppliers",
    ]);
  if (sg.length)
    pri.push([
      "g",
      sg.length + " product" + (sg.length === 1 ? "" : "s") + " expiring within 3 days",
      (can("costs") ? money(risk) + " of stock is at risk. " : "") +
        "Sell it, run a special, or use it first.",
      "stock",
    ]);
  h +=
    '<h3 style="margin-top:0">Needs your attention</h3>' +
    (pri.length
      ? pri
          .map(function (x) {
            return (
              '<div class="item" style="border-left:4px solid ' +
              (x[0] === "r" ? "var(--red)" : "var(--gold)") +
              '"><span><b>' +
              esc(x[1]) +
              '</b><br><span class="mut">' +
              esc(x[2]) +
              "</span></span><button data-a='go' data-id='" +
              x[3] +
              "'>Review</button></div>"
            );
          })
          .join("")
      : '<div class="card" style="border-left:4px solid var(--sage)"><b>All clear.</b> <span class="mut">Nothing urgent right now.</span></div>');
  h +=
    '<div class="grid" style="margin-top:14px">' +
    stat(ug.length, "Products expired or expiring in 3 days", ug.length ? "var(--red)" : "") +
    stat(lowN, "Items low on stock", lowN ? "var(--red)" : "") +
    (can("costs")
      ? stat(
          money(wv),
          "Thrown away, last 30 days" +
            (wv ? " · about " + money((wv * 365) / 30) + " a year at this pace" : ""),
          wv ? "var(--gold)" : "",
        ) + stat(money(sv), "Stock on hand")
      : "") +
    "</div>";
  var expVal = expd.reduce(function (a, b) {
    return a + b.qty * b.cost;
  }, 0);
  h +=
    '<div class="cols"><div><h3>Use or throw away now</h3>' +
    (eg.length > 1
      ? '<button class="bad" data-a="clrexp" style="margin-bottom:8px">Throw away all expired (' +
        eg.length +
        " products" +
        cmoney(expVal, " · ") +
        ")</button>"
      : "") +
    (ug.length
      ? capList(ug, "use", todayRow, "products")
      : '<div class="card mut">Nothing is close to expiring. Nice.</div>');
  h +=
    "</div><div><h3>Reorder</h3>" +
    (rc.length
      ? rc.slice(0, 6).map(rrow).join("") +
        (rc.length > 6
          ? '<button data-a="go" data-id="suppliers">See all ' +
            rc.length +
            " recommendations</button>"
          : "")
      : '<div class="card mut">Nothing needs reordering. Set minimum stock on products to get alerts.</div>');
  if (soon.length)
    h +=
      "<h3>Use first this week</h3>" +
      capList(
        groupBatches(soon),
        "soon",
        function (x) {
          return (
            '<div class="item"><span><b>' +
            esc(x.p.name) +
            '</b> <span class="mut">' +
            num(x.qty) +
            " " +
            esc(x.p.unit) +
            "</span></span>" +
            tagFor(x.b[0]) +
            "</div>"
          );
        },
        "products",
      );
  return h + "</div></div>";
}
// Group batches (already sorted soonest first) into one entry per product.
function groupBatches(list) {
  var g = {},
    order = [];
  list.forEach(function (b) {
    var k = b.product_id;
    if (!g[k]) {
      g[k] = { p: prod(k), b: [], qty: 0, val: 0, exp: 0 };
      order.push(k);
    }
    var x = g[k];
    x.b.push(b);
    x.qty += +b.qty;
    x.val += b.qty * b.cost;
    if (dl(b.exp) < 0) x.exp += +b.qty;
  });
  return order
    .map(function (k) {
      return g[k];
    })
    .filter(function (x) {
      return x.p;
    });
}
// Show the first 5 rows of a Today list, with a toggle for the rest.
function capList(rows, key, rowFn, noun) {
  var all = todayAll[key],
    shown = all ? rows : rows.slice(0, 5),
    h = shown.map(rowFn).join("");
  if (rows.length > 5)
    h +=
      '<button data-a="tmore" data-id="' +
      key +
      '">' +
      (all ? "Show fewer" : "Show all " + rows.length + " " + noun) +
      "</button>";
  return h;
}
function todayRow(x) {
  var btns =
    x.exp > 0
      ? "<button class='bad' data-a='threxp' data-id='" + x.p.id + "'>Throw away expired</button>"
      : "<button data-a='pu1' data-id='" +
        x.p.id +
        "'>Sold 1</button><button data-a='psell' data-id='" +
        x.p.id +
        "'>Sold…</button>";
  return (
    '<div class="item"><span><b>' +
    esc(x.p.name) +
    '</b><br><span class="mut">' +
    num(x.qty) +
    " " +
    esc(x.p.unit) +
    cmoney(x.val, " · ") +
    (x.b.length > 1 ? " · " + x.b.length + " batches" : "") +
    '</span></span><span class="row">' +
    tagFor(x.b[0]) +
    btns +
    "</span></div>"
  );
}
// Throw away every expired batch (or just one product's), log it as waste, and offer Undo.
async function throwExpired(pid) {
  var list = B.filter(function (b) {
      return dl(b.exp) < 0 && (!pid || b.product_id === pid) && prod(b.product_id);
    }),
    val = list.reduce(function (a, b) {
      return a + b.qty * b.cost;
    }, 0);
  if (!list.length) return toast("Nothing expired.");
  if (
    !pid &&
    !confirm(
      "Throw away all expired stock? " +
        list.length +
        " batch" +
        (list.length === 1 ? "" : "es") +
        cmoney(val, " worth ") +
        " will be logged as waste.",
    )
  )
    return;
  var snaps = list.map(function (b) {
      return Object.assign({}, b);
    }),
    ids = [],
    done = 0,
    doneVal = 0,
    failed = "";
  for (var b of list) {
    var r = await sb.from("batches").delete().eq("id", b.id);
    if (r.error) {
      failed = r.error.message;
      break;
    }
    var m = histErr(await mv(prod(b.product_id), "wasted", b.qty, b.qty * b.cost, "Expired"));
    if (m.data) ids.push(m.data.id);
    done++;
    doneVal += b.qty * b.cost;
  }
  if (!done) return toast(failed || "Nothing was thrown away.");
  await refresh();
  toast(
    "Threw away " +
      done +
      " expired batch" +
      (done === 1 ? "" : "es") +
      cmoney(doneVal, " · ") +
      " logged as waste" +
      (failed ? ". Stopped early: " + failed : ""),
    async function () {
      var u = await sb.from("batches").upsert(snaps);
      if (u.error) throw u.error;
      if (ids.length) await sb.from("movements").delete().in("id", ids);
    },
  );
}
function V_stock() {
  var cats = ["All"]
    .concat(
      CATS.filter(function (c) {
        return P.some(function (p) {
          return p.category === c;
        });
      }),
    )
    .concat(
      P.map(function (p) {
        return p.category;
      }).filter(function (c, i, a) {
        return CATS.indexOf(c) < 0 && a.indexOf(c) === i;
      }),
    );
  return (
    '<div class="row sp" style="margin-bottom:6px"><h2 style="margin:0">Stock</h2><span class="row"><button class="pri" data-a="go" data-id="count">Count stock</button>' +
    menuBtn() +
    '</span></div><p class="mut" style="margin:-8px 0 10px">Soonest to expire first. Tap a product to sell, use, count, or edit it.</p><div class="stockbar"><input id="q" type="search" aria-label="Search products" placeholder="Search products" value="' +
    esc(q) +
    '"><div class="stockfilters"><select id="cat" aria-label="Category">' +
    cats
      .map(function (c) {
        return (
          '<option value="' +
          esc(c) +
          '"' +
          (c === cat ? " selected" : "") +
          ">" +
          (c === "All" ? "All categories" : esc(c)) +
          "</option>"
        );
      })
      .join("") +
    '</select><select id="stockSupplier" aria-label="Supplier"><option value="All">All suppliers</option>' +
    SU.map(function (s) {
      return (
        "<option value='" +
        s.id +
        "'" +
        (stockSupplier === s.id ? " selected" : "") +
        ">" +
        esc(s.name) +
        "</option>"
      );
    }).join("") +
    '</select><label class="lowonly"><input id="low" type="checkbox"' +
    (low ? " checked" : "") +
    '> Low only</label></div></div><div id="plist"></div>'
  );
}
function plist() {
  var s = q.toLowerCase();
  var l = P.filter(function (p) {
    return (
      (!s || p.name.toLowerCase().indexOf(s) >= 0) &&
      (cat === "All" || p.category === cat) &&
      (stockSupplier === "All" || p.supplier_id === stockSupplier) &&
      (!low || (p.min_qty > 0 && tot(p) <= p.min_qty))
    );
  })
    .map(function (p) {
      return { p: p, b: bs(p) };
    })
    .sort(function (x, y) {
      // In stock first (soonest to expire first), then out-of-stock products by name.
      if (!x.b.length || !y.b.length)
        return x.b.length ? -1 : y.b.length ? 1 : x.p.name.localeCompare(y.p.name);
      var a = x.b[0].exp || "9",
        b = y.b[0].exp || "9";
      return a < b ? -1 : a > b ? 1 : x.p.name.localeCompare(y.p.name);
    });
  $("plist").innerHTML = l.length
    ? l.map(stockRow).join("")
    : '<div class="card mut">' +
      (P.length
        ? "Nothing matches. Clear the search or filters."
        : "No stock yet. Go to Receive to add your first delivery.") +
      "</div>";
}
// One tappable row per product. Actions live on the product page, so the list stays scannable.
function stockRow(x) {
  var p = x.p,
    b = x.b,
    t = tot(p),
    lw = p.min_qty > 0 && t <= p.min_qty,
    d = b.length ? daysOut(p) : null;
  return (
    '<button class="item prow" data-a="prod" data-id="' +
    p.id +
    '"><span class="prow-name"><b>' +
    esc(p.name) +
    '</b><br><span class="mut">' +
    esc(p.category) +
    (p.area ? " · " + esc(p.area) : "") +
    (d !== null ? " · enough for about " + d + " day" + (d === 1 ? "" : "s") : "") +
    '</span></span><span class="row" style="justify-content:flex-end">' +
    (lw ? '<span class="tag r">' + (b.length ? "Low" : "Out") + "</span>" : "") +
    (b.length ? tagFor(b[0]) : !lw ? '<span class="tag">None in stock</span>' : "") +
    '<b class="prow-qty">' +
    num(t) +
    " " +
    esc(p.unit) +
    "</b></span></button>"
  );
}
function V_receive() {
  return (
    '<h2>Receive a delivery</h2><div class="card" style="margin-bottom:14px"><h3 style="margin-top:0">Scan or paste a delivery</h3><p class="mut" style="margin-top:0">Take a photo of the invoice or delivery slip, or paste a list. AI turns it into rows you can check before importing.</p><div class="row" style="margin-bottom:10px"><button class="pri" data-a="scan">Scan invoice photo</button><input id="scanf" type="file" accept="image/*" multiple hidden><span class="mut">Up to 3 pages</span></div><textarea id="aitxt" rows="3" placeholder="Or paste: 2 cases romaine, 15 lb carrots, milk x8 exp 12/2"></textarea><div class="row" style="margin-top:8px"><button data-a="ai">Read pasted text</button></div><div id="aiout" style="margin-top:10px"></div></div><form id="rf" class="card form"><datalist id="pl">' +
    P.map(function (p) {
      return "<option value='" + esc(p.name) + "'>";
    }).join("") +
    '</datalist><label>Product<input name="name" list="pl" required placeholder="Start typing, e.g. Whole milk" autocomplete="off"></label><div id="rfhint" class="mut" style="margin:-4px 0 4px"></div><label>Quantity<input name="qty" type="number" step="any" min="0" required></label><label>Unit<input name="unit" list="ul" required placeholder="lb, case, each…"></label><datalist id="ul"><option>lb</option><option>oz</option><option>kg</option><option>g</option><option>gal</option><option>qt</option><option>L</option><option>each</option><option>case</option><option>dozen</option><option>box</option><option>bag</option><option>bottle</option><option>sleeve</option></datalist><label>Expires<input name="exp" type="date"></label>' +
    (can("costs")
      ? '<label>Cost per unit ($)<input name="cost" type="number" step="0.01" min="0" placeholder="Leave blank to use the usual cost"></label>'
      : "") +
    '<div id="rfnew" class="form" style="display:contents">' +
    (can("costs")
      ? '<label>Sell price per unit ($)<input name="sell" type="number" step="0.01" min="0" placeholder="Optional"></label>'
      : "") +
    '<label>Category<select name="category">' +
    CATS.map(function (c) {
      return "<option>" + c + "</option>";
    }).join("") +
    '</select></label><label>Minimum stock<input name="min" type="number" step="any" min="0" placeholder="Optional"></label></div><label>Supplier (pick or type a new one)<input name="supplier" list="sul" placeholder="Pick or type"><datalist id="sul">' +
    SU.map(function (x) {
      return "<option value='" + esc(x.name) + "'>";
    }).join("") +
    '</datalist></label><div><button class="pri" type="submit">Add delivery</button></div></form>' +
    '<p class="mut">The same product received twice is tracked as two separate batches, each with its own expiry and cost.</p><h3>Import CSV</h3><div class="card"><p class="mut" style="margin-top:0">Columns: name, qty, unit, exp, cost, sell, category, min, supplier. Only name and qty are required.</p><textarea id="csvt" rows="4" placeholder="name,qty,unit,exp,cost,category,min&#10;Romaine,2,case,2026-12-05,18,Produce,1"></textarea><div class="row" style="margin-top:8px"><input id="csvf" type="file" accept=".csv,.txt" style="width:auto"><button class="pri" data-a="imp">Import as new batches</button></div><div id="iout" class="mut"></div></div>'
  );
}
// Shown instead of a form whose product list would be empty.
function needProducts(title, what) {
  return (
    "<h2>" +
    title +
    '</h2><div class="card"><b>Add your products first.</b><p class="mut" style="margin:4px 0 10px">' +
    what +
    '</p><button class="pri" data-a="go" data-id="receive">Receive a delivery</button></div>'
  );
}
function V_waste() {
  if (!P.length)
    return needProducts(
      "Waste",
      "Once you have stock, log what gets thrown away here to see where money leaks.",
    );
  var c = Date.now() - 30 * 864e5,
    w = M.filter(function (m) {
      return m.type === "wasted" && new Date(m.created_at) > c;
    });
  return (
    '<h2>Waste</h2><form id="wf" class="card form"><label>Product<select name="pid">' +
    P.map(function (p) {
      return "<option value='" + p.id + "'>" + esc(p.name) + "</option>";
    }).join("") +
    '</select></label><label>Quantity<input name="qty" type="number" step="any" min="0" required></label><label>Reason<select name="reason">' +
    REASONS.map(function (r) {
      return "<option>" + r + "</option>";
    }).join("") +
    '</select></label><div><button class="pri" type="submit">Log waste</button></div></form><h3>Last 30 days</h3><div class="grid">' +
    (can("costs")
      ? stat(
          money(
            w.reduce(function (a, m) {
              return a + +m.value;
            }, 0),
          ),
          "thrown away",
          w.length ? "var(--red)" : "",
        )
      : "") +
    stat(w.length, "waste records") +
    "</div><h3>Recent</h3>" +
    (w
      .slice(0, 15)
      .map(function (m) {
        return (
          '<div class="item"><span><b>' +
          esc(m.product_name) +
          '</b> <span class="mut">' +
          num(m.qty) +
          " · " +
          esc(m.reason || "") +
          " · " +
          ago(m.created_at) +
          "</span></span>" +
          (can("costs") ? '<span class="tag r">' + money(m.value) + "</span>" : "") +
          "</div>"
        );
      })
      .join("") ||
      '<div class="card mut">No waste logged. Log it as it happens to see where money leaks.</div>')
  );
}
function group(list, key) {
  var o = {};
  list.forEach(function (m) {
    var k = key(m);
    o[k] = (o[k] || 0) + +m.value;
  });
  return Object.keys(o)
    .sort(function (a, b) {
      return o[b] - o[a];
    })
    .slice(0, 6)
    .map(function (k) {
      return [k, o[k]];
    });
}
function bars(a, f) {
  f = f || money;
  var mx = a.length ? a[0][1] || 1 : 1;
  return (
    a
      .map(function (x) {
        return (
          '<div style="margin-bottom:10px"><div class="row sp"><span>' +
          esc(x[0]) +
          "</span><b>" +
          f(x[1]) +
          '</b></div><div class="bar" style="width:' +
          Math.max(3, (x[1] / mx) * 100) +
          '%"></div></div>'
        );
      })
      .join("") || '<div class="mut">Nothing yet.</div>'
  );
}
function ucost(p) {
  var b = bs(p),
    q = b.reduce(function (a, x) {
      return a + +x.qty;
    }, 0);
  if (q > 0)
    return (
      b.reduce(function (a, x) {
        return a + x.qty * x.cost;
      }, 0) / q
    );
  var m = M.find(function (m) {
    return m.product_id === p.id && m.type === "received" && +m.qty > 0;
  });
  return m ? m.value / m.qty : 0;
}
async function salesImport(text, deduct) {
  var rows = csv(text);
  if (!rows.length) return toast("No rows found.");
  var h = rows[0].map(function (x) {
      return x.toLowerCase().replace(/[^a-z]/g, "");
    }),
    has = h.some(function (x) {
      return /^(name|item|product)/.test(x);
    }),
    ix = function (re, d) {
      var i = h.findIndex(function (x) {
        return re.test(x);
      });
      return has ? i : d;
    };
  var cn = ix(/^(name|item|product)/, 0),
    cq = ix(/^(qty|quantity|sold|units|count)/, 1),
    cp = ix(/^(price|sell)/, 2),
    cd = ix(/^(date|day)/, 3),
    ct = ix(/^time/, -1),
    ok = 0,
    fails = [],
    miss = {};
  toast("Importing sales…");
  for (var i = has ? 1 : 0; i < rows.length; i++) {
    var r = rows[i],
      nm = (r[cn] || "").trim(),
      qty = parseFloat((r[cq] || "").replace(/[^0-9.\-]/g, "")),
      p = P.find(function (z) {
        return z.name.toLowerCase() === nm.toLowerCase();
      });
    if (!nm || !(qty > 0)) continue;
    var dmn = !p
      ? MENU.find(function (d) {
          return d.name.toLowerCase() === nm.toLowerCase();
        })
      : null;
    if (!p && !dmn) {
      miss[nm] = 1;
      continue;
    }
    var pe =
        cp >= 0 && r[cp] ? parseFloat(r[cp].replace(/[^0-9.]/g, "")) : +(p || dmn).sell_price || 0,
      x = { price: pe || 0, noload: true };
    if (cd >= 0 && /^\d{4}-\d{2}-\d{2}/.test(r[cd] || "")) {
      var mt = (r[cd].match(/[ T](\d{1,2}:\d{2})/) || [])[1] || (ct >= 0 ? r[ct] : "");
      x.created_at = wh(r[cd].slice(0, 10), mt);
    }
    try {
      if (dmn)
        await sellDish(
          dmn,
          qty,
          pe || 0,
          x.created_at ? { created_at: x.created_at } : {},
          deduct,
          true,
        );
      else if (deduct) await take(p, qty, "sold", null, x);
      else await logSale(p, qty, "sold", x, false);
      ok++;
    } catch (e) {
      fails.push(nm + ": " + (e.message || "failed"));
    }
  }
  await load();
  var ms = Object.keys(miss);
  toast(
    importSummary(
      ok,
      "sale",
      fails,
      ms.length ? ". Not in your stock list: " + ms.slice(0, 4).join(", ") : "",
    ),
  );
}
function range() {
  var n = Date.now();
  if (per === "30") return { a: n - 30 * 864e5, b: n + 1, pa: n - 60 * 864e5, pb: n - 30 * 864e5 };
  if (per === "ALL") return { a: 0, b: n + 1, pa: 0, pb: 0 };
  if (per.indexOf("Y:") === 0) {
    var yr = +per.slice(2);
    return {
      a: new Date(yr, 0, 1).getTime(),
      b: new Date(yr + 1, 0, 1).getTime(),
      pa: new Date(yr - 1, 0, 1).getTime(),
      pb: new Date(yr, 0, 1).getTime(),
    };
  }
  var y = +per.slice(0, 4),
    m = +per.slice(5) - 1;
  return {
    a: new Date(y, m, 1).getTime(),
    b: new Date(y, m + 1, 1).getTime(),
    pa: new Date(y, m - 1, 1).getTime(),
    pb: new Date(y, m, 1).getTime(),
  };
}
function tot2(type, fld, a, b) {
  return M.filter(function (m) {
    var t = new Date(m.created_at).getTime();
    return m.type === type && t >= a && t < b;
  }).reduce(function (s, m) {
    return s + +(m[fld] || 0);
  }, 0);
}
function delta(c, p, good) {
  if (!p) return "";
  var d = Math.round(((c - p) / Math.abs(p)) * 100);
  if (!d) return " · same as prior";
  return (
    '<span style="color:' +
    (d > 0 === good ? "var(--sage2)" : "var(--red)") +
    ';font-weight:600"> ' +
    (d > 0 ? "▲ " : "▼ ") +
    Math.abs(d) +
    "% vs prior</span>"
  );
}
function statsP(a, b) {
  var o = {};
  P.forEach(function (p) {
    o[p.id] = { p: p, sold: 0, used: 0, rev: 0, cogs: 0, waste: 0, wq: 0 };
  });
  M.forEach(function (m) {
    var r = o[m.product_id],
      t = new Date(m.created_at).getTime();
    if (!r || t < a || t >= b) return;
    if (m.type === "sold") {
      r.sold += +m.qty;
      r.rev += +m.revenue;
      r.cogs += +m.value;
    }
    if (m.type === "used") r.used += +m.qty;
    if (m.type === "wasted") {
      r.waste += +m.value;
      r.wq += +m.qty;
    }
  });
  return Object.keys(o).map(function (k) {
    var r = o[k];
    r.profit = r.rev - r.cogs - r.waste;
    return r;
  });
}
function V_insights() {
  var R = range(),
    a = R.a,
    b = R.b,
    S = statsP(a, b),
    lab = {
      received: "Received",
      sold: "Sold",
      used: "Used",
      wasted: "Wasted",
      adjusted: "Adjusted",
    };
  var rev = tot2("sold", "revenue", a, b),
    cogs = tot2("sold", "value", a, b),
    wst = tot2("wasted", "value", a, b),
    spend = tot2("received", "value", a, b),
    gp = rev - cogs,
    net = gp - wst;
  var prv = tot2("sold", "revenue", R.pa, R.pb),
    pw = tot2("wasted", "value", R.pa, R.pb),
    pn = prv - tot2("sold", "value", R.pa, R.pb) - pw;
  var mo = [];
  for (var i = 0; i < 12; i++) {
    var d = new Date();
    d.setDate(1);
    d.setMonth(d.getMonth() - i);
    mo.push([
      d.getFullYear() + "-" + ("0" + (d.getMonth() + 1)).slice(-2),
      d.toLocaleString("en-US", { month: "long", year: "numeric" }),
    ]);
  }
  var yrs = [0, 1, 2, 3]
      .map(function (k) {
        var y = new Date().getFullYear() - k;
        return (
          '<option value="Y:' +
          y +
          '"' +
          (per === "Y:" + y ? " selected" : "") +
          ">" +
          y +
          "</option>"
        );
      })
      .join(""),
    opts =
      '<option value="30"' +
      (per === "30" ? " selected" : "") +
      '>Last 30 days</option><option value="ALL"' +
      (per === "ALL" ? " selected" : "") +
      '>All time</option><optgroup label="Years">' +
      yrs +
      '</optgroup><optgroup label="Months">' +
      mo
        .map(function (x) {
          return (
            '<option value="' +
            x[0] +
            '"' +
            (per === x[0] ? " selected" : "") +
            ">" +
            x[1] +
            "</option>"
          );
        })
        .join("") +
      "</optgroup>";
  var hs = S.some(function (r) {
      return r.sold > 0;
    }),
    qf = function (r) {
      return hs ? r.sold : r.used;
    };
  var top = S.filter(function (r) {
    return qf(r) > 0;
  })
    .sort(function (x, y) {
      return qf(y) - qf(x);
    })
    .slice(0, 6)
    .map(function (r) {
      return [r.p.name, qf(r)];
    });
  var earn = S.filter(function (r) {
    return r.profit > 0;
  })
    .sort(function (x, y) {
      return y.profit - x.profit;
    })
    .slice(0, 6)
    .map(function (r) {
      return [r.p.name, r.profit];
    });
  var lose = S.filter(function (r) {
    return r.profit < 0;
  })
    .sort(function (x, y) {
      return x.profit - y.profit;
    })
    .slice(0, 6);
  var w = M.filter(function (m) {
    var t = new Date(m.created_at).getTime();
    return m.type === "wasted" && t >= a && t < b;
  });
  var a2 =
      a ||
      Math.min.apply(
        null,
        M.map(function (m) {
          return new Date(m.created_at).getTime();
        }).concat([Date.now()]),
      ),
    e2 = Math.min(b, Date.now() + 1),
    nb = Math.max(1, Math.min(31, Math.ceil((e2 - a2) / 864e5))),
    wd = (e2 - a2) / nb,
    bk = [],
    bc = [],
    bw = [];
  for (var j = 0; j < nb; j++) {
    bk.push(0);
    bc.push(0);
    bw.push(0);
  }
  M.forEach(function (m) {
    var t = new Date(m.created_at).getTime();
    if ((m.type === "sold" || m.type === "wasted") && t >= a2 && t < e2) {
      var k = Math.min(nb - 1, Math.floor((t - a2) / wd));
      if (m.type === "sold") {
        bk[k] += +m.revenue;
        bc[k] += +m.value;
      } else bw[k] += +m.value;
    }
  });
  var bp = bk.map(function (v, i) {
    return v - bc[i] - bw[i];
  });
  var mx = Math.max.apply(null, bk.concat([1])),
    chart =
      '<div style="display:flex;align-items:flex-end;gap:3px;height:90px">' +
      bk
        .map(function (v) {
          return (
            '<div title="' +
            money(v) +
            '" style="flex:1;background:var(--sage);border-radius:3px 3px 0 0;height:' +
            Math.max(2, (v / mx) * 100) +
            '%"></div>'
          );
        })
        .join("") +
      "</div>";
  var pr = P.filter(function (p) {
    return +p.sell_price > 0;
  })
    .map(function (p) {
      var k = ucost(p),
        mg = p.sell_price - k;
      return { p: p, k: k, mg: mg, pc: mg / p.sell_price };
    })
    .sort(function (x, y) {
      return y.pc - x.pc;
    });
  var ss = S.filter(function (r) {
      return r.sold > 0 && +r.p.sell_price > 0;
    }).map(function (r) {
      return { r: r, um: (r.rev - r.cogs) / r.sold };
    }),
    avgU = ss.length
      ? ss.reduce(function (x, y) {
          return x + y.r.sold;
        }, 0) / ss.length
      : 0,
    avgM = ss.length
      ? ss.reduce(function (x, y) {
          return x + y.um;
        }, 0) / ss.length
      : 0,
    quad = { Stars: [], Plowhorses: [], Puzzles: [], Dogs: [] },
    tip = {
      Stars: "Popular and profitable. Keep them stocked and visible.",
      Plowhorses: "Popular but thin margin. Raise the price a little or cut the cost.",
      Puzzles: "Great margin, low sales. Promote or bundle them.",
      Dogs: "Low sales and low margin. Consider dropping them.",
    },
    acts = [],
    rv = {};
  ss.forEach(function (x) {
    quad[
      x.r.sold >= avgU ? (x.um >= avgM ? "Stars" : "Plowhorses") : x.um >= avgM ? "Puzzles" : "Dogs"
    ].push(x.r.p.name);
  });
  M.forEach(function (m) {
    var t = new Date(m.created_at).getTime();
    if (m.type === "received" && t >= a && t < b)
      rv[m.product_id] = (rv[m.product_id] || 0) + +m.value;
  });
  S.forEach(function (r) {
    var rr = rv[r.p.id] || 0;
    if (rr > 0 && r.waste >= 5 && r.waste / rr >= 0.15)
      acts.push([
        "r",
        "Order less " + r.p.name,
        "You threw away " +
          money(r.waste) +
          ", about " +
          Math.round((r.waste / rr) * 100) +
          "% of what you bought. Cut the order size or order more often.",
      ]);
  });
  ss.filter(function (x) {
    return x.r.sold >= avgU && x.um < avgM;
  })
    .sort(function (x, y) {
      return y.r.sold - x.r.sold;
    })
    .slice(0, 2)
    .forEach(function (x) {
      acts.push([
        "g",
        "Raise the price of " + x.r.p.name,
        "It sells well but earns only " +
          money(x.um) +
          " per " +
          x.r.p.unit +
          ". A 5% increase adds about " +
          money(x.r.rev * 0.05) +
          " this period.",
      ]);
    });
  priceInfo()
    .filter(function (x) {
      return x.ch >= 0.1;
    })
    .slice(0, 2)
    .forEach(function (x) {
      acts.push([
        "r",
        "Check " + x.p.name + " pricing",
        "Cost per " +
          x.p.unit +
          " rose " +
          Math.round(x.ch * 100) +
          "% on the last delivery. Ask another supplier for a quote.",
      ]);
    });
  var HM = heatmap(a, b),
    c30 = Date.now() - 30 * 864e5,
    hist =
      M.length &&
      Date.now() -
        Math.min.apply(
          null,
          M.map(function (m) {
            return new Date(m.created_at).getTime();
          }),
        ) >
        30 * 864e5;
  HM.tips.forEach(function (x) {
    acts.push(["g", x[0], x[1]]);
  });
  var slow = P.map(function (p) {
      return {
        p: p,
        v: tot(p) * ucost(p),
        act: M.some(function (m) {
          return (
            m.product_id === p.id &&
            (m.type === "sold" || m.type === "used" || m.type === "wasted") &&
            new Date(m.created_at).getTime() > c30
          );
        }),
      };
    })
      .filter(function (x) {
        return x.v > 0 && !x.act;
      })
      .sort(function (x, y) {
        return y.v - x.v;
      })
      .slice(0, 6),
    slowTot = slow.reduce(function (x, y) {
      return x + y.v;
    }, 0);
  if (hist && slow.length)
    acts.push([
      "g",
      "Cash tied up in slow stock: " + money(slowTot),
      "Nothing has sold, been used, or been thrown away in 30 days for " +
        slow
          .slice(0, 3)
          .map(function (x) {
            return x.p.name;
          })
          .join(", ") +
        ". Pause reordering, run a promotion, or ask the supplier to take it back.",
    ]);
  var tp = group(
      M.filter(function (m) {
        var t = new Date(m.created_at).getTime();
        return m.type === "received" && t >= a && t < b;
      }),
      function (m) {
        return m.reason || "No supplier";
      },
    ),
    tps = tp.reduce(function (x, y) {
      return x + y[1];
    }, 0);
  if (tp.length > 1 && tp[0][1] / tps > 0.6)
    acts.push([
      "g",
      Math.round((tp[0][1] / tps) * 100) + "% of your purchasing is with " + tp[0][0],
      "That is leverage and risk. Ask for a volume discount, and line up a backup supplier for your top items.",
    ]);
  var split_h =
    rev > 0
      ? '<div class="card" style="margin-top:12px"><h3 style="margin-top:0">Where each dollar of sales goes</h3><div style="display:flex;height:22px;border-radius:6px;overflow:hidden">' +
        [
          [cogs, "var(--gold)"],
          [wst, "var(--red)"],
          [Math.max(0, net), "var(--sage)"],
        ]
          .map(function (x) {
            return (
              '<div style="width:' +
              Math.max(0, (x[0] / rev) * 100) +
              "%;background:" +
              x[1] +
              '"></div>'
            );
          })
          .join("") +
        '</div><div class="row mut" style="margin-top:8px;gap:16px"><span style="color:var(--gold)">■ Ingredients ' +
        Math.round((cogs / rev) * 100) +
        '¢</span><span style="color:var(--red)">■ Waste ' +
        Math.round((wst / rev) * 100) +
        '¢</span><span style="color:var(--sage2)">■ Left over ' +
        Math.round((net / rev) * 100) +
        '¢</span></div><div class="mut">Before labor, rent, and other costs.</div></div>'
      : "";
  var ai_h =
    '<div class="card" style="margin-top:12px"><div class="row sp"><span><b>AI recommendations</b><br><span class="mut">Specific ideas based on your own numbers</span></span><button class="pri" data-a="insai">Analyze my business</button></div><div id="aiins" style="margin-top:10px">' +
    aiCached() +
    "</div></div>";
  var pcr = priceInfo().filter(function (x) {
      return x.ch >= 0.1;
    }),
    creepAmt = pcr.reduce(function (x, y) {
      return x + (y.last - y.prev) * y.q;
    }, 0),
    reprice = ss
      .filter(function (x) {
        return x.r.sold >= avgU && x.um < avgM;
      })
      .sort(function (x, y) {
        return y.r.rev - x.r.rev;
      })
      .slice(0, 3),
    repAmt = reprice.reduce(function (x, y) {
      return x + y.r.rev * 0.05;
    }, 0);
  var sv = [
      [
        "Waste you can likely avoid",
        wst * 0.3,
        "Cutting waste by about 30%: order smaller, rotate stock, prep to demand.",
      ],
      [
        "Supplier price increases",
        creepAmt,
        "Extra paid on the last delivery compared with the one before. Negotiate or switch.",
      ],
      [
        "Small price increases on top sellers",
        repAmt,
        "A 5% price rise on popular items with below-average margin.",
      ],
    ].filter(function (x) {
      return x[1] >= 1;
    }),
    svT = sv.reduce(function (x, y) {
      return x + y[1];
    }, 0);
  var sav_h =
    '<div class="card" style="margin-top:12px;border-left:4px solid var(--sage)"><div class="row sp"><span><span class="mut">ESTIMATED SAVINGS (ASSUMPTION-BASED)</span><div style="font-size:34px;font-weight:700;line-height:1.2;color:var(--sage2)">' +
    money(svT) +
    "</div></span>" +
    (hist && slowTot > 0
      ? '<span class="tag g">+ ' + money(slowTot) + " cash tied up in slow stock</span>"
      : "") +
    "</div>" +
    (sv.length
      ? sv
          .map(function (x) {
            return (
              '<div style="margin-top:10px"><div class="row sp"><span>' +
              x[0] +
              "</span><b>" +
              money(x[1]) +
              '</b></div><div class="bar" style="width:' +
              Math.max(3, (x[1] / svT) * 100) +
              '%"></div><div class="mut">' +
              x[2] +
              "</div></div>"
            );
          })
          .join("")
      : '<p class="mut" style="margin:8px 0 0">Log deliveries, sales, and waste for a few weeks and your savings opportunities appear here.</p>') +
    '<div class="mut" style="margin-top:10px">Estimates from your logged data, not guarantees.</div></div>';
  var wtop = group(w, function (m) {
      return m.product_name;
    }),
    wsum = wtop.reduce(function (x, y) {
      return x + y[1];
    }, 0),
    w3 = wtop.slice(0, 3).reduce(function (x, y) {
      return x + y[1];
    }, 0),
    tk_w =
      wtop.length >= 3 && wsum > 0
        ? "Three products account for " +
          Math.round((w3 / wsum) * 100) +
          "% of your recorded waste cost: " +
          wtop
            .slice(0, 3)
            .map(function (x) {
              return x[0];
            })
            .join(", ") +
          "."
        : wtop.length
          ? "Recorded waste cost: " + money(wsum) + "."
          : "No waste recorded in this period.",
    tk_s =
      prv > 0 && rev > 0
        ? "Sales are " +
          Math.abs(Math.round(((rev - prv) / prv) * 100)) +
          "% " +
          (rev >= prv ? "higher" : "lower") +
          " than the previous period."
        : rev > 0
          ? "Sales this period: " + money(rev) + "."
          : "";
  var kc = function (t, c) {
    return '<div class="card"><h3 style="margin-top:0">' + t + "</h3>" + c + "</div>";
  };
  var key_h =
    '<div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(320px,1fr));margin-top:14px">' +
    kc(
      "Sales and profit",
      rev > 0
        ? '<p style="margin:0 0 8px"><b>' + esc(tk_s) + "</b></p>" + lineChart(bk, bp)
        : '<div class="mut">Appears once sales are logged.</div>',
    ) +
    kc(
      "Where waste cost comes from",
      '<p style="margin:0 0 8px"><b>' + esc(tk_w) + "</b></p>" + bars(wtop.slice(0, 5)),
    ) +
    "</div>";
  var us = S.filter(function (r) {
      return r.sold + r.used + r.wq > 0;
    })
      .sort(function (x, y) {
        return y.sold + y.used + y.wq - (x.sold + x.used + x.wq);
      })
      .slice(0, 6),
    usage_h = us.length
      ? us
          .map(function (r) {
            var t = r.sold + r.used + r.wq;
            return (
              '<div style="margin-bottom:10px"><div class="row sp"><span>' +
              esc(r.p.name) +
              '</span><span class="mut">' +
              num(t) +
              " " +
              esc(r.p.unit) +
              '</span></div><div style="display:flex;height:10px;border-radius:5px;overflow:hidden;margin-top:4px"><div title="Sold" style="width:' +
              (r.sold / t) * 100 +
              '%;background:var(--sage)"></div><div title="Used" style="width:' +
              (r.used / t) * 100 +
              '%;background:var(--gold)"></div><div title="Wasted" style="width:' +
              (r.wq / t) * 100 +
              '%;background:var(--red)"></div></div></div>'
            );
          })
          .join("") +
        '<div class="row mut" style="gap:14px"><span style="color:var(--sage)">■ Sold</span><span style="color:var(--gold)">■ Used in dishes and prep</span><span style="color:var(--red)">■ Wasted</span></div>'
      : '<div class="mut">Appears once you log sales, usage, or waste.</div>';
  var dh = menuStats(a, b).sort(function (x, y) {
    return y.rev - y.cogs - (x.rev - x.cogs);
  });
  dh.filter(function (d) {
    return d.sold > 0 && d.rev > 0 && (d.rev - d.cogs) / d.rev < 0.3;
  })
    .slice(0, 2)
    .forEach(function (d) {
      acts.push([
        "g",
        "Reprice or re-cost " + d.name,
        "Margin is only " +
          Math.round(((d.rev - d.cogs) / d.rev) * 100) +
          "%. Raise the price, shrink the portion, or find a cheaper ingredient.",
      ]);
    });
  var dish_h = dh.length
    ? "<h3>Menu items</h3>" +
      dh
        .map(function (d) {
          var pf = d.rev - d.cogs,
            pc = d.rev ? pf / d.rev : 0;
          return (
            '<div class="item"><span><b>' +
            esc(d.name) +
            '</b><br><span class="mut">' +
            num(d.sold) +
            " sold · " +
            money(d.rev) +
            " revenue · " +
            money(d.cogs) +
            ' ingredient cost</span></span><span class="tag ' +
            (pc < 0 ? "r" : pc < 0.3 ? "g" : "") +
            '">' +
            money(pf) +
            " profit · " +
            Math.round(pc * 100) +
            "%</span></div>"
          );
        })
        .join("")
    : "";
  var acts_h = acts.length
    ? acts
        .slice(0, 6)
        .map(function (x) {
          return (
            '<div class="item" style="border-left:4px solid ' +
            (x[0] === "r" ? "var(--red)" : "var(--gold)") +
            '"><span><b>' +
            esc(x[1]) +
            '</b><br><span class="mut">' +
            esc(x[2]) +
            "</span></span></div>"
          );
        })
        .join("")
    : '<div class="card mut">No action items yet. After a few weeks of deliveries, sales, and waste, specific recommendations appear here.</div>';
  var me_h =
    ss.length >= 4
      ? '<h3>Menu engineering</h3><div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(220px,1fr))">' +
        Object.keys(quad)
          .map(function (k) {
            return (
              '<div class="card"><b>' +
              k +
              '</b> <span class="mut">(' +
              quad[k].length +
              ')</span><p class="mut" style="margin:4px 0 8px">' +
              tip[k] +
              "</p>" +
              (quad[k].slice(0, 6).map(esc).join(", ") || '<span class="mut">None</span>') +
              "</div>"
            );
          })
          .join("") +
        "</div>"
      : "";
  var hd = function (t) {
      return '<h3 style="margin-top:0">' + t + "</h3>";
    },
    card = function (t, c) {
      return '<div class="card">' + hd(t) + c + "</div>";
    };
  // Findings are needed for the Summary's top 3 and the To do tab count (and the Mark done buttons use FIND).
  var F = FIN.findings({ P: P, B: B, M: M, now: Date.now() });
  FIND = F.items;
  var openF = F.items.filter(function (x) {
    var d = DEC.find(function (z) {
      return z.key === x.key;
    });
    return !d || d.status === "open" || d.status === "testing";
  });
  var tabs = [
      ["summary", "Summary"],
      ["month", "Month end"],
      ["todo", "To do"],
      ["charts", "Charts"],
      ["menu", "Menu & prices"],
      ["history", "History"],
    ],
    tab = tabs.some(function (t) {
      return t[0] === itab;
    })
      ? itab
      : "summary";
  var head =
    '<div class="row sp" style="margin-bottom:10px"><h2 style="margin:0">Business decisions</h2><span class="row"><select id="per" style="width:auto">' +
    opts +
    '</select><button data-a="expm">Export CSV</button></span></div>' +
    '<div class="tabs">' +
    tabs
      .map(function (t) {
        return (
          '<button data-a="itab" data-id="' +
          t[0] +
          '"' +
          (t[0] === tab ? ' class="on"' : "") +
          ">" +
          t[1] +
          (t[0] === "todo" && openF.length
            ? ' <span class="tag r">' + openF.length + "</span>"
            : "") +
          "</button>"
        );
      })
      .join("") +
    "</div>";
  var noSales = rev
    ? ""
    : '<div class="card mut" style="margin-bottom:12px">No sales logged for this period. Log them in the Sales tab or import them from your POS to see revenue and profit.</div>';
  var stats =
    '<div class="grid">' +
    stat(money(rev), "Revenue" + delta(rev, prv, true)) +
    stat(
      rev ? Math.round((cogs / rev) * 100) + "%" : "–",
      "Food cost · " + money(cogs) + " of ingredients",
      rev && cogs / rev > 0.35 ? "var(--gold)" : "",
    ) +
    stat(money(wst), "Waste" + delta(wst, pw, false), wst ? "var(--red)" : "") +
    stat(money(net), "Profit after waste" + delta(net, pn, true), net < 0 ? "var(--red)" : "") +
    "</div>";
  var body;
  if (tab === "summary") {
    var col = { High: "var(--red)", Medium: "var(--gold)", Low: "var(--mut)" };
    body =
      noSales +
      stats +
      "<h3>Top things to act on</h3>" +
      (openF.length
        ? openF
            .slice(0, 3)
            .map(function (x) {
              return (
                '<div class="item" style="border-left:4px solid ' +
                col[x.pri] +
                '"><span><b>' +
                esc(x.title) +
                '</b><br><span class="mut">' +
                esc(x.what) +
                "</span></span>" +
                (x.impact.amt != null
                  ? '<span class="tag">' + FIN.$(x.impact.amt) + "</span>"
                  : "") +
                "</div>"
              );
            })
            .join("") +
          '<button data-a="itab" data-id="todo">' +
          (openF.length > 3
            ? "See all " + openF.length + " and the evidence"
            : "See the evidence and mark done") +
          "</button>"
        : '<div class="card" style="border-left:4px solid var(--sage)"><b>Nothing needs attention.</b> <span class="mut">Your recorded data shows no problems right now.</span></div>') +
      sav_h +
      key_h;
  } else if (tab === "month") {
    body = monthTab();
  } else if (tab === "todo") {
    body = dcHtml() + "<h3>More ideas</h3>" + acts_h + ai_h;
  } else if (tab === "charts") {
    body =
      noSales +
      '<div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(300px,1fr))">' +
      card(
        "Where your sales dollars go",
        rev > 0
          ? waterfall(rev, cogs, wst)
          : '<div class="mut">Appears once sales are logged.</div>',
      ) +
      card(
        "Sales and profit trend",
        rev > 0 ? lineChart(bk, bp) : '<div class="mut">Appears once sales are logged.</div>',
      ) +
      card("Busy hours", HM.html) +
      card("Where each product goes", usage_h) +
      card(
        "Waste by category",
        donut(
          group(w, function (m) {
            return (prod(m.product_id) || {}).category || "Other";
          }),
        ),
      ) +
      card("Where purchasing money goes", donut(tp)) +
      card("Making the most money", bars(earn)) +
      card(
        "Cash tied up in slow stock",
        hist
          ? slow.length
            ? bars(
                slow.map(function (x) {
                  return [x.p.name, x.v];
                }),
              )
            : '<div class="mut">No slow stock. Everything is moving.</div>'
          : '<div class="mut">Appears after 30 days of history.</div>',
      ) +
      card(
        "Costliest waste",
        bars(
          group(w, function (m) {
            return m.product_name;
          }),
        ),
      ) +
      card(
        "Losing money",
        lose.length
          ? lose
              .map(function (r) {
                return (
                  '<div class="row sp" style="margin-bottom:8px"><span>' +
                  esc(r.p.name) +
                  '</span><span class="tag r">' +
                  money(r.profit) +
                  "</span></div>"
                );
              })
              .join("")
          : '<div class="mut">No products are losing money.</div>',
      ) +
      "</div>";
  } else if (tab === "menu") {
    body =
      (dish_h || "") +
      (me_h || "") +
      "<h3>Price vs cost</h3>" +
      (pr
        .map(function (r) {
          return (
            '<div class="item"><span><b>' +
            esc(r.p.name) +
            '</b><br><span class="mut">Cost ' +
            money(r.k) +
            " · Sells " +
            money(r.p.sell_price) +
            " per " +
            esc(r.p.unit) +
            '</span></span><span class="tag ' +
            (r.pc < 0 ? "r" : r.pc < 0.3 ? "g" : "") +
            '">' +
            money(r.mg) +
            " margin · " +
            Math.round(r.pc * 100) +
            "%</span></div>"
          );
        })
        .join("") ||
        '<div class="card mut">Add sell prices (Stock, then tap a product, then Edit) to see margins.</div>');
  } else {
    body =
      decHist() +
      "<h3>History</h3>" +
      (M.filter(function (m) {
        var t = new Date(m.created_at).getTime();
        return t >= a && t < b;
      })
        .slice(0, 60)
        .map(function (m) {
          return (
            '<div class="item"><span><b>' +
            esc(m.product_name) +
            '</b> <span class="mut">' +
            lab[m.type] +
            " " +
            num(m.qty) +
            (m.reason ? " · " + esc(m.reason) : "") +
            (whoDid(m) ? " · by " + esc(whoDid(m)) : "") +
            '</span></span><span class="mut">' +
            (+m.revenue ? money(m.revenue) + " · " : "") +
            ago(m.created_at) +
            "</span></div>"
          );
        })
        .join("") || '<div class="card mut">Nothing recorded in this period.</div>');
  }
  return head + body;
}
function V_sales() {
  if (!P.length && !MENU.length)
    return needProducts(
      "Sales",
      "Sales are matched to your products, so add what you stock before logging or importing sales.",
    );
  var td = ld(),
    r = M.filter(function (m) {
      return m.type === "sold" || m.type === "used";
    }).slice(0, 20);
  return (
    '<div class="row sp" style="margin-bottom:12px"><h2 style="margin:0">Sales</h2>' +
    menuBtn() +
    // What a café sells most is its menu, so menu items come first; then products A–Z.
    '</div><form id="sf" class="card form"><label>What sold<select name="pid">' +
    (MENU.length ? '<optgroup label="Menu items">' + menuOpts() + "</optgroup>" : "") +
    '<optgroup label="Products">' +
    P.slice()
      .sort(function (a, b) {
        return a.name.localeCompare(b.name);
      })
      .map(function (p) {
        return "<option value='" + p.id + "'>" + esc(p.name) + "</option>";
      })
      .join("") +
    "</optgroup>" +
    '</select></label><label>Type<select name="type"><option value="sold">Sold</option><option value="used">Used in kitchen (no sale)</option></select></label><label>Quantity<input name="qty" type="number" step="any" min="0" required></label><label>Price each ($)<input name="price" type="number" step="0.01" min="0" placeholder="Uses product price" value="' +
    (function () {
      var first = MENU.length ? MENU[0] : P[0];
      return first && +first.sell_price ? first.sell_price : "";
    })() +
    '"></label><label>Date<input name="date" type="date" value="' +
    td +
    '"></label><label class="row" style="font-weight:500"><input name="deduct" type="checkbox" checked style="width:auto"> Remove from stock</label><div><button class="pri" type="submit">Log it</button></div></form>' +
    '<h3>Paste sales (AI)</h3><div class="card"><p class="mut" style="margin-top:0">Paste a POS summary, a daily sales list, or notes. AI reads it and you confirm every row before anything is saved.</p><textarea id="ast" rows="4" placeholder="Latte x 42, Croissant 18 @ 3.75, Cold brew 9"></textarea><div class="row" style="margin-top:8px"><button class="pri" data-a="asread">Read with AI</button></div><div id="asout" style="margin-top:10px"></div></div><h3>Import sales (CSV)</h3><div class="card"><p class="mut" style="margin-top:0">Export sales from your POS or spreadsheet. Columns: name, qty, price (each, optional), date (YYYY-MM-DD, optionally with a time like 2026-11-20 14:35, or a separate time column). Times unlock the busy-hours view. Names must match your stock list. Leave "remove from stock" off when importing past sales that stock counts already reflect.</p><textarea id="st" rows="4" placeholder="name,qty,price,date&#10;Croissants,14,3.75,2026-11-20"></textarea><div class="row" style="margin-top:8px"><input id="sf2" type="file" accept=".csv,.txt" style="width:auto"><label class="row" style="font-weight:500;margin:0"><input id="sded" type="checkbox" style="width:auto"> Also remove from stock</label><button class="pri" data-a="simp">Import sales</button></div></div>' +
    "<h3>Recent</h3>" +
    (r
      .map(function (m) {
        return (
          '<div class="item"><span><b>' +
          esc(m.product_name) +
          '</b> <span class="mut">' +
          (m.type === "sold" ? "Sold " : "Used ") +
          num(m.qty) +
          " · " +
          ago(m.created_at) +
          "</span></span>" +
          '<span class="row">' +
          (m.type === "sold" && ROLE === "owner"
            ? '<span class="tag">' + money(m.revenue) + "</span>"
            : "") +
          fixBtn(m) +
          "</span></div>"
        );
      })
      .join("") || '<div class="card mut">No sales logged yet.</div>')
  );
}
async function undoable(p, msg, run) {
  var sn = bs(p).map(function (b) {
    return Object.assign({}, b);
  });
  await run();
  var mid = take.last,
    qid = take.queued;
  await refresh();
  if (qid)
    // Saved offline and not sent yet: undo just takes it back off this phone.
    return toast(msg() + " · saved on this phone", async function () {
      unqueue(qid);
      B = B.filter(function (b) {
        return b.product_id !== p.id;
      }).concat(sn);
      M = M.filter(function (m) {
        return m.id !== qid;
      });
      saveSnapshot();
    });
  toast(msg(), async function () {
    var u = await sb.from("batches").upsert(sn);
    if (u.error) throw u.error;
    if (mid) await sb.from("movements").delete().eq("id", mid);
  });
}
function sellP(p, n, pr) {
  return undoable(
    p,
    function () {
      return (
        "Sold " +
        n +
        " " +
        p.unit +
        " of " +
        p.name +
        cmoney(n * pr, " · ") +
        (pr || !can("costs") ? "" : " · no sell price set")
      );
    },
    function () {
      return take(p, n, "sold", null, { price: pr, noload: true });
    },
  );
}
function wasteP(p, n, why) {
  var v = 0;
  return undoable(
    p,
    function () {
      return (
        "Threw away " + n + " " + p.unit + " of " + p.name + cmoney(v, " · ", " logged as waste")
      );
    },
    async function () {
      await take(p, n, "wasted", why, { noload: true });
      v = take.val;
    },
  );
}
function editP(p) {
  var nm = SU.map(function (x) {
      return x.name;
    }),
    cur =
      (
        SU.find(function (x) {
          return x.id === p.supplier_id;
        }) || {}
      ).name || "None";
  ask(
    "Edit " + p.name,
    [
      { k: "name", l: "Name", v: p.name },
      {
        k: "category",
        l: "Category",
        options: CATS.concat(CATS.indexOf(p.category) < 0 ? [p.category] : []),
        v: p.category,
      },
      { k: "unit", l: "Unit", v: p.unit },
      { k: "supplier", l: "Supplier", options: ["None"].concat(nm), v: cur },
      { k: "min_qty", l: "Minimum stock (reorder alert)", t: "number", v: p.min_qty },
      { k: "sell_price", l: "Sell price per unit ($)", t: "number", v: p.sell_price },
    ]
      .concat(
        areasReady()
          ? [{ k: "area", l: "Storage area (for counts), e.g. Walk-in cooler", v: p.area || "" }]
          : [],
      )
      .concat(
        packReady()
          ? [
              {
                k: "pack_unit",
                l: "Comes in (pack your supplier sells), e.g. case",
                v: p.pack_unit || "",
              },
              {
                k: "pack_size",
                l: "How many " + p.unit + " in one pack",
                t: "number",
                v: p.pack_size || "",
              },
            ]
          : [],
      ),
    async function (o) {
      var upd = {
        name: o.name.trim(),
        category: o.category,
        unit: o.unit.trim(),
        min_qty: +o.min_qty || 0,
        sell_price: +o.sell_price || 0,
        supplier_id:
          (
            SU.find(function (x) {
              return x.name === o.supplier;
            }) || {}
          ).id || null,
      };
      if ("area" in o) upd.area = o.area.trim() || null;
      if ("pack_unit" in o) {
        var pu = o.pack_unit.trim() ? normUnit(o.pack_unit) : "",
          ps = +o.pack_size;
        if (pu && !(ps > 0)) return toast("Enter how many " + p.unit + " come in one " + pu + ".");
        if (pu && pu.toLowerCase() === normUnit(upd.unit).toLowerCase())
          return toast("The pack should be different from the stock unit (" + upd.unit + ").");
        upd.pack_unit = pu || null;
        upd.pack_size = pu ? ps : null;
      }
      var r = await sb.from("products").update(upd).eq("id", p.id);
      if (r.error) return toast(r.error.message);
      await refresh();
      toast("Saved");
    },
  );
}
function ptd(v) {
  return v && v.indexOf("m:") === 0
    ? MENU.find(function (d) {
        return "m:" + d.id === v;
      })
    : prod(v);
}
function menuOpts(sel) {
  return MENU.map(function (d) {
    return (
      "<option value='m:" +
      d.id +
      "'" +
      ("m:" + d.id === sel ? " selected" : "") +
      ">" +
      esc(d.name) +
      "</option>"
    );
  }).join("");
}
function menuCost(d) {
  return MING.filter(function (g) {
    return g.menu_item_id === d.id;
  }).reduce(function (a, g) {
    var p = prod(g.product_id);
    return a + (p ? g.qty * ucost(p) : 0);
  }, 0);
}
function menuStats(a, b) {
  var o = {};
  M.forEach(function (m) {
    var t = new Date(m.created_at).getTime();
    if (m.type !== "sold" || !m.menu_item_id || t < a || t >= b) return;
    var r =
      o[m.menu_item_id] || (o[m.menu_item_id] = { name: m.product_name, sold: 0, rev: 0, cogs: 0 });
    r.sold += +m.qty;
    r.rev += +m.revenue;
    r.cogs += +m.value;
  });
  return Object.keys(o).map(function (k) {
    return o[k];
  });
}
async function sellDish(d, n, pr, x, deduct, noload) {
  var ing = MING.filter(function (g) {
    return g.menu_item_id === d.id;
  });
  if (!ing.length) throw new Error("This menu item has no ingredients.");
  var snaps = [],
    cost = 0,
    short = [],
    cx = x && x.created_at ? { created_at: x.created_at } : {};
  take.ids = [];
  ing.forEach(function (g) {
    var p = prod(g.product_id);
    if (p)
      bs(p).forEach(function (b) {
        snaps.push(Object.assign({}, b));
      });
  });
  for (var g of ing) {
    var p = prod(g.product_id);
    if (!p) continue;
    var need = g.qty * n;
    if (deduct) {
      if (tot(p) < need) short.push(p.name);
      await take(p, need, "used", "Menu: " + d.name, Object.assign({ noload: true }, cx));
      cost += take.val;
    } else cost += need * ucost(p);
  }
  var dm = histErr(
      await mv(
        { id: null, name: d.name },
        "sold",
        n,
        cost,
        null,
        Object.assign({ revenue: n * pr, menu_item_id: d.id }, cx),
      ),
    ),
    ids = (take.ids || []).slice();
  take.ids = null;
  if (dm.data) ids.push(dm.data.id);
  if (!noload) {
    await reload(cx);
    toast(
      "Sold " +
        n +
        " " +
        d.name +
        " · " +
        money(n * pr) +
        (short.length ? " · short on " + short.join(", ") : ""),
      async function () {
        if (snaps.length) {
          var u = await sb.from("batches").upsert(snaps);
          if (u.error) throw u.error;
        }
        if (ids.length) await sb.from("movements").delete().in("id", ids);
      },
    );
  }
}
function menuForm(d) {
  d = d || {};
  var ing = d.id
      ? MING.filter(function (g) {
          return g.menu_item_id === d.id;
        })
      : [],
    lab = function (p) {
      return p.name + " (" + p.unit + ")";
    },
    opts = ["—"].concat(P.map(lab)),
    f = [
      { k: "name", l: "Menu item name", v: d.name },
      { k: "sell_price", l: "Sell price ($)", t: "number", v: d.sell_price },
    ];
  for (var i = 0; i < 6; i++) {
    var g = ing[i],
      p = g && prod(g.product_id);
    f.push(
      { k: "i" + i, l: "Ingredient " + (i + 1), options: opts, v: p ? lab(p) : "—" },
      { k: "q" + i, l: "Amount per serving, in its stock unit", t: "number", v: g ? g.qty : "" },
    );
  }
  ask(
    d.id ? "Edit menu item" : "New menu item",
    f,
    async function (o) {
      var nm = (o.name || "").trim();
      if (!nm) return toast("Enter a name.");
      var rows = [];
      for (var i = 0; i < 6; i++) {
        var p = P.find(function (x) {
          return lab(x) === o["i" + i];
        });
        if (p && +o["q" + i] > 0)
          rows.push({ business_id: biz.id, product_id: p.id, qty: +o["q" + i] });
      }
      if (!rows.length) return toast("Add at least one ingredient with an amount.");
      var row = { name: nm, price: +o.sell_price || 0 },
        r = d.id
          ? await sb.from("menu_items").update(row).eq("id", d.id).select("id").single()
          : await sb
              .from("menu_items")
              .insert(Object.assign({ business_id: biz.id }, row))
              .select("id")
              .single();
      if (r.error) return toast(r.error.message);
      if (d.id) {
        var dd = await sb.from("menu_ingredients").delete().eq("menu_item_id", d.id);
        if (dd.error) return toast(dd.error.message);
      }
      rows.forEach(function (x) {
        x.menu_item_id = r.data.id;
      });
      var ri = await sb.from("menu_ingredients").insert(rows);
      if (ri.error) return toast(ri.error.message);
      await refresh();
      toast("Menu item saved");
    },
    "Save menu item",
  );
}
function V_menu() {
  return (
    '<div class="row sp" style="margin-bottom:6px"><h2 style="margin:0">Menu &amp; recipes</h2><button class="pri" data-a="madd">Add menu item</button></div><p class="mut" style="margin:0 0 14px">Build each dish from your stock. Selling a dish takes its ingredients out of stock and records the real cost, so you see profit per dish. This is optional: skip it if you only want to import sales from your POS.</p><div class="card" style="margin-bottom:14px"><b>Build your menu with AI</b><p class="mut" style="margin:2px 0 8px">Paste your menu from your POS (names and prices). AI drafts each recipe from the products you stock, and you just confirm.</p><textarea id="amt" rows="3" placeholder="Avocado toast 9.00, Latte 4.50, Blueberry muffin 3.75"></textarea><div class="row" style="margin-top:8px"><button class="pri" data-a="amread">Suggest recipes with AI</button></div><div id="amout" style="margin-top:10px"></div></div>' +
    (MENU.length
      ? MENU.map(function (d) {
          var ing = MING.filter(function (g) {
              return g.menu_item_id === d.id;
            }),
            c = menuCost(d),
            pr = +d.sell_price || 0,
            mg = pr - c;
          return (
            '<div class="item" style="display:block"><div class="row sp"><span><b>' +
            esc(d.name) +
            '</b><br><span class="mut">' +
            ing
              .map(function (g) {
                var p = prod(g.product_id);
                return p ? num(g.qty) + " " + esc(p.unit) + " " + esc(p.name) : "";
              })
              .join(" · ") +
            '</span></span><span class="row"><span class="tag ' +
            (pr && mg / pr < 0.3 ? "g" : "") +
            '">' +
            (pr ? money(mg) + " margin · " + Math.round((mg / pr) * 100) + "%" : "No price set") +
            "</span><b>" +
            money(pr) +
            '</b></span></div><div class="row" style="margin-top:8px"><span class="mut">Costs ' +
            money(c) +
            " to make</span><button data-a='dsell' data-id='" +
            d.id +
            "'>Sold…</button><button data-a='dedit' data-id='" +
            d.id +
            "'>Edit</button><button class='bad' data-a='ddel' data-id='" +
            d.id +
            "'>Delete</button></div></div>"
          );
        }).join("")
      : '<div class="card mut">No menu items yet. Click Add menu item, for example Avocado toast made from bread, avocado, and olive oil.</div>')
  );
}
function donut(a) {
  var t = a.reduce(function (x, y) {
    return x + y[1];
  }, 0);
  if (!t) return '<div class="mut">Nothing yet.</div>';
  var cs = ["#a64e48", "#94723c", "#66816d", "#46634e", "#b7a98a", "#7d8f84"],
    r = 40,
    C = 2 * Math.PI * r,
    off = 0,
    seg = a
      .slice(0, 6)
      .map(function (x, i) {
        var l = (x[1] / t) * C,
          c =
            '<circle r="' +
            r +
            '" cx="60" cy="60" fill="none" stroke="' +
            cs[i] +
            '" stroke-width="20" stroke-dasharray="' +
            l +
            " " +
            (C - l) +
            '" stroke-dashoffset="' +
            -off +
            '" transform="rotate(-90 60 60)"></circle>';
        off += l;
        return c;
      })
      .join("");
  return (
    '<div class="row" style="gap:16px"><svg width="120" height="120" viewBox="0 0 120 120">' +
    seg +
    '<text x="60" y="64" text-anchor="middle" font-size="14" font-weight="700" fill="#28332c">' +
    money(t) +
    "</text></svg><div>" +
    a
      .slice(0, 6)
      .map(function (x, i) {
        return (
          '<div class="mut"><span style="color:' +
          cs[i] +
          '">●</span> ' +
          esc(x[0]) +
          " " +
          Math.round((x[1] / t) * 100) +
          "%</div>"
        );
      })
      .join("") +
    "</div></div>"
  );
}
// Where each sales dollar goes, as labeled bars (plain HTML so labels never overlap or get cut off).
function waterfall(rev, cogs, wst) {
  var net = rev - cogs - wst,
    rows = [
      ["Sales", rev, "var(--sage)"],
      ["Ingredients", cogs, "var(--gold)"],
      ["Waste", wst, "var(--red)"],
      ["Left over", net, "var(--sage2)"],
    ];
  return (
    rows
      .map(function (x, i) {
        var pct = rev ? Math.round((x[1] / rev) * 100) : 0;
        return (
          '<div style="margin-bottom:12px"><div class="row sp"><span>' +
          x[0] +
          (i ? ' <span class="mut">' + pct + "%</span>" : "") +
          "</span><b>" +
          money(x[1]) +
          '</b></div><div class="bar" style="width:' +
          Math.max(2, Math.min(100, rev ? (Math.max(0, x[1]) / rev) * 100 : 0)) +
          "%;background:" +
          x[2] +
          '"></div></div>'
        );
      })
      .join("") + '<div class="mut">Before labor, rent, and other costs.</div>'
  );
}
function lineChart(r, p) {
  var W = 320,
    H = 110,
    n = r.length,
    mx = Math.max.apply(null, r.concat(p).concat([1])),
    mn = Math.min.apply(null, p.concat([0])),
    X = function (i) {
      return n > 1 ? 8 + (i * (W - 16)) / (n - 1) : W / 2;
    },
    Y = function (v) {
      return 8 + (H - 16) * (1 - (v - mn) / (mx - mn || 1));
    },
    pt = function (a) {
      return a
        .map(function (v, i) {
          return X(i) + "," + Y(v);
        })
        .join(" ");
    };
  return (
    '<svg viewBox="0 0 ' +
    W +
    " " +
    H +
    '" width="100%"><polyline points="' +
    X(0) +
    "," +
    Y(mn) +
    " " +
    pt(r) +
    " " +
    X(n - 1) +
    "," +
    Y(mn) +
    '" fill="rgba(102,129,109,.16)" stroke="none"></polyline><polyline points="' +
    pt(r) +
    '" fill="none" stroke="#66816d" stroke-width="2.5"></polyline><polyline points="' +
    pt(p) +
    '" fill="none" stroke="#94723c" stroke-width="2" stroke-dasharray="4 3"></polyline></svg><div class="row mut" style="gap:14px"><span style="color:#66816d">━ Sales</span><span style="color:#94723c">╌ Profit after ingredients and waste</span></div>'
  );
}
function scatter(ss, au, am) {
  var W = 320,
    H = 200,
    xm = Math.max.apply(
      null,
      ss
        .map(function (x) {
          return x.r.sold;
        })
        .concat([au * 2, 1]),
    ),
    ym = Math.max.apply(
      null,
      ss
        .map(function (x) {
          return x.um;
        })
        .concat([am * 2, 0.01]),
    ),
    yn = Math.min.apply(
      null,
      ss
        .map(function (x) {
          return x.um;
        })
        .concat([0]),
    ),
    X = function (v) {
      return 30 + (v / xm) * (W - 44);
    },
    Y = function (v) {
      return 10 + (H - 34) * (1 - (v - yn) / (ym - yn || 1));
    },
    tx = function (x, y, a, c, t) {
      return (
        '<text x="' +
        x +
        '" y="' +
        y +
        '" text-anchor="' +
        a +
        '" font-size="10" font-weight="700" fill="' +
        c +
        '">' +
        t +
        "</text>"
      );
    };
  return (
    '<svg viewBox="0 0 ' +
    W +
    " " +
    H +
    '" width="100%"><line x1="' +
    X(au) +
    '" x2="' +
    X(au) +
    '" y1="10" y2="' +
    (H - 24) +
    '" stroke="#d5dbd3" stroke-dasharray="4 3"></line><line x1="30" x2="' +
    (W - 14) +
    '" y1="' +
    Y(am) +
    '" y2="' +
    Y(am) +
    '" stroke="#d5dbd3" stroke-dasharray="4 3"></line>' +
    ss
      .slice(0, 14)
      .map(function (x) {
        var hp = x.r.sold >= au,
          hm = x.um >= am,
          c = hp && hm ? "#46634e" : hp ? "#94723c" : hm ? "#66816d" : "#a64e48";
        return (
          '<circle cx="' +
          X(x.r.sold) +
          '" cy="' +
          Y(x.um) +
          '" r="6" fill="' +
          c +
          '" opacity=".85"><title>' +
          esc(x.r.p.name) +
          '</title></circle><text x="' +
          (X(x.r.sold) + 9) +
          '" y="' +
          (Y(x.um) + 3) +
          '" font-size="9" fill="#68736b">' +
          esc(x.r.p.name.slice(0, 12)) +
          "</text>"
        );
      })
      .join("") +
    tx(W - 14, H - 6, "end", "#68736b", "More sold →") +
    tx(4, 12, "start", "#68736b", "↑ Profit per unit") +
    tx(W - 16, 22, "end", "#46634e", "STARS") +
    tx(W - 16, H - 30, "end", "#94723c", "PLOWHORSES") +
    tx(34, 22, "start", "#66816d", "PUZZLES") +
    tx(34, H - 30, "start", "#a64e48", "DOGS") +
    "</svg>"
  );
}
