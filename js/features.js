/* Stockwatch: decisions, charts, AI insights and recipes, suppliers, More page, render */
function baseline(pid) {
  var a = Date.now() - 28 * 864e5,
    l = M.filter(function (m) {
      return m.product_id === pid && new Date(m.created_at).getTime() >= a;
    });
  return {
    waste_wk: FIN.r2(
      FIN.sum(
        l.filter(function (m) {
          return m.type === "wasted";
        }),
        "value",
      ) / 4,
    ),
    sold_wk:
      FIN.sum(
        l.filter(function (m) {
          return m.type === "sold";
        }),
        "qty",
      ) / 4,
    window_days: 28,
  };
}
function dcHtml() {
  var F = FIN.findings({ P: P, B: B, M: M, now: Date.now() });
  FIND = F.items;
  var st = function (k) {
      return DEC.find(function (d) {
        return d.key === k;
      });
    },
    open = F.items.filter(function (x) {
      var d = st(x.key);
      return !d || d.status === "open" || d.status === "testing";
    }),
    col = { High: "var(--red)", Medium: "var(--gold)", Low: "var(--mut)" };
  var cards = open
    .slice(0, 8)
    .map(function (x) {
      var d = st(x.key),
        im = x.impact;
      return (
        '<div class="card" style="margin-bottom:10px;border-left:4px solid ' +
        col[x.pri] +
        '"><div class="row sp"><b>' +
        esc(x.title) +
        '</b><span class="row"><span class="tag ' +
        (x.pri === "High" ? "r" : x.pri === "Medium" ? "g" : "") +
        '">' +
        x.pri +
        ' priority</span><span class="tag">Confidence: ' +
        x.conf +
        "</span>" +
        (d && d.status === "testing" ? '<span class="tag g">Testing</span>' : "") +
        '</span></div><p style="margin:6px 0">' +
        esc(x.what) +
        '</p><ul class="mut" style="margin:0 0 6px 18px;padding:0">' +
        x.data
          .map(function (l) {
            return "<li>" + esc(l) + "</li>";
          })
          .join("") +
        '</ul><div class="mut">Why it matters: ' +
        esc(x.why) +
        '</div><div style="margin-top:6px"><b>' +
        (im.amt == null ? "Impact not calculable yet" : FIN.$(im.amt)) +
        '</b> <span class="tag">' +
        im.basis +
        '</span> <span class="mut">' +
        esc(im.how) +
        '</span></div><div style="margin-top:6px"><b>Do this:</b> ' +
        esc(x.action) +
        '</div><div class="mut" style="margin-top:4px">To improve this finding: ' +
        esc(x.missing) +
        '</div><div class="row" style="margin-top:10px"><button data-a="go" data-id="' +
        x.view +
        '">Investigate</button>' +
        (d && d.status === "testing"
          ? ""
          : "<button data-a='dstat' data-s='testing' data-id='" +
            esc(x.key) +
            "'>Test it</button>") +
        "<button class='pri' data-a='dstat' data-s='done' data-id='" +
        esc(x.key) +
        "'>Mark done</button><button data-a='dstat' data-s='dismissed' data-id='" +
        esc(x.key) +
        "'>Dismiss</button></div></div>"
      );
    })
    .join("");
  return (
    '<h3 style="margin-top:0">Decision center</h3><p class="mut" style="margin:0 0 10px">Findings come only from your recorded data. Each shows its evidence, how the number was calculated, and whether it is an actual, calculated, or estimated figure.</p>' +
    (cards ||
      '<div class="card"><b>No open findings.</b> <span class="mut">Nothing in your recorded data needs attention right now.</span></div>') +
    (open.length > 8
      ? '<p class="mut">' +
        (open.length - 8) +
        " more findings are waiting. Resolve these first.</p>"
      : "") +
    (F.notes.length
      ? '<div class="mut" style="margin-top:8px">Not enough data yet: ' +
        esc(F.notes.join(" ")) +
        "</div>"
      : "")
  );
}
function decHist() {
  var h = DEC.filter(function (d) {
    return d.status !== "open";
  }).sort(function (a, b) {
    return String(b.acted_at || b.created_at) < String(a.acted_at || a.created_at) ? -1 : 1;
  });
  if (!h.length) return "";
  var tot = 0;
  var rows = h
    .map(function (d) {
      var o = FIN.outcome(d, M, Date.now()),
        ln;
      if (o.state === "verified") {
        tot += o.total;
        ln =
          "Verified: waste went from " +
          money(o.before) +
          " to " +
          money(o.after) +
          " per week. About " +
          money(o.total) +
          " saved so far.";
      } else if (o.state === "measuring")
        ln =
          "Measuring: " +
          o.days +
          " of " +
          o.need +
          " days. Verified results need at least 14 days of comparison.";
      else if (o.state === "inconclusive") ln = "Inconclusive. " + o.why;
      else if (o.state === "no_improvement") ln = "No improvement measured yet.";
      else
        ln =
          d.status === "dismissed"
            ? "Dismissed."
            : "Outcome tracking is available for waste decisions only.";
      return (
        '<div class="item"><span><b>' +
        esc(d.title) +
        '</b><br><span class="mut">' +
        d.status +
        (d.acted_at ? " · " + d.acted_at.slice(0, 10) : "") +
        " · " +
        esc(ln) +
        "</span></span></div>"
      );
    })
    .join("");
  return (
    '<h3>Decision history</h3><div class="card" style="margin-bottom:10px"><span class="mut">VERIFIED SAVINGS FROM ACTIONS YOU TOOK</span><div style="font-size:28px;font-weight:700;color:var(--sage2)">' +
    money(tot) +
    '</div><div class="mut">Counts only waste reductions confirmed by a 14-day before and after comparison. Projected savings are never included.</div></div>' +
    rows
  );
}
function priceChart(pid, unit) {
  var rc = M.filter(function (m) {
    return m.product_id === pid && m.type === "received" && +m.qty > 0 && +m.value > 0;
  }).sort(function (x, y) {
    return new Date(x.created_at) - new Date(y.created_at);
  });
  if (rc.length < 2)
    return '<div class="mut">Needs at least two priced deliveries of this product.</div>';
  var u = function (m) {
      return m.value / m.qty;
    },
    t0 = new Date(rc[0].created_at).getTime(),
    t1 = new Date(rc[rc.length - 1].created_at).getTime(),
    pr = rc.map(u),
    lo = Math.min.apply(null, pr),
    hi = Math.max.apply(null, pr),
    W = 320,
    H = 130,
    X = function (m) {
      return 36 + ((new Date(m.created_at).getTime() - t0) / (t1 - t0 || 1)) * (W - 52);
    },
    Y = function (v) {
      return 12 + (H - 34) * (1 - (v - lo) / (hi - lo || 1));
    },
    cs = ["#46634e", "#94723c", "#a64e48", "#7d8f84", "#b7a98a"],
    sup = {};
  rc.forEach(function (m) {
    var k = m.reason || "No supplier";
    (sup[k] = sup[k] || []).push(m);
  });
  var nm = Object.keys(sup);
  return (
    '<svg viewBox="0 0 ' +
    W +
    " " +
    H +
    '" width="100%"><text x="2" y="16" font-size="9" fill="#68736b">' +
    money(hi) +
    '</text><text x="2" y="' +
    (H - 22) +
    '" font-size="9" fill="#68736b">' +
    money(lo) +
    "</text>" +
    nm
      .map(function (k, i) {
        var l = sup[k];
        return (
          '<polyline points="' +
          l
            .map(function (m) {
              return X(m) + "," + Y(u(m));
            })
            .join(" ") +
          '" fill="none" stroke="' +
          cs[i % 5] +
          '" stroke-width="2"></polyline>' +
          l
            .map(function (m) {
              return (
                '<circle cx="' +
                X(m) +
                '" cy="' +
                Y(u(m)) +
                '" r="4" fill="' +
                cs[i % 5] +
                '"><title>' +
                esc(k) +
                " " +
                m.created_at.slice(0, 10) +
                ": " +
                money(u(m)) +
                "</title></circle>"
              );
            })
            .join("")
        );
      })
      .join("") +
    '<text x="36" y="' +
    (H - 6) +
    '" font-size="9" fill="#68736b">' +
    rc[0].created_at.slice(0, 10) +
    '</text><text x="' +
    (W - 16) +
    '" y="' +
    (H - 6) +
    '" text-anchor="end" font-size="9" fill="#68736b">' +
    rc[rc.length - 1].created_at.slice(0, 10) +
    '</text></svg><div class="row mut" style="gap:14px">' +
    nm
      .map(function (k, i) {
        return '<span style="color:' + cs[i % 5] + '">━ ' + esc(k) + "</span>";
      })
      .join("") +
    '</div><div class="mut">Price per ' +
    esc(unit) +
    " = delivery cost divided by quantity, from your recorded deliveries.</div>"
  );
}
function banner(d) {
  return d
    ? '<div class="card" style="border-left:4px solid var(--gold);margin-bottom:8px"><b>AI is not connected, so the built-in reader was used.</b><br><span class="mut">' +
        esc(d) +
        " Check every row carefully.</span></div>"
    : "";
}
async function aiTest() {
  var o = $("aitest");
  o.textContent = "Testing…";
  var r = await sb.functions.invoke(FN, {
    body: { mode: "inventory", text: "2 lb test flour", today: ld() },
  });
  if (r.error || !r.data || r.data.error) {
    o.innerHTML =
      '<b style="color:var(--red)">Not working.</b> ' +
      esc((r.data && r.data.error) || (await fnErr(r)) || "unknown error");
    return;
  }
  o.innerHTML =
    '<b style="color:var(--sage2)">Working.</b> The AI function answered with ' +
    (r.data.rows || []).length +
    " row(s).";
}
function wh(d, t) {
  var tm = t && /^\d{1,2}:\d{2}/.test(t) ? t.slice(0, 5) : "12:00";
  if (tm.length < 5) tm = "0" + tm;
  return new Date(d + "T" + tm + ":00").toISOString();
}
function heatmap(a, b) {
  var DN = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
    hl = function (h) {
      return (h % 12 || 12) + (h < 12 ? "am" : "pm");
    },
    g = [],
    cnt = 0;
  for (var d = 0; d < 7; d++) {
    g.push([]);
    for (var h = 0; h < 24; h++) g[d].push(0);
  }
  M.forEach(function (m) {
    if (m.type !== "sold") return;
    var t = new Date(m.created_at),
      ms = t.getTime();
    if (ms < a || ms >= b) return;
    g[(t.getDay() + 6) % 7][t.getHours()] += +m.revenue || 0;
    cnt++;
  });
  var ht = [],
    dt = [];
  for (var h = 0; h < 24; h++) {
    var sh = 0;
    for (var d = 0; d < 7; d++) sh += g[d][h];
    ht.push(sh);
  }
  for (var d = 0; d < 7; d++)
    dt.push(
      g[d].reduce(function (x, y) {
        return x + y;
      }, 0),
    );
  var hrs = [];
  ht.forEach(function (v, h) {
    if (v > 0) hrs.push(h);
  });
  if (cnt < 10 || hrs.length < 3)
    return {
      html: '<div class="mut">Import sales that include times (a POS export) to see your busiest and slowest hours.</div>',
      tips: [],
    };
  var lo = Math.min.apply(null, hrs),
    hi = Math.max.apply(null, hrs),
    n = hi - lo + 1,
    mx = Math.max.apply(null, [].concat.apply([], g).concat([1])),
    tips = [];
  var html =
    '<div style="overflow-x:auto"><div style="display:grid;grid-template-columns:34px repeat(' +
    n +
    ",minmax(14px,1fr));gap:2px;font-size:10px;min-width:" +
    (40 + n * 16) +
    'px" class="mut"><span></span>';
  for (var h = lo; h <= hi; h++)
    html += '<span style="text-align:center">' + ((h - lo) % 2 === 0 ? hl(h) : "") + "</span>";
  for (var d = 0; d < 7; d++) {
    html += "<span>" + DN[d] + "</span>";
    for (var h = lo; h <= hi; h++)
      html +=
        '<div title="' +
        DN[d] +
        " " +
        hl(h) +
        ": " +
        money(g[d][h]) +
        '" style="height:18px;border-radius:3px;background:rgba(102,129,109,' +
        (0.06 + (0.94 * g[d][h]) / mx).toFixed(2) +
        ')"></div>';
  }
  html += '</div></div><div class="mut" style="margin-top:6px">Darker means more revenue.</div>';
  var avg =
      hrs.reduce(function (x, h) {
        return x + ht[h];
      }, 0) / n,
    pk = hrs.reduce(function (x, h) {
      return ht[h] > ht[x] ? h : x;
    }, hrs[0]);
  var slow = [];
  for (var h = lo; h <= hi; h++) if (ht[h] < avg * 0.5) slow.push(h);
  tips.push([
    "Your busiest hour is " + hl(pk),
    "About " +
      money(ht[pk]) +
      " in sales. Make sure your top sellers are prepped and fully stocked before then.",
  ]);
  if (slow.length)
    tips.push([
      "Slow hours: " + slow.slice(0, 4).map(hl).join(", "),
      "These earn less than half of an average open hour. Try a happy-hour deal, a bundle, or schedule prep, cleaning, and deliveries then instead of paying idle labor.",
    ]);
  var dd = [];
  for (var d = 0; d < 7; d++) if (dt[d] > 0) dd.push(d);
  if (dd.length >= 4) {
    var da =
        dd.reduce(function (x, d) {
          return x + dt[d];
        }, 0) / dd.length,
      sd = dd.reduce(function (x, d) {
        return dt[d] < dt[x] ? d : x;
      }, dd[0]);
    if (dt[sd] < da * 0.7)
      tips.push([
        DN[sd] + " is your slowest day",
        "About " +
          Math.round((1 - dt[sd] / da) * 100) +
          "% below your average day. Order and prep less for it, and test a promotion to fill it.",
      ]);
  }
  return { html: html, tips: tips };
}
function aiKey() {
  return "sw_ai_" + biz.id + "_" + per + "_" + ld();
}
function aiHtml(rows) {
  var col = {
    waste: "var(--red)",
    margin: "var(--gold)",
    supply: "var(--sage2)",
    revenue: "var(--sage)",
    ops: "var(--mut)",
  };
  return (
    rows
      .map(function (x) {
        return (
          '<div class="item" style="border-left:4px solid ' +
          (col[x.kind] || "var(--sage)") +
          '"><span><b>' +
          esc(x.title) +
          '</b><br><span class="mut">' +
          esc(x.detail) +
          "</span><br>→ " +
          esc(x.action) +
          '</span><span class="tag">' +
          esc(x.impact || "") +
          "</span></div>"
        );
      })
      .join("") +
    '<p class="mut">AI suggestions are estimates based on your logged data, not accounting advice.</p>'
  );
}
function aiCached() {
  try {
    var c = localStorage.getItem(aiKey());
    return c ? aiHtml(JSON.parse(c)) : "";
  } catch (e) {
    return "";
  }
}
async function aiInsights() {
  var o = $("aiins");
  o.textContent = "Analyzing your numbers…";
  var R = range(),
    S = statsP(R.a, R.b);
  var sum = {
    period: per,
    revenue: tot2("sold", "revenue", R.a, R.b),
    ingredientCost: tot2("sold", "value", R.a, R.b),
    waste: tot2("wasted", "value", R.a, R.b),
    spentOnDeliveries: tot2("received", "value", R.a, R.b),
    topWaste: S.slice()
      .sort(function (x, y) {
        return y.waste - x.waste;
      })
      .slice(0, 5)
      .map(function (r) {
        return { name: r.p.name, wasteCost: Math.round(r.waste), unitsSold: r.sold };
      }),
    bestSellers: S.slice()
      .sort(function (x, y) {
        return y.sold - x.sold;
      })
      .slice(0, 5)
      .map(function (r) {
        return { name: r.p.name, sold: r.sold, profit: Math.round(r.profit) };
      }),
    thinMargins: P.filter(function (p) {
      return +p.sell_price > 0;
    })
      .map(function (p) {
        var k = ucost(p);
        return {
          name: p.name,
          price: p.sell_price,
          cost: +k.toFixed(2),
          marginPct: Math.round(((p.sell_price - k) / p.sell_price) * 100),
        };
      })
      .filter(function (x) {
        return x.marginPct < 35;
      })
      .slice(0, 6),
    priceIncreases: priceInfo()
      .filter(function (x) {
        return x.ch >= 0.1;
      })
      .slice(0, 5)
      .map(function (x) {
        return { name: x.p.name, increasePct: Math.round(x.ch * 100) };
      }),
    supplierSpend: group(
      M.filter(function (m) {
        var t = new Date(m.created_at).getTime();
        return m.type === "received" && t >= R.a && t < R.b;
      }),
      function (m) {
        return m.reason || "none";
      },
    ),
    busyAndSlowTimes: heatmap(R.a, R.b).tips,
    menuItems: menuStats(R.a, R.b).slice(0, 8),
  };
  var r = await sb.functions.invoke(FN, {
    body: { mode: "insights", text: JSON.stringify(sum), today: ld() },
  });
  if (r.error || !r.data || r.data.error) {
    o.innerHTML =
      '<div class="card" style="border-left:4px solid var(--red)"><b>AI is not connected yet.</b><br><span class="mut">' +
      esc((r.data && r.data.error) || (await fnErr(r)) || "unknown error") +
      " Your savings estimate and recommendations above work without AI.</span></div>";
    return;
  }
  var rows = (r.data.rows || []).filter(function (x) {
    return x && x.title;
  });
  if (!rows.length) {
    o.innerHTML = (r.data.rows || []).length
      ? '<div class="card" style="border-left:4px solid var(--gold)"><b>Your AI function is the old version.</b><br><span class="mut">It answered, but it does not know the recommendations mode. Replace the code in clever-handler with the latest version and deploy it again.</span></div>'
      : "No recommendations yet. Log more deliveries, sales, and waste first.";
    return;
  }
  try {
    localStorage.setItem(aiKey(), JSON.stringify(rows));
  } catch (e) {}
  o.innerHTML = aiHtml(rows);
}
var aiMenu = [];
async function aiRecipes() {
  var t = $("amt").value.trim(),
    o = $("amout");
  if (!t) {
    o.textContent = "Paste your menu first.";
    return;
  }
  o.textContent = "Building recipes from your stock…";
  var r = await sb.functions.invoke(FN, {
    body: {
      mode: "recipes",
      text: JSON.stringify({
        menu: t,
        products: P.map(function (p) {
          return p.name + " (" + p.unit + ")";
        }),
      }),
      today: ld(),
    },
  });
  if (r.error || !r.data || r.data.error) {
    o.textContent =
      "AI reader problem: " + ((r.data && r.data.error) || (await fnErr(r)) || "unknown error");
    return;
  }
  aiMenu = (r.data.rows || [])
    .map(function (d) {
      return {
        name: String(d.name || "").trim(),
        price: +d.price || 0,
        ing: (d.ingredients || [])
          .map(function (i) {
            var p = P.find(function (x) {
              return (
                String(i.product || "")
                  .toLowerCase()
                  .indexOf(x.name.toLowerCase()) === 0
              );
            });
            return p && +i.qty > 0 ? { p: p, qty: +i.qty } : null;
          })
          .filter(Boolean),
      };
    })
    .filter(function (d) {
      return d.name && d.ing.length;
    });
  if (!aiMenu.length) {
    o.textContent =
      "No dishes could be built from your current stock items. Add your ingredients in Receive first.";
    return;
  }
  o.innerHTML =
    '<p class="mut">These amounts are AI estimates. Remove any you do not want, then add. You can edit a dish afterwards.</p>' +
    aiMenu
      .map(function (d, i) {
        return (
          '<div class="item"><span><b>' +
          esc(d.name) +
          "</b> · " +
          money(d.price) +
          '<br><span class="mut">' +
          d.ing
            .map(function (g) {
              return num(g.qty) + " " + esc(g.p.unit) + " " + esc(g.p.name);
            })
            .join(" · ") +
          '</span></span><button class="bad" data-a="amrm" data-id="' +
          i +
          '">Remove</button></div>'
        );
      })
      .join("") +
    '<button class="pri" data-a="amadd">Add these menu items</button>';
}
async function aiMenuAdd() {
  var ok = 0;
  for (var d of aiMenu) {
    if (!d) continue;
    var r = await sb
      .from("menu_items")
      .insert({ business_id: biz.id, name: d.name, price: d.price })
      .select("id")
      .single();
    if (r.error) continue;
    var ri = await sb.from("menu_ingredients").insert(
      d.ing.map(function (g) {
        return { business_id: biz.id, menu_item_id: r.data.id, product_id: g.p.id, qty: g.qty };
      }),
    );
    if (!ri.error) ok++;
  }
  aiMenu = [];
  await load();
  toast("Added " + ok + " menu items");
}
function sid(n) {
  var z = SU.find(function (x) {
    return x.name.toLowerCase() === String(n || "").toLowerCase();
  });
  return z ? z.id : null;
}
function recs() {
  var o = [];
  P.forEach(function (p) {
    var s = SU.find(function (x) {
        return x.id === p.supplier_id;
      }),
      lead = s ? +s.lead_days || 2 : 2,
      d = weekly(p) / 7,
      on = tot(p),
      mn = +p.min_qty || 0,
      rp = Math.max(d * (lead + 2), mn);
    if (!(rp > 0) || on > rp) return;
    var q = Math.max(1, Math.ceil(d * (lead + 7) + mn - on));
    if (d === 0) q = Math.max(1, Math.ceil(mn * 2 - on));
    if (hasPack(p)) q = Math.ceil(q / +p.pack_size) * +p.pack_size; // suppliers sell whole packs
    var out = d > 0 ? on / d : null;
    o.push({
      p: p,
      s: s,
      lead: lead,
      q: q,
      on: on,
      out: out,
      by: out === null ? 0 : Math.floor(out - lead),
      cost: q * ucost(p),
    });
  });
  return o.sort(function (a, b) {
    return a.by - b.by;
  });
}
function rrow(r) {
  return (
    '<div class="item"><span><b>' +
    esc(r.p.name) +
    '</b><br><span class="mut">' +
    num(r.on) +
    " " +
    esc(r.p.unit) +
    " left" +
    (r.out !== null ? " · about " + Math.round(r.out) + " days of stock" : "") +
    (r.s ? " · " + esc(r.s.name) + ", " + r.lead + "d delivery" : "") +
    '</span></span><span class="row"><span class="tag ' +
    (r.by <= 0 ? "r" : "g") +
    '">' +
    (r.by <= 0 ? "Order today" : "Order in " + r.by + "d") +
    "</span><b>Order " +
    esc(orderQty(r)) +
    "</b></span></div>"
  );
}
// "2 case (48 bottle)" when the product comes in packs, otherwise "48 bottle".
function orderQty(r) {
  var base = num(r.q) + " " + r.p.unit;
  return hasPack(r.p) ? packText(r.p, r.q) + " (" + base + ")" : base;
}
function ordTxt(l, s) {
  return (
    "Hi" +
    (s ? " " + s.name : "") +
    ",\n\nI'd like to order:\n" +
    l
      .map(function (r) {
        return "- " + r.p.name + ": " + orderQty(r);
      })
      .join("\n") +
    "\n\nThank you,\n" +
    biz.name
  );
}
function priceInfo() {
  var out = [];
  P.forEach(function (p) {
    var rc = M.filter(function (m) {
      return m.product_id === p.id && m.type === "received" && +m.qty > 0 && +m.value > 0;
    });
    if (rc.length < 2) return;
    var u = function (m) {
        return m.value / m.qty;
      },
      by = {};
    rc.forEach(function (m) {
      var k = m.reason || "";
      if (k && !(k in by)) by[k] = u(m);
    });
    var ks = Object.keys(by).sort(function (a, b) {
      return by[a] - by[b];
    });
    out.push({
      p: p,
      prev: u(rc[1]),
      q: +rc[0].qty,
      last: u(rc[0]),
      ch: (u(rc[0]) - u(rc[1])) / u(rc[1]),
      lastSup: rc[0].reason,
      cheap: ks.length > 1 ? ks[0] : null,
      cp: ks.length > 1 ? by[ks[0]] : 0,
    });
  });
  return out;
}
function supForm(s) {
  s = s || {};
  ask(
    s.id ? "Edit supplier" : "Add supplier",
    [
      { k: "name", l: "Name", v: s.name },
      { k: "email", l: "Email", t: "email", v: s.email },
      { k: "phone", l: "Phone", v: s.phone },
      {
        k: "lead_days",
        l: "Delivery time (days)",
        t: "number",
        v: s.lead_days == null ? 2 : s.lead_days,
      },
      { k: "notes", l: "Notes", v: s.notes },
    ],
    async function (o) {
      if (!o.name.trim()) return toast("Enter a supplier name.");
      var row = {
          name: o.name.trim(),
          email: o.email || null,
          phone: o.phone || null,
          lead_days: +o.lead_days || 0,
          notes: o.notes || null,
        },
        r = s.id
          ? await sb.from("suppliers").update(row).eq("id", s.id)
          : await sb.from("suppliers").insert(Object.assign({ business_id: biz.id }, row));
      if (r.error) return toast(r.error.message);
      await refresh();
      toast("Supplier saved");
    },
  );
}
function V_suppliers() {
  var rc = recs(),
    g = {},
    c90 = Date.now() - 90 * 864e5,
    pi = priceInfo(),
    al = pi.filter(function (x) {
      return x.ch >= 0.1;
    }),
    ch = pi.filter(function (x) {
      return x.cheap && x.cheap !== x.lastSup && x.cp < x.last * 0.95;
    });
  rc.forEach(function (r) {
    var k = r.s ? r.s.id : "none";
    (g[k] = g[k] || []).push(r);
  });
  var h =
    '<div class="row sp" style="margin-bottom:14px"><h2 style="margin:0">Suppliers</h2><button class="pri" data-a="sadd">Add supplier</button></div><h3 style="margin-top:0">What to order</h3>';
  h +=
    Object.keys(g)
      .map(function (k) {
        var s = SU.find(function (x) {
            return x.id === k;
          }),
          l = g[k],
          tc = l.reduce(function (a, r) {
            return a + r.cost;
          }, 0),
          em =
            (s && s.email
              ? '<a href="mailto:' +
                esc(s.email) +
                "?subject=" +
                encodeURIComponent("Order from " + biz.name) +
                "&body=" +
                encodeURIComponent(ordTxt(l, s)) +
                '"><button>Email order</button></a>'
              : "") +
            (s && s.phone
              ? '<a href="sms:' +
                esc(s.phone) +
                "?&body=" +
                encodeURIComponent(ordTxt(l, s)) +
                '"><button>Text order</button></a>'
              : "");
        return (
          '<div class="card" style="margin-bottom:12px"><div class="row sp" style="margin-bottom:8px"><b>' +
          (s ? esc(s.name) : "No supplier set") +
          '</b><span class="row"><span class="mut">About ' +
          money(tc) +
          (POS !== false
            ? '</span><button class="pri" data-po="create" data-id="' +
              k +
              '">Create purchase order</button>'
            : "</span>") +
          '<button data-a="scopy" data-id="' +
          k +
          '">Copy order</button>' +
          em +
          "</span></div>" +
          l.map(rrow).join("") +
          "</div>"
        );
      })
      .join("") || '<div class="card mut">Nothing needs ordering right now.</div>';
  h += poSection();
  h +=
    "<h3>Price alerts</h3>" +
    (al.concat(ch).length
      ? al
          .map(function (x) {
            return (
              '<div class="item"><span><b>' +
              esc(x.p.name) +
              '</b><br><span class="mut">Last delivery ' +
              money(x.last) +
              " per " +
              esc(x.p.unit) +
              (x.lastSup ? " from " + esc(x.lastSup) : "") +
              '</span></span><span class="tag r">Up ' +
              Math.round(x.ch * 100) +
              "%</span></div>"
            );
          })
          .join("") +
        ch
          .map(function (x) {
            return (
              '<div class="item"><span><b>' +
              esc(x.p.name) +
              '</b><br><span class="mut">' +
              esc(x.cheap) +
              " charged " +
              money(x.cp) +
              " vs " +
              money(x.last) +
              " from " +
              esc(x.lastSup || "your last supplier") +
              '</span></span><span class="tag">Save ' +
              Math.round((1 - x.cp / x.last) * 100) +
              "%</span></div>"
            );
          })
          .join("")
      : '<div class="card mut">No price increases yet. Alerts appear when a delivery costs 10% more than the one before, or another supplier was cheaper.</div>');
  var pl = P.filter(function (p) {
      return (
        M.filter(function (m) {
          return m.product_id === p.id && m.type === "received" && +m.qty > 0 && +m.value > 0;
        }).length >= 2
      );
    }),
    ps =
      phsel &&
      pl.some(function (p) {
        return p.id === phsel;
      })
        ? phsel
        : pl[0] && pl[0].id,
    pp0 = ps && prod(ps);
  h +=
    '<h3>Price history</h3><div class="card">' +
    (pl.length
      ? '<label>Product<select id="phs">' +
        pl
          .map(function (p) {
            return (
              "<option value='" +
              p.id +
              "'" +
              (p.id === ps ? " selected" : "") +
              ">" +
              esc(p.name) +
              "</option>"
            );
          })
          .join("") +
        "</select></label>" +
        priceChart(ps, pp0.unit)
      : '<div class="mut">Needs at least two priced deliveries of the same product.</div>') +
    "</div>";
  h +=
    '<h3>Your suppliers</h3><div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(260px,1fr))">' +
    (SU.map(function (s) {
      var ps = P.filter(function (p) {
          return p.supplier_id === s.id;
        }),
        sp = M.filter(function (m) {
          return (
            m.type === "received" && m.reason === s.name && new Date(m.created_at).getTime() > c90
          );
        }).reduce(function (a, m) {
          return a + +m.value;
        }, 0);
      return (
        '<div class="card"><b>' +
        esc(s.name) +
        '</b><div class="mut">' +
        (s.phone ? esc(s.phone) + "<br>" : "") +
        (s.email ? esc(s.email) + "<br>" : "") +
        "Delivers in " +
        (s.lead_days || 0) +
        " day" +
        (+s.lead_days === 1 ? "" : "s") +
        "<br>" +
        ps.length +
        " product" +
        (ps.length === 1 ? "" : "s") +
        " · " +
        money(sp) +
        " spent, last 90 days" +
        (s.notes ? "<br>" + esc(s.notes) : "") +
        '</div><div class="row" style="margin-top:10px"><button data-a="sed" data-id="' +
        s.id +
        '">Edit</button><button class="bad" data-a="sdel" data-id="' +
        s.id +
        '">Delete</button></div></div>'
      );
    }).join("") ||
      '<div class="card mut">Add your suppliers with their delivery times. Then assign products to them in Stock, then Edit. Products also link automatically when you receive a delivery with a matching supplier name.</div>') +
    "</div>";
  return h;
}
function V_more() {
  return (
    '<h2>More</h2><div class="card"><p style="margin-top:0"><b>' +
    esc(biz.name) +
    '</b><br><span class="mut">' +
    esc(user.email) +
    '</span></p><div class="row">' +
    menuBtn() +
    '<button data-a="go" data-id="waste">Waste log</button><button data-a="exp">Export stock to CSV</button><button class="bad" data-a="out">Sign out</button></div></div><p class="mut">Team members and multiple locations are coming next.</p><div class="card" style="margin-top:12px"><b>AI connection</b><p class="mut" style="margin:2px 0 8px">Checks that the AI function is reachable and answering. Imports still work without it.</p><button data-a="aitest">Test AI connection</button><div id="aitest" style="margin-top:8px"></div></div>' +
    roleCard() +
    pushCard() +
    locationsCard() +
    (ROLE === "owner" ? alertsCard() : "") +
    teamCard() +
    squareCard() +
    installCard() +
    '<div class="card"><b>Help &amp; feedback</b><p class="mut" style="margin:2px 0 8px">How-to answers for every feature, and a way to tell us what to fix.</p><div class="row"><button data-a="go" data-id="help">Open Help</button><a href="privacy.html" target="_blank" rel="noopener" class="mut" style="align-self:center">Privacy</a></div></div>' +
    '<p class="mut">Stockwatch version ' +
    esc(appVersion()) +
    "</p>"
  );
}

