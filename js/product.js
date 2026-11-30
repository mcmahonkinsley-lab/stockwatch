/* Stockwatch: product page. Everything about one product: numbers, actions, batches, prices, history. */

var PID = null; // product shown on the product page

var MOVE_LABEL = {
  received: "Received",
  sold: "Sold",
  used: "Used",
  wasted: "Thrown away",
  adjusted: "Count correction",
};

function V_product() {
  var p = prod(PID);
  if (!p)
    return '<div class="card"><b>This product is no longer here.</b><p class="mut">It may have been renamed or removed.</p><button data-a="go" data-id="stock">Back to Stock</button></div>';
  var b = bs(p),
    t = tot(p),
    val = b.reduce(function (a, z) {
      return a + z.qty * z.cost;
    }, 0),
    avg = ucost(p),
    perWeek = weekly(p),
    left = b.length ? daysOut(p) : null,
    sup = SU.find(function (s) {
      return s.id === p.supplier_id;
    }),
    sell = +p.sell_price || 0,
    margin = sell > 0 ? (sell - avg) / sell : null,
    lw = p.min_qty > 0 && t <= p.min_qty,
    moves = M.filter(function (m) {
      return m.product_id === p.id;
    }).slice(0, 15),
    deliveries = M.filter(function (m) {
      return m.product_id === p.id && m.type === "received" && +m.qty > 0 && +m.value > 0;
    }).length;

  var h =
    '<button data-a="go" data-id="stock" style="margin-bottom:10px">← Stock</button>' +
    '<div class="row sp" style="margin-bottom:4px"><h2 style="margin:0">' +
    esc(p.name) +
    "</h2>" +
    (lw ? '<span class="tag r">' + (t > 0 ? "Low stock" : "Out of stock") + "</span>" : "") +
    '</div><p class="mut" style="margin:0 0 14px">' +
    [
      p.category,
      p.area,
      sup && sup.name,
      hasPack(p) && "comes in " + p.pack_unit + "s of " + num(+p.pack_size) + " " + p.unit,
    ]
      .filter(Boolean)
      .map(esc)
      .join(" · ") +
    "</p>";

  h +=
    '<div class="grid" style="margin-bottom:14px">' +
    stat(
      num(t) + " " + esc(p.unit),
      "On hand" + (p.min_qty > 0 ? " · minimum " + num(p.min_qty) : ""),
      lw ? "var(--red)" : "",
    ) +
    (can("costs") ? stat(money(val), "Stock value") : "") +
    stat(
      perWeek > 0 ? num(perWeek) + " " + esc(p.unit) : "–",
      perWeek > 0
        ? "Used per week" + (left !== null ? " · enough for about " + left + " days" : "")
        : "No usage logged yet",
    ) +
    (can("costs")
      ? stat(
          sell > 0 ? money(sell) : money(avg),
          sell > 0
            ? "Sell price · " + Math.round(margin * 100) + "% margin"
            : "Average cost per " + esc(p.unit),
          margin !== null && margin < 0.3 ? "var(--gold)" : "",
        )
      : "") +
    "</div>";

  h +=
    '<div class="row" style="margin-bottom:6px">' +
    (b.length
      ? "<button class='pri' data-a='psell' data-id='" +
        p.id +
        "'>Sold…</button><button data-a='pused' data-id='" +
        p.id +
        "'>Used…</button><button class='bad' data-a='pthrow' data-id='" +
        p.id +
        "'>Throw away…</button>"
      : "") +
    "<button data-a='pcount' data-id='" +
    p.id +
    "'>Correct count</button><button data-a='precv' data-id='" +
    p.id +
    "'>Receive more</button>" +
    (can("edit") ? "<button data-a='ep' data-id='" + p.id + "'>Edit</button>" : "") +
    "</div>";

  h +=
    "<h3>Batches</h3>" +
    (b.length
      ? b
          .map(function (z) {
            return (
              '<div class="item"><span><b>' +
              num(z.qty) +
              " " +
              esc(p.unit) +
              '</b><br><span class="mut">' +
              (can("costs") ? money(z.cost) + " each" : "Batch") +
              (z.supplier ? " · " + esc(z.supplier) : "") +
              (z.received_at ? " · received " + ago(z.received_at) : "") +
              '</span></span><span class="row">' +
              tagFor(z) +
              "<button data-a='eb' data-id='" +
              z.id +
              "'>Edit</button><button class='bad' data-a='throw' data-id='" +
              z.id +
              "'>Throw away</button></span></div>"
            );
          })
          .join("")
      : '<div class="card mut">None in stock. Use <b>Receive more</b> when a delivery arrives, or <b>Correct count</b> if you have some.</div>');

  if (deliveries >= 2)
    h += '<h3>Price history</h3><div class="card">' + priceChart(p.id, p.unit) + "</div>";

  h +=
    "<h3>Recent history</h3>" +
    (moves.length
      ? moves
          .map(function (m) {
            return (
              '<div class="item"><span><b>' +
              (MOVE_LABEL[m.type] || esc(m.type)) +
              " " +
              num(m.qty) +
              " " +
              esc(p.unit) +
              '</b><br><span class="mut">' +
              new Date(m.created_at).toLocaleDateString("en-US", {
                month: "short",
                day: "numeric",
              }) +
              (m.reason ? " · " + esc(m.reason) : "") +
              (whoDid(m) ? " · by " + esc(whoDid(m)) : "") +
              "</span></span>" +
              '<span class="mut">' +
              (!can("costs")
                ? ""
                : +m.revenue
                  ? money(m.revenue)
                  : +m.value
                    ? money(m.value)
                    : "") +
              "</span>" +
              fixBtn(m) +
              "</div>"
            );
          })
          .join("")
      : '<div class="card mut">Nothing recorded for this product yet.</div>');
  return h;
}

