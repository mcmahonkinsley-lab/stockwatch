/* Stockwatch: Decisions → Month end. Opening stock + purchases − closing stock = food used,
   per month, with a CSV for the accountant. The numbers come from sw_month_report (month-end.sql). */

var MREP = null; // { biz, month: "YYYY-MM-01", status: "loading"|"ready"|"missing"|"error", data, error }

function monthStart(d) {
  return d.getFullYear() + "-" + ("0" + (d.getMonth() + 1)).slice(-2) + "-01";
}
// The report opens on the last full month.
function defaultMonth() {
  var d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() - 1);
  return monthStart(d);
}
function monthChoices() {
  var out = [],
    d = new Date();
  d.setDate(1);
  for (var i = 0; i < 13; i++) {
    out.push([
      monthStart(d),
      d.toLocaleDateString("en-US", { month: "long", year: "numeric" }) +
        (i === 0 ? " (so far)" : ""),
    ]);
    d.setMonth(d.getMonth() - 1);
  }
  return out;
}

async function loadMonth(m) {
  var id = biz.id;
  MREP = { biz: id, month: m, status: "loading" };
  render();
  var r = await sb.rpc("sw_month_report", { b: id, month_start: m });
  if (!biz || biz.id !== id || !MREP || MREP.month !== m) return;
  MREP = r.error
    ? {
        biz: id,
        month: m,
        status: RPCMISSING.test(r.error.message || "") ? "missing" : "error",
        error: r.error.message,
      }
    : { biz: id, month: m, status: "ready", data: r.data };
  if (view === "insights") render();
}

function monthTab() {
  if (!MREP || MREP.biz !== biz.id) {
    MREP = { biz: biz.id, month: defaultMonth(), status: "loading" };
    setTimeout(function () {
      loadMonth(MREP.month);
    }, 0);
  }
  var h =
    '<div class="row sp" style="margin-bottom:10px"><label class="row" style="margin:0;font-weight:600">Month <select id="mrepsel" style="width:auto">' +
    monthChoices()
      .map(function (c) {
        return (
          '<option value="' +
          c[0] +
          '"' +
          (c[0] === MREP.month ? " selected" : "") +
          ">" +
          c[1] +
          "</option>"
        );
      })
      .join("") +
    "</select></label>" +
    (MREP.status === "ready"
      ? '<button data-a="mcsv">Download for your accountant (CSV)</button>'
      : "") +
    "</div>";
  if (MREP.status === "loading") return h + '<p class="mut">Working out the month…</p>';
  if (MREP.status === "missing")
    return (
      h +
      '<div class="card mut">Not set up yet. Run the month-end SQL in Supabase, then reload.</div>'
    );
  if (MREP.status === "error")
    return (
      h + '<div class="card" style="border-left:4px solid var(--red)">' + esc(MREP.error) + "</div>"
    );
  var r = MREP.data,
    pct = r.food_cost_pct != null ? +r.food_cost_pct + "% of sales" : "no sales recorded",
    wasteDiff = +r.waste - +r.waste_prev;
  h +=
    (r.partial
      ? '<div class="card mut" style="margin-bottom:12px">This month isn\'t over yet: closing stock is today\'s stock.</div>'
      : "") +
    '<div class="grid">' +
    stat(money(r.opening_value), "Opening stock") +
    stat(money(r.purchases), "Purchases") +
    stat(money(r.closing_value), "Closing stock") +
    stat(money(r.food_used), "Food used · " + pct, r.food_cost_pct > 35 ? "var(--gold)" : "") +
    "</div>" +
    '<div class="card" style="margin-top:12px"><b>Where the food went</b>' +
    [
      ["Sold as products", r.sold_cost],
      ["Used in menu items and prep", r.used_cost],
      ["Thrown away", r.waste],
      ["Missing in counts", r.count_shortfall],
      ["Found in counts", -r.count_found],
    ]
      .filter(function (x) {
        return +x[1];
      })
      .map(function (x) {
        return (
          '<div class="row sp" style="margin-top:6px"><span>' +
          x[0] +
          "</span><b>" +
          money(x[1]) +
          "</b></div>"
        );
      })
      .join("") +
    '<div class="mut" style="margin-top:8px">Opening ' +
    money(r.opening_value) +
    " + purchases " +
    money(r.purchases) +
    " − closing " +
    money(r.closing_value) +
    " = " +
    money(r.food_used) +
    ". Past stock values are rebuilt from your history; a count at month end makes them exact.</div></div>";
  var notes = [];
  if (+r.waste || +r.waste_prev)
    notes.push(
      "Waste " +
        money(r.waste) +
        (+r.waste_prev
          ? (wasteDiff < 0 ? ", down " + money(-wasteDiff) : ", up " + money(wasteDiff)) +
            " from the month before"
          : ""),
    );
  (r.price_increases || []).forEach(function (x) {
    notes.push(x.name + " went up " + x.pct + "% (" + money(x.from) + " → " + money(x.to) + ")");
  });
  if (notes.length)
    h +=
      '<div class="card" style="margin-top:12px"><b>Worth knowing</b>' +
      notes
        .map(function (n) {
          return '<div class="mut" style="margin-top:6px">' + esc(n) + "</div>";
        })
        .join("") +
      "</div>";
  if ((r.by_supplier || []).length)
    h +=
      "<h3>Purchases by supplier</h3>" +
      r.by_supplier
        .map(function (x) {
          return (
            '<div class="item"><span>' +
            esc(x.supplier) +
            "</span><b>" +
            money(x.amount) +
            "</b></div>"
          );
        })
        .join("");
  h +=
    "<h3>Products</h3>" +
    ((r.products || []).length
      ? r.products
          .map(function (p) {
            return (
              '<div class="item"><span><b>' +
              esc(p.name) +
              '</b><br><span class="mut">Opened ' +
              num(+p.open_qty) +
              " · bought " +
              num(+p.bought_qty) +
              " · used " +
              num(+p.used_qty) +
              (+p.waste_qty ? " · wasted " + num(+p.waste_qty) : "") +
              (+p.count_adjust_qty
                ? " · count " + (+p.count_adjust_qty > 0 ? "+" : "") + num(+p.count_adjust_qty)
                : "") +
              " · closed " +
              num(+p.close_qty) +
              " " +
              esc(p.unit) +
              "</span></span><b>" +
              money(p.close_value) +
              "</b></div>"
            );
          })
          .join("")
      : '<div class="card mut">Nothing moved this month.</div>');
  return h;
}