// The release stamp from index.html (scripts/bump-version.ps1), so the More page always shows the real version.
function appVersion() {
  var s = document.querySelector('script[src*="js/core.js"]'),
    m = s && /[?&]v=([\w-]+)/.exec(s.getAttribute("src"));
  return m ? m[1] : "development";
}
/* ---------- morning email settings ---------- */
function browserTz() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "America/Chicago";
  } catch (e) {
    return "America/Chicago";
  }
}
function hourLabel(h) {
  return (h % 12 || 12) + ":00 " + (h < 12 ? "am" : "pm");
}
function alertsCard() {
  if (ALERTS === false)
    return '<div class="card" style="margin-top:12px"><b>Morning email</b><p class="mut" style="margin:2px 0 0">Not set up yet. Run the morning email SQL in Supabase, then reload.</p></div>';
  if (!ALERTS) return "";
  var a = ALERTS,
    hours = "";
  for (var h = 4; h <= 11; h++)
    hours +=
      '<option value="' +
      h +
      '"' +
      (+a.send_hour === h ? " selected" : "") +
      ">" +
      hourLabel(h) +
      "</option>";
  return (
    '<div class="card" style="margin-top:12px"><b>Morning email</b>' +
    '<p class="mut" style="margin:2px 0 8px">A short email each morning with what is expired or expiring, what to order today, and supplier price increases. Sent to ' +
    esc(user.email) +
    ".</p>" +
    '<label class="row" style="font-weight:500"><input id="al-on" type="checkbox" style="width:auto"' +
    (a.email_enabled ? " checked" : "") +
    "> Send me the morning email</label>" +
    '<label class="row" style="font-weight:500"><input id="al-urgent" type="checkbox" style="width:auto"' +
    (a.only_urgent ? " checked" : "") +
    "> Only when something is urgent (expiring or needs ordering)</label>" +
    ("monthly_enabled" in a
      ? '<label class="row" style="font-weight:500"><input id="al-month" type="checkbox" style="width:auto"' +
        (a.monthly_enabled !== false ? " checked" : "") +
        "> Also send a month-end summary on the 1st (food cost, purchases, savings)</label>"
      : "") +
    '<div class="form" style="margin-top:8px"><label>Send at<select id="al-hour">' +
    hours +
    "</select></label></div>" +
    '<p class="mut" style="margin:8px 0">Time zone: ' +
    esc(a.timezone) +
    '</p><div class="row"><button data-a="altest">Send a test email now</button>' +
    ("monthly_enabled" in a
      ? '<button data-a="altestm">Send last month' + "'" + "s summary now</button>"
      : "") +
    '</div><div id="altest" class="mut" style="margin-top:8px"></div></div>'
  );
}
async function saveAlerts(patch) {
  patch.timezone = browserTz();
  patch.updated_at = new Date().toISOString();
  var r = await sb.from("alert_settings").update(patch).eq("business_id", biz.id).select().single();
  if (r.error) return toast("Could not save: " + r.error.message);
  ALERTS = r.data;
  toast("Email settings saved");
}
async function alertTest(monthly) {
  var o = $("altest");
  o.textContent = "Sending…";
  var r = await sb.functions.invoke("morning-digest", {
      body: monthly ? { test: true, monthly: true } : { test: true },
    }),
    m = r.data && r.data.error;
  if (!m && r.error) {
    m = r.error.message || "unknown error";
    try {
      var j = await r.error.context.json();
      m = j.error || j.message || m;
    } catch (x) {}
  }
  if (m) {
    o.innerHTML = '<b style="color:var(--red)">Not sent.</b> ' + esc(m);
    return;
  }
  o.innerHTML =
    '<b style="color:var(--sage2)">Sent.</b> Check ' + esc(user.email) + " (and your spam folder).";
}
function render() {
  if (!viewAllowed(view)) view = "today"; // e.g. staff can't open Decisions
  $("nav").innerHTML =
    '<div class="brand">Stockwatch</div>' +
    navItems()
      .map(function (n) {
        return (
          "<button data-v='" +
          n[0] +
          "' class='" +
          (n[0] ===
          (view === "product" || view === "count" ? "stock" : view === "po" ? "suppliers" : view)
            ? "on"
            : "") +
          "'><svg width='20' height='20' viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'><path d='" +
          IC[n[0]] +
          "'/></svg>" +
          n[1] +
          "</button>"
        );
      })
      .join("");
  var f = {
    today: V_today,
    stock: V_stock,
    receive: V_receive,
    sales: V_sales,
    suppliers: V_suppliers,
    menu: V_menu,
    waste: V_waste,
    insights: V_insights,
    more: V_more,
    count: V_count,
    welcome: V_welcome,
    product: V_product,
    po: V_po,
    alllocs: V_alllocs,
    help: V_help,
  };
  try {
    $("view").innerHTML = demoBanner() + locationBar() + f[view]();
    if (view === "stock") plist();
  } catch (e) {
    console.error(e);
    reportError("page", view + ": " + e.message, e.stack); // js/errors.js
    $("view").innerHTML =
      '<div class="card" style="border-left:4px solid var(--red)"><b>This page could not be shown.</b><p class="mut">' +
      esc(e.message) +
      "</p><button data-v='today'>Back to Today</button></div>";
  }
  netBar(); // the "no connection" / "waiting to send" bar (js/offline.js)
}