/* ---------- fixing a wrong entry (fix-entries.sql) ---------- */
// Owners and managers can remove a wrong sale, use, waste or delivery from the last 60 days.
function fixable(m) {
  return (
    can("edit") &&
    !DEMO &&
    !m.pending &&
    m.type !== "adjusted" &&
    Date.now() - new Date(m.created_at) < 60 * 864e5 &&
    (m.product_id || m.menu_item_id)
  );
}
function fixBtn(m) {
  return fixable(m)
    ? '<button data-fix="' +
        m.id +
        '" style="padding:4px 10px;font-size:13px;margin-left:8px" aria-label="Fix this entry">Fix</button>'
    : "";
}
function fixText(m) {
  var p = m.product_id && prod(m.product_id),
    what = num(m.qty) + " " + (p ? p.unit + " " : "") + m.product_name,
    when = new Date(m.created_at).toLocaleDateString("en-US", { month: "short", day: "numeric" });
  if (m.type === "received")
    return "Remove this delivery of " + what + " (" + when + ")? It comes out of stock.";
  if (!m.product_id)
    return "Remove this sale of " + what + " (" + when + ")? Its ingredients go back into stock.";
  return (
    "Remove this entry: " +
    (MOVE_LABEL[m.type] || m.type).toLowerCase() +
    " " +
    what +
    " (" +
    when +
    ")? The " +
    num(m.qty) +
    " " +
    (p ? p.unit : "") +
    " go back into stock."
  );
}
async function fixEntry(id) {
  var m = M.find(function (x) {
    return x.id === id;
  });
  if (!m || !fixable(m)) return;
  if (offlineNow()) return toast("No connection. Fixing an entry needs signal.");
  if (!confirm(fixText(m) + "\n\nThen enter it again correctly if needed.")) return;
  var r = await sb.rpc("reverse_movement", { p_id: id });
  if (r.error)
    return toast(
      RPCMISSING.test(r.error.message || "")
        ? "Fixing entries isn't switched on yet (fix-entries.sql hasn't been run)."
        : r.error.message,
    );
  await load();
  toast(typeof r.data === "string" ? r.data : "Entry removed");
}
document.addEventListener("click", function (e) {
  var t = e.target.closest && e.target.closest("[data-fix]");
  if (!t || busy) return;
  busy = true;
  fixEntry(t.dataset.fix).finally(function () {
    busy = false;
  });
});

