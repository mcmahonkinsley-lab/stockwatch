/* Stockwatch: findings engine (Decision center) and the built-in text reader */
var FIN = {
  r2: function (n) {
    return Math.round((+n + Number.EPSILON) * 100) / 100;
  },
  $: function (n) {
    return "$" + FIN.r2(n).toFixed(2);
  },
  uc: function (bl) {
    var q = 0,
      v = 0;
    bl.forEach(function (b) {
      q += +b.qty;
      v += b.qty * b.cost;
    });
    return q > 0 ? v / q : 0;
  },
  mg: function (price, cost) {
    price = +price;
    return price > 0 ? { amt: FIN.r2(price - cost), pct: (price - cost) / price } : null;
  },
  chg: function (prev, last) {
    return prev > 0 ? (last - prev) / prev : null;
  },
  sum: function (l, f) {
    return l.reduce(function (a, m) {
      return a + +(m[f] || 0);
    }, 0);
  },
  findings: function (c) {
    var now = c.now,
      d30 = now - 30 * 864e5,
      R = FIN.r2,
      $ = FIN.$,
      out = [],
      notes = [],
      M = c.M,
      S = FIN.sum,
      hist =
        M.length > 0 &&
        now -
          Math.min.apply(
            null,
            M.map(function (m) {
              return new Date(m.created_at).getTime();
            }),
          ) >=
          30 * 864e5,
      inW = function (m) {
        return new Date(m.created_at).getTime() >= d30;
      },
      add = function (
        k,
        pid,
        kind,
        pri,
        title,
        what,
        data,
        why,
        amt,
        basis,
        how,
        action,
        conf,
        missing,
        view,
      ) {
        out.push({
          key: k,
          pid: pid,
          kind: kind,
          pri: pri,
          title: title,
          what: what,
          data: data,
          why: why,
          impact: { amt: amt == null ? null : R(amt), basis: basis, how: how },
          action: action,
          conf: conf,
          missing: missing,
          view: view,
        });
      };
    c.P.forEach(function (p) {
      var bl = c.B.filter(function (b) {
          return b.product_id === p.id;
        }),
        mm = M.filter(function (m) {
          return m.product_id === p.id;
        }),
        ty = function (t) {
          return mm.filter(function (m) {
            return m.type === t;
          });
        },
        rc = ty("received").filter(function (m) {
          return +m.qty > 0 && +m.value > 0;
        }),
        rcW = rc.filter(inW),
        cost = FIN.uc(bl) || (rc[0] ? rc[0].value / rc[0].qty : 0),
        wv = S(ty("wasted").filter(inW), "value"),
        rv = S(rcW, "value"),
        on = S(bl, "qty"),
        soldW = S(ty("sold").filter(inW), "qty"),
        useW = S(ty("used").filter(inW), "qty"),
        wqW = S(ty("wasted").filter(inW), "qty"),
        revW = S(ty("sold").filter(inW), "revenue");
      if (wv >= 5 && rv > 0 && wv / rv >= 0.15)
        add(
          "waste:" + p.id,
          p.id,
          "waste",
          wv >= 25 ? "High" : "Medium",
          "Reduce " + p.name + " waste",
          "You threw away " + $(wv) + " of " + p.name + " in the last 30 days.",
          [
            "Recorded waste: " + $(wv),
            "Bought in the same period: " + $(rv),
            "Waste is " + Math.round((wv / rv) * 100) + "% of purchases",
          ],
          "Waste is money paid for stock that never produced revenue.",
          wv,
          "Actual",
          "Sum of recorded waste cost for this product, last 30 days. Not all of it is avoidable.",
          "Order smaller quantities or more often, and sell or use the oldest batches first.",
          "High",
          "Logging a reason with each waste entry shows whether this is over-ordering or spoilage.",
          "waste",
        );
      if (rc.length >= 2) {
        var u0 = rc[0].value / rc[0].qty,
          u1 = rc[1].value / rc[1].qty,
          ch = FIN.chg(u1, u0);
        if (ch !== null && ch >= 0.1) {
          var ex = (u0 - u1) * rc[0].qty,
            cheap = rc.slice(1).filter(function (m) {
              return m.reason && m.reason !== rc[0].reason && m.value / m.qty < u0 * 0.95;
            })[0];
          add(
            "price:" + p.id,
            p.id,
            "supplier",
            ex >= 20 ? "High" : "Medium",
            "Price increase on " + p.name,
            "Cost per " +
              p.unit +
              " rose " +
              Math.round(ch * 100) +
              "% between your last two deliveries.",
            [
              "Previous: " +
                $(u1) +
                " per " +
                p.unit +
                (rc[1].reason ? " (" + rc[1].reason + ")" : ""),
              "Latest: " +
                $(u0) +
                " per " +
                p.unit +
                (rc[0].reason ? " (" + rc[0].reason + ")" : ""),
              cheap
                ? cheap.reason +
                  " charged " +
                  $(cheap.value / cheap.qty) +
                  " on " +
                  cheap.created_at.slice(0, 10)
                : "No cheaper delivery from another supplier on record",
            ],
            "Higher input costs shrink margin unless prices rise too.",
            ex,
            "Calculated",
            "(latest unit price minus previous unit price) times the quantity of the latest delivery.",
            "Ask the supplier to confirm the new price" +
              (cheap ? " and request a quote from " + cheap.reason : " and get a second quote") +
              ".",
            rc[0].reason === rc[1].reason ? "High" : "Medium",
            "Invoice line prices would confirm this is a real change and not a data-entry difference.",
            "suppliers",
          );
        }
      }
      var ev = bl
        .filter(function (b) {
          return b.exp && (new Date(b.exp + "T00:00:00").getTime() - now) / 864e5 <= 3;
        })
        .reduce(function (a, b) {
          return a + b.qty * b.cost;
        }, 0);
      if (ev >= 1)
        add(
          "expiry:" + p.id,
          p.id,
          "expiry",
          "High",
          "Expiring soon: " + p.name,
          $(ev) + " of " + p.name + " expires within 3 days or is already expired.",
          ["Cost value at risk: " + $(ev)],
          "Stock that expires unsold becomes waste.",
          ev,
          "Calculated",
          "Quantity times recorded batch cost, for batches expiring within 3 days.",
          "Sell or use these first, run a special, or log them as waste once expired.",
          "High",
          "Expiry dates on every delivery keep this accurate.",
          "stock",
        );
      var mgn = FIN.mg(p.sell_price, cost);
      if (mgn && cost > 0 && mgn.pct < 0.3)
        add(
          "margin:" + p.id,
          p.id,
          "margin",
          "Medium",
          "Check pricing on " + p.name,
          "Margin is " + Math.round(mgn.pct * 100) + "% at your current price and cost.",
          [
            "Sell price: " + $(p.sell_price),
            "Current unit cost: " + $(cost),
            "Margin: " + $(mgn.amt) + " per " + p.unit,
            "Recorded revenue, last 30 days: " + $(revW),
          ],
          "Thin margins leave little room for waste or cost increases.",
          revW > 0 ? revW * 0.05 : null,
          "Estimate",
          "5% of recorded 30-day revenue. Assumes sales volume does not change, which may not hold.",
          "Test a small price increase, a smaller portion, or a cheaper supplier.",
          revW > 0 ? "Medium" : "Low",
          "Customer price sensitivity is unknown, so the projection is only a guide.",
          "stock",
        );
      var con = soldW + useW + wqW,
        rq = S(rcW, "qty");
      if (con > 0 && rq > 1.5 * con)
        add(
          "overbuy:" + p.id,
          p.id,
          "purchasing",
          "Medium",
          "You bought more " + p.name + " than you used",
          "Purchases were " +
            R(rq) +
            " " +
            p.unit +
            " and consumption was " +
            R(con) +
            " in 30 days.",
          ["Bought: " + R(rq) + " " + p.unit, "Sold, used, and wasted: " + R(con) + " " + p.unit],
          "Excess purchases tie up cash and risk spoilage.",
          (rq - con) * cost,
          "Calculated",
          "(bought minus sold, used, and wasted) times current unit cost. Opening stock is not included.",
          "Reduce the next order by about " +
            R(rq - con) +
            " " +
            p.unit +
            " if stock on hand is already enough.",
          "Medium",
          "Opening stock counts would confirm whether this is true over-ordering.",
          "suppliers",
        );
      if (
        hist &&
        on > 0 &&
        !mm.some(function (m) {
          return (m.type === "sold" || m.type === "used" || m.type === "wasted") && inW(m);
        })
      ) {
        var sv = bl.reduce(function (a, b) {
          return a + b.qty * b.cost;
        }, 0);
        if (sv >= 5)
          add(
            "slow:" + p.id,
            p.id,
            "slow",
            "Medium",
            "Cash tied up in " + p.name,
            "Nothing sold, used, or wasted in 30 days.",
            ["Stock on hand: " + R(on) + " " + p.unit, "Cost value: " + $(sv)],
            "Slow stock ties up cash and may expire.",
            sv,
            "Calculated",
            "Quantity on hand times batch cost.",
            "Pause reordering, promote it, or ask the supplier about returns.",
            "Medium",
            "Confirm the stock count is current.",
            "stock",
          );
      }
      var s14 = S(
          ty("sold").filter(function (m) {
            return new Date(m.created_at).getTime() >= now - 14 * 864e5;
          }),
          "qty",
        ),
        p14 = S(
          ty("sold").filter(function (m) {
            var t = new Date(m.created_at).getTime();
            return t >= now - 28 * 864e5 && t < now - 14 * 864e5;
          }),
          "qty",
        );
      if (p14 >= 6 && s14 <= p14 * 0.75)
        add(
          "demand:" + p.id,
          p.id,
          "demand",
          p14 >= 15 ? "Medium" : "Low",
          p.name + " is selling more slowly",
          "Units sold fell " +
            Math.round((1 - s14 / p14) * 100) +
            "% in the last two weeks compared with the two weeks before.",
          ["Last 14 days: " + R(s14) + " " + p.unit, "Previous 14 days: " + R(p14) + " " + p.unit],
          "Slowing sales can mean you are ordering more than demand supports.",
          null,
          "Not calculated",
          "No dollar impact is claimed. This compares recorded units sold only.",
          "Check price, availability, and season before the next order, and consider ordering less.",
          p14 >= 15 ? "Medium" : "Low",
          "Several more weeks of sales history would separate a real trend from normal variation.",
          "sales",
        );
      var cq = S(
        ty("adjusted").filter(function (m) {
          return inW(m) && m.reason === "Count down";
        }),
        "qty",
      );
      if (cq * cost >= 5)
        add(
          "count:" + p.id,
          p.id,
          "count",
          "Low",
          "Stock count corrections on " + p.name,
          "Counts were lowered by " + R(cq) + " " + p.unit + " in 30 days.",
          ["Quantity lowered: " + R(cq) + " " + p.unit],
          "Differences between recorded and counted stock can come from unlogged waste, unrecorded deliveries, or portioning.",
          cq * cost,
          "Estimate",
          "Quantity lowered times current unit cost.",
          "Recount, then check recent deliveries, waste logs, and portion sizes.",
          "Low",
          "This does not identify a cause and is not evidence of theft.",
          "stock",
        );
    });
    if (!hist) notes.push("Slow-stock detection needs 30 days of history.");
    if (
      !c.P.some(function (p) {
        return +p.sell_price > 0;
      })
    )
      notes.push("Add sell prices to unlock margin findings.");
    var o = { High: 0, Medium: 1, Low: 2 };
    out.sort(function (a, b) {
      return o[a.pri] - o[b.pri] || (b.impact.amt || 0) - (a.impact.amt || 0);
    });
    return { items: out, notes: notes };
  },
  parseLines: function (text, today) {
    var UN =
        "lbs?|oz|kg|g|gal|gallons?|qt|l|cases?|dozen|box(?:es)?|bags?|bottles?|each|ea|pcs?|loaf|loaves|sleeves?|packs?",
      nu = function (u) {
        u = (u || "").toLowerCase();
        if (/^lb/.test(u)) return "lb";
        if (/^gallon/.test(u)) return "gal";
        if (/^box/.test(u)) return "box";
        if (/^loaf|^loave/.test(u)) return "loaf";
        if (u === "ea" || /^pc/.test(u)) return "each";
        return u.replace(/s$/, "") || "each";
      },
      yr = (today || "").slice(0, 4) || String(new Date().getFullYear()),
      out = [];
    String(text || "")
      .split(/[\n;,]+/)
      .forEach(function (raw) {
        var s = raw.trim();
        if (!s) return;
        var cost = 0,
          exp = "",
          m;
        if ((m = s.match(/@\s*\$?(\d+(?:\.\d+)?)/) || s.match(/\$\s*(\d+(?:\.\d+)?)/))) {
          cost = +m[1];
          s = s.replace(m[0], "").trim();
        }
        if ((m = s.match(/exp(?:ires?)?\.?\s*(\d{4}-\d{2}-\d{2})/i))) {
          exp = m[1];
          s = s.replace(m[0], "").trim();
        } else if ((m = s.match(/exp(?:ires?)?\.?\s*(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?/i))) {
          var y = m[3] ? (m[3].length === 2 ? "20" + m[3] : m[3]) : yr;
          exp = y + "-" + ("0" + m[1]).slice(-2) + "-" + ("0" + m[2]).slice(-2);
          s = s.replace(m[0], "").trim();
        }
        var q, u, n;
        if (
          (m = s.match(
            new RegExp("^(\\d+(?:\\.\\d+)?)\\s*(" + UN + ")?\\b\\s*(?:of\\s+)?(.+)$", "i"),
          ))
        ) {
          q = +m[1];
          u = m[2];
          n = m[3];
        } else if (
          (m = s.match(
            new RegExp(
              "^(.+?)(?:\\s+[x×]\\s*|\\s*[×:]\\s*)(\\d+(?:\\.\\d+)?)\\s*(" + UN + ")?$",
              "i",
            ),
          ))
        ) {
          n = m[1];
          q = +m[2];
          u = m[3];
        } else if (
          (m = s.match(new RegExp("^(.+?)\\s+(\\d+(?:\\.\\d+)?)\\s*(" + UN + ")?$", "i")))
        ) {
          n = m[1];
          q = +m[2];
          u = m[3];
        } else return;
        n = (n || "")
          .replace(/^of\s+/i, "")
          .replace(/[\s,]+$/, "")
          .trim();
        if (!n || !(q > 0)) return;
        out.push({ name: n, qty: q, unit: nu(u), exp: exp, cost: cost });
      });
    return out;
  },
  parseItems: function (text, today) {
    return FIN.parseLines(text, today).map(function (x) {
      return {
        name: x.name,
        qty: x.qty,
        unit: x.unit,
        exp: x.exp,
        cost: x.cost,
        sell: 0,
        category: "Other",
        min: 0,
        supplier: "",
      };
    });
  },
  parseSales: function (text, today) {
    return FIN.parseLines(text, today).map(function (x) {
      return { name: x.name, qty: x.qty, price: x.cost, date: "", time: "" };
    });
  },
  outcome: function (d, M, now) {
    if (!d.acted_at || !d.product_id || d.kind !== "waste") return { state: "na" };
    var t0 = new Date(d.acted_at).getTime(),
      days = (now - t0) / 864e5,
      bl = d.baseline || {};
    if (days < 14) return { state: "measuring", days: Math.floor(days), need: 14 };
    var mm = M.filter(function (m) {
        var t = new Date(m.created_at).getTime();
        return m.product_id === d.product_id && t >= t0 && t < now;
      }),
      wk = days / 7,
      w =
        FIN.sum(
          mm.filter(function (m) {
            return m.type === "wasted";
          }),
          "value",
        ) / wk,
      sl =
        FIN.sum(
          mm.filter(function (m) {
            return m.type === "sold";
          }),
          "qty",
        ) / wk;
    if (bl.sold_wk > 0 && sl < bl.sold_wk * 0.8)
      return {
        state: "inconclusive",
        why: "Sales also fell, so lower waste may only reflect selling less.",
      };
    var sv = bl.waste_wk - w;
    if (sv <= 0) return { state: "no_improvement" };
    return {
      state: "verified",
      before: FIN.r2(bl.waste_wk),
      after: FIN.r2(w),
      perWeek: FIN.r2(sv),
      total: FIN.r2(sv * wk),
    };
  },
};
window.StockwatchFIN = FIN;