// CSV for the accountant: a summary block, then one row per product.
function monthCsv(r) {
  var q = function (s) {
      return '"' + String(s == null ? "" : s).replace(/"/g, '""') + '"';
    },
    m2 = function (n) {
      return (+n || 0).toFixed(2);
    },
    n = function (x) {
      return String(+x || 0);
    },
    lines = [
      ["Stockwatch month-end report", biz.name.replace(/,/g, " "), r.month_label].join(","),
      "",
      "Opening stock value," + m2(r.opening_value),
      "Purchases," + m2(r.purchases),
      "Closing stock value," + m2(r.closing_value),
      "Cost of food used (COGS)," + m2(r.food_used),
      "Sales revenue," + m2(r.revenue),
      "Food cost %," + (r.food_cost_pct != null ? r.food_cost_pct : ""),
      "Waste," + m2(r.waste),
      "Missing in counts," + m2(r.count_shortfall),
      "",
      "Product,Unit,Opening qty,Opening value,Bought qty,Bought value,Used/sold qty,Wasted qty,Count adjustment qty,Closing qty,Closing value",
    ];
  (r.products || []).forEach(function (p) {
    lines.push(
      [
        q(p.name),
        p.unit,
        n(p.open_qty),
        m2(p.open_value),
        n(p.bought_qty),
        m2(p.bought_value),
        n(p.used_qty),
        n(p.waste_qty),
        n(p.count_adjust_qty),
        n(p.close_qty),
        m2(p.close_value),
      ].join(","),
    );
  });
  return lines.join("\n") + "\n";
}

$("view").addEventListener("change", function (e) {
  if (e.target.id === "mrepsel") loadMonth(e.target.value);
});
$("view").addEventListener("click", function (e) {
  if (!e.target.closest("[data-a=mcsv]") || !MREP || !MREP.data) return;
  var a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([monthCsv(MREP.data)], { type: "text/csv" }));
  a.download =
    "stockwatch-" + biz.name.replace(/[^\w]+/g, "-").toLowerCase() + "-" + MREP.data.month + ".csv";
  a.click();
});