function openProduct(id) {
  PID = id;
  view = "product";
  render();
  scrollTo(0, 0);
}

// Fix one product's stock to what is really on the shelf (a one-product count).
function correctCount(p) {
  var t = num(tot(p));
  ask(
    "Correct count: " + p.name,
    [
      {
        k: "qty",
        l: "How many " + p.unit + " do you have right now? (Stockwatch thinks " + t + ")",
        t: "number",
        v: t,
      },
    ],
    async function (o) {
      if (o.qty === "" || !(+o.qty >= 0)) return toast("Enter the amount you counted.");
      var unit = ucost(p),
        diff = num(+o.qty - t);
      if (!diff) return toast("That matches. Nothing to change.");
      await applyCountLine({ p: p, diff: diff, unit: unit, value: diff * unit });
      await sb.from("stock_counts").insert({
        business_id: biz.id,
        area: p.name,
        items: 1,
        short_value: diff < 0 ? num(diff * unit) : 0,
        over_value: diff > 0 ? num(diff * unit) : 0,
        lines: [
          {
            product: p.name,
            unit: p.unit,
            expected: t,
            counted: +o.qty,
            diff: diff,
            value: num(diff * unit),
          },
        ],
      });
      await refresh();
      toast(
        "Count corrected: " +
          (diff > 0 ? "+" : "") +
          diff +
          " " +
          p.unit +
          " (" +
          (diff > 0 ? "+" : "") +
          money(diff * unit) +
          ")",
      );
    },
    "Save count",
  );
}

// Open Receive with this product already filled in.
function receiveMore(p) {
  view = "receive";
  render();
  scrollTo(0, 0);
  var f = $("rf");
  if (!f) return;
  f.elements.namedItem("name").value = p.name;
  fillReceive(f, p);
  var qty = f.elements.namedItem("qty");
  if (qty) qty.focus();
}
// The delivery form, for a product Stockwatch already knows: fill in its unit, usual cost and
// supplier, and hide the new-product fields (its price, category and minimum stay as they are).
function knownProduct(name) {
  name = String(name || "")
    .trim()
    .toLowerCase();
  return (
    name &&
    P.find(function (x) {
      return x.name.toLowerCase() === name;
    })
  );
}
function fillReceive(f, p) {
  var el = function (n) {
      return f.elements.namedItem(n);
    },
    hint = $("rfhint"),
    extra = $("rfnew");
  if (extra) extra.style.display = p ? "none" : "contents";
  if (!p) {
    if (hint)
      hint.textContent = el("name").value.trim() ? "New product: fill in the details below." : "";
    return;
  }
  el("unit").value = p.unit;
  var s = SU.find(function (x) {
    return x.id === p.supplier_id;
  });
  if (s && el("supplier") && !el("supplier").value) el("supplier").value = s.name;
  var c = ucost(p);
  if (el("cost") && c > 0 && !el("cost").value) el("cost").value = Math.round(c * 100) / 100;
  if (hint)
    hint.textContent =
      num(tot(p)) +
      " " +
      p.unit +
      " on hand" +
      (can("costs") && c > 0 ? " · usually " + money(c) + " per " + p.unit : "") +
      (hasPack(p) ? " · you can also enter " + p.pack_unit + "s" : "");
}
$("view").addEventListener("input", function (e) {
  if (e.target.name !== "name" || !e.target.form || e.target.form.id !== "rf") return;
  fillReceive(e.target.form, knownProduct(e.target.value));
});
