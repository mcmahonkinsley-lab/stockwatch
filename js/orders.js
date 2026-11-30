/* Stockwatch: purchase orders (managers and owners). Create from the reorder list, send to the supplier,
   then receive the delivery against the order: short, damaged and late deliveries are flagged and a
   credit request is written for you. Tables: purchase-orders.sql. */

var POS = []; // recent purchase orders with their lines; false = the SQL hasn't been run yet
var PO_ID = null; // order open on the order page
var PO_MODE = "view"; // "view" | "receive" | "done"
var PO_DONE = null; // summary after receiving

var PO_ISSUES = [
  ["", "OK"],
  ["short", "Short"],
  ["damaged", "Damaged"],
  ["substituted", "Substituted"],
  ["not delivered", "Not delivered"],
];

async function loadPOs() {
  if (!biz || !can("suppliers")) return [];
  var since = new Date(Date.now() - 120 * 864e5).toISOString(),
    r = await sb
      .from("purchase_orders")
      .select("*")
      .eq("business_id", biz.id)
      .gte("created_at", since)
      .order("created_at", { ascending: false })
      .limit(60);
  if (r.error) return false;
  var ids = r.data.map(function (p) {
    return p.id;
  });
  var l = ids.length
    ? await sb.from("purchase_order_lines").select("*").in("po_id", ids)
    : { data: [] };
  r.data.forEach(function (p) {
    p.lines = (l.data || []).filter(function (x) {
      return x.po_id === p.id;
    });
  });
  return r.data;
}
function poById(id) {
  return (POS || []).find(function (p) {
    return p.id === id;
  });
}
function poLabel(po) {
  return "PO-" + po.number;
}
function addDays(n) {
  var d = new Date(Date.now() + n * 864e5);
  return (
    d.getFullYear() +
    "-" +
    ("0" + (d.getMonth() + 1)).slice(-2) +
    "-" +
    ("0" + d.getDate()).slice(-2)
  );
}
function niceDate(s) {
  return s
    ? new Date(s + "T12:00:00").toLocaleDateString("en-US", {
        weekday: "short",
        month: "short",
        day: "numeric",
      })
    : "";
}
function poTotal(po) {
  return po.lines.reduce(function (a, l) {
    return a + l.qty_ordered * l.unit_cost;
  }, 0);
}
// "2 case (48 bottle)" when the product comes in packs.
function poQty(l, qty) {
  var p = prod(l.product_id),
    base = num(qty) + " " + (l.unit || "");
  return p && hasPack(p) ? packText(p, qty) + " (" + base + ")" : base;
}
var PO_STATUS = {
  draft: ["Draft", "g"],
  sent: ["Sent", ""],
  partial: ["Partly received", "g"],
  received: ["Received", ""],
  cancelled: ["Cancelled", "r"],
};
function poTag(po) {
  var s = PO_STATUS[po.status] || [po.status, ""],
    late =
      (po.status === "sent" || po.status === "partial") && po.expected_on && po.expected_on < ld();
  return '<span class="tag ' + (late ? "r" : s[1]) + '">' + (late ? "Late" : s[0]) + "</span>";
}

// The order message for the supplier.
function poText(po) {
  return (
    "Hi" +
    (po.supplier_name ? " " + po.supplier_name : "") +
    ",\n\nPurchase order " +
    poLabel(po) +
    " from " +
    biz.name +
    (po.expected_on ? "\nPlease deliver by " + niceDate(po.expected_on) : "") +
    ":\n\n" +
    po.lines
      .map(function (l) {
        return "- " + l.product_name + ": " + poQty(l, l.qty_ordered);
      })
      .join("\n") +
    (po.notes ? "\n\n" + po.notes : "") +
    "\n\nThank you,\n" +
    biz.name
  );
}
// A credit request for what didn't arrive as ordered, or "" when everything was fine.
function creditText(po) {
  var bad = po.lines.filter(function (l) {
    return l.issue && l.issue !== "extra";
  });
  if (!bad.length) return "";
  var total = 0,
    rows = bad.map(function (l) {
      var missing =
          l.issue === "damaged" || l.issue === "substituted"
            ? l.qty_received
            : Math.max(0, l.qty_ordered - l.qty_received),
        amt = missing * l.unit_cost;
      total += amt;
      return (
        "- " +
        l.product_name +
        ": " +
        (l.issue === "damaged"
          ? poQty(l, missing) + " arrived damaged"
          : l.issue === "substituted"
            ? poQty(l, missing) + " substituted without asking"
            : "ordered " + poQty(l, l.qty_ordered) + ", received " + poQty(l, l.qty_received)) +
        (amt ? " (" + money(amt) + ")" : "") +
        (l.note ? " - " + l.note : "")
      );
    });
  return (
    "Hi" +
    (po.supplier_name ? " " + po.supplier_name : "") +
    ",\n\nOur delivery for " +
    poLabel(po) +
    (po.received_at
      ? " on " +
        new Date(po.received_at).toLocaleDateString("en-US", { month: "short", day: "numeric" })
      : "") +
    " had these problems:\n\n" +
    rows.join("\n") +
    (total
      ? "\n\nPlease credit " +
        money(total) +
        " to our account, or let us know when the rest will arrive."
      : "") +
    "\n\nThank you,\n" +
    biz.name
  );
}

/* ---------- creating ---------- */
async function createPO(supplierKey) {
  var list = recs().filter(function (r) {
    return supplierKey === "none" ? !r.s : r.s && r.s.id === supplierKey;
  });
  if (!list.length) return toast("Nothing to order from this supplier right now.");
  var s = list[0].s,
    r = await sb
      .from("purchase_orders")
      .insert({
        business_id: biz.id,
        supplier_id: s ? s.id : null,
        supplier_name: s ? s.name : null,
        expected_on: addDays(s ? +s.lead_days || 2 : 2),
      })
      .select("*")
      .single();
  if (r.error)
    return toast(
      /purchase_orders/.test(r.error.message)
        ? "Run the purchase orders SQL in Supabase first."
        : r.error.message,
    );
  var lines = list.map(function (x) {
      return {
        po_id: r.data.id,
        business_id: biz.id,
        product_id: x.p.id,
        product_name: x.p.name,
        unit: x.p.unit,
        qty_ordered: x.q,
        unit_cost: Math.round((ucost(x.p) || 0) * 10000) / 10000,
      };
    }),
    rl = await sb.from("purchase_order_lines").insert(lines).select("*");
  if (rl.error) return toast(rl.error.message);
  r.data.lines = rl.data;
  POS = [r.data].concat(POS || []);
  openPO(r.data.id);
  toast("Draft " + poLabel(r.data) + " created. Check it, then send it.");
}
function openPO(id, mode) {
  PO_ID = id;
  PO_MODE = mode || "view";
  view = "po";
  render();
  scrollTo(0, 0);
}

/* ---------- the order page ---------- */
function V_po() {
  var po = poById(PO_ID);
  if (!po)
    return '<div class="card">This order is no longer here. <button data-a="go" data-id="suppliers">Back to Suppliers</button></div>';
  var s = SU.find(function (x) {
      return x.id === po.supplier_id;
    }),
    h =
      '<button data-a="go" data-id="suppliers" style="margin-bottom:10px">← Suppliers</button>' +
      '<div class="row sp" style="margin-bottom:4px"><h2 style="margin:0">' +
      poLabel(po) +
      " · " +
      esc(po.supplier_name || "No supplier") +
      "</h2>" +
      poTag(po) +
      "</div>";
  if (PO_MODE === "done" && PO_DONE) return h + poDoneHtml(po);
  if (PO_MODE === "receive") return h + poReceiveHtml(po);
  var draft = po.status === "draft",
    open = po.status === "sent" || po.status === "partial";
  h +=
    '<p class="mut" style="margin:0 0 12px">' +
    (draft ? "Not sent yet. " : po.sent_at ? "Sent " + ago(po.sent_at) + ". " : "") +
    (po.expected_on ? "Expected " + niceDate(po.expected_on) + "." : "") +
    "</p>";
  if (draft)
    h +=
      '<div class="form" style="margin-bottom:10px"><label>Deliver by<input id="po-exp" type="date" value="' +
      esc(po.expected_on || "") +
      '"></label></div>';
  h += po.lines
    .map(function (l) {
      if (draft)
        return (
          '<div class="item"><span style="flex:1;min-width:140px"><b>' +
          esc(l.product_name) +
          '</b><br><span class="mut">' +
          esc(poQty(l, l.qty_ordered)) +
          '</span></span><span class="row"><label style="margin:0">Qty<input data-pl="qty" data-id="' +
          l.id +
          '" type="number" step="any" min="0" value="' +
          num(l.qty_ordered) +
          '" style="width:80px"></label><label style="margin:0">Cost each<input data-pl="cost" data-id="' +
          l.id +
          '" type="number" step="0.01" min="0" value="' +
          num(l.unit_cost) +
          '" style="width:90px"></label><button class="bad" data-po="rmline" data-id="' +
          l.id +
          '">Remove</button></span></div>'
        );
      return (
        '<div class="item"><span><b>' +
        esc(l.product_name) +
        '</b><br><span class="mut">Ordered ' +
        esc(poQty(l, l.qty_ordered)) +
        (l.qty_received ? " · received " + esc(poQty(l, l.qty_received)) : "") +
        (l.note ? " · " + esc(l.note) : "") +
        "</span></span>" +
        (l.issue
          ? '<span class="tag ' +
            (l.issue === "extra" ? "g" : "r") +
            '">' +
            esc(l.issue) +
            "</span>"
          : "") +
        "</div>"
      );
    })
    .join("");
  if (draft) {
    var have = po.lines.map(function (l) {
      return l.product_id;
    });
    h +=
      '<div class="row" style="margin:6px 0 12px"><select id="po-add" style="width:auto"><option value="">+ Add a product…</option>' +
      P.filter(function (p) {
        return have.indexOf(p.id) < 0;
      })
        .sort(function (a, b) {
          return a.name.localeCompare(b.name);
        })
        .map(function (p) {
          return '<option value="' + p.id + '">' + esc(p.name) + "</option>";
        })
        .join("") +
      "</select></div>";
  }
  h += '<p style="margin:10px 0"><b>Estimated total ' + money(poTotal(po)) + "</b></p>";
  if (draft)
    h +=
      '<div class="row">' +
      (s && s.email
        ? '<a href="mailto:' +
          esc(s.email) +
          "?subject=" +
          encodeURIComponent("Purchase order " + poLabel(po) + " from " + biz.name) +
          "&body=" +
          encodeURIComponent(poText(po)) +
          '" data-po="sent"><button class="pri">Send by email</button></a>'
        : "") +
      (s && s.phone
        ? '<a href="sms:' +
          esc(s.phone) +
          "?&body=" +
          encodeURIComponent(poText(po)) +
          '" data-po="sent"><button>Send by text</button></a>'
        : "") +
      '<button data-po="copy">Copy order</button><button data-po="markSent">Mark as sent</button><button class="bad" data-po="delete">Delete draft</button></div>' +
      (s && (s.email || s.phone)
        ? ""
        : '<p class="mut">Add an email or phone for this supplier to send orders straight from here.</p>');
  else if (open)
    h +=
      '<div class="row"><button class="pri" data-po="receive">Receive delivery</button><button data-po="copy">Copy order</button><button class="bad" data-po="cancel">Cancel order</button></div>';
  else if (po.status === "received") {
    var c = creditText(po);
    if (c) h += poCreditBox(po, c);
  }
  return h;
}

function poReceiveHtml(po) {
  var rows = po.lines
    .map(function (l) {
      var p = prod(l.product_id),
        left = Math.max(0, l.qty_ordered - l.qty_received),
        exp = guessExp(p, p && p.category) || "";
      return (
        '<div class="item porow" data-id="' +
        l.id +
        '" style="display:block"><b>' +
        esc(l.product_name) +
        '</b> <span class="mut">ordered ' +
        esc(poQty(l, l.qty_ordered)) +
        (l.qty_received ? ", " + num(l.qty_received) + " already received" : "") +
        '</span><div class="form" style="margin-top:8px"><label>Received (' +
        esc(l.unit || "") +
        ')<input data-r="qty" type="number" step="any" min="0" value="' +
        num(left) +
        '"></label><label>Cost each ($)<input data-r="cost" type="number" step="0.01" min="0" value="' +
        num(l.unit_cost) +
        '"></label><label>Expires<input data-r="exp" type="date" value="' +
        exp +
        '"></label><label>Problem<select data-r="issue">' +
        PO_ISSUES.map(function (x) {
          return '<option value="' + x[0] + '">' + x[1] + "</option>";
        }).join("") +
        '</select></label><label>Note<input data-r="note" placeholder="Optional"></label></div></div>'
      );
    })
    .join("");
  return (
    '<p class="mut" style="margin:0 0 12px">Check the delivery against the order. Change anything that is different; Stockwatch flags short and missing items for you.</p>' +
    rows +
    '<label class="row" style="font-weight:500;margin:8px 0"><input id="po-more" type="checkbox" style="width:auto"> More of the short items is still coming (keep the order open)</label>' +
    '<div class="countbar"><button class="pri" data-po="doReceive">Receive and add to stock</button></div><button data-po="back">Back</button>'
  );
}

async function receivePO() {
  var po = poById(PO_ID);
  if (!po) return;
  if (offlineNow())
    return toast(
      "No connection. Checking a delivery against an order needs signal. You can use Receive instead; it works offline.",
    );
  var rows = [].slice.call(document.querySelectorAll(".porow")),
    errors = [],
    added = 0;
  for (var row of rows) {
    var l = po.lines.find(function (x) {
        return x.id === row.dataset.id;
      }),
      g = function (k) {
        return row.querySelector('[data-r="' + k + '"]').value;
      },
      qty = +g("qty") || 0,
      cost = +g("cost") || 0,
      left = Math.max(0, l.qty_ordered - l.qty_received),
      issue =
        g("issue") ||
        (qty === 0 && left > 0
          ? "not delivered"
          : qty < left
            ? "short"
            : qty > left
              ? "extra"
              : null),
      p = prod(l.product_id);
    if (qty > 0) {
      try {
        await recv({
          name: p ? p.name : l.product_name,
          qty: qty,
          unit: l.unit || (p && p.unit) || "each",
          exp: g("exp"),
          cost: cost,
          category: p ? p.category : "Other",
          supplier: po.supplier_name || "",
        });
        added++;
      } catch (e) {
        errors.push(l.product_name + ": " + (e.message || "failed"));
        continue;
      }
    }
    var upd = {
        qty_received: num(l.qty_received + qty),
        received_cost: cost,
        issue: issue,
        note: g("note") || null,
      },
      r = await sb.from("purchase_order_lines").update(upd).eq("id", l.id);
    if (r.error) errors.push(l.product_name + ": " + r.error.message);
    else Object.assign(l, upd);
  }
  var keepOpen = $("po-more") && $("po-more").checked,
    complete = po.lines.every(function (l) {
      return l.qty_received >= l.qty_ordered;
    }),
    pu = {
      status: complete || !keepOpen ? "received" : "partial",
      received_at: new Date().toISOString(),
    },
    rp = await sb.from("purchase_orders").update(pu).eq("id", po.id);
  if (!rp.error) Object.assign(po, pu);
  PO_DONE = {
    added: added,
    errors: errors,
    late: po.expected_on && ld() > po.expected_on,
    issues: po.lines.filter(function (l) {
      return l.issue;
    }).length,
  };
  PO_MODE = "done";
  await load();
}
function poDoneHtml(po) {
  var d = PO_DONE,
    c = creditText(po),
    h =
      '<div class="card" style="border-left:4px solid ' +
      (d.issues || d.late ? "var(--gold)" : "var(--sage)") +
      '"><b>' +
      d.added +
      " product" +
      (d.added === 1 ? "" : "s") +
      " added to stock</b>" +
      (d.issues || d.late
        ? '<p style="margin:4px 0 0">' +
          (d.issues
            ? d.issues + " item" + (d.issues === 1 ? "" : "s") + " didn't arrive as ordered. "
            : "") +
          (d.late ? "This delivery was late (expected " + niceDate(po.expected_on) + ")." : "") +
          "</p>"
        : '<p class="mut" style="margin:4px 0 0">Everything arrived as ordered.</p>') +
      (d.errors.length
        ? '<p style="color:var(--red);margin:6px 0 0">' + esc(d.errors.join(" · ")) + "</p>"
        : "") +
      "</div>";
  if (c) h += poCreditBox(po, c);
  return (
    h +
    '<div class="row" style="margin-top:12px"><button data-a="go" data-id="suppliers">Back to Suppliers</button></div>'
  );
}
function poCreditBox(po, c) {
  var s = SU.find(function (x) {
    return x.id === po.supplier_id;
  });
  return (
    '<div class="card" style="margin-top:12px"><b>Credit request</b><p class="mut" style="margin:2px 0 8px">Ready to send to ' +
    esc(po.supplier_name || "the supplier") +
    ":</p>" +
    '<textarea id="po-credit" rows="8" readonly>' +
    esc(c) +
    '</textarea><div class="row" style="margin-top:8px">' +
    (s && s.email
      ? '<a href="mailto:' +
        esc(s.email) +
        "?subject=" +
        encodeURIComponent("Credit request for " + poLabel(po)) +
        "&body=" +
        encodeURIComponent(c) +
        '"><button class="pri">Email it</button></a>'
      : "") +
    '<button data-po="copyCredit">Copy</button></div></div>'
  );
}

/* ---------- Suppliers page and Today ---------- */
function poSection() {
  if (POS === false)
    return '<h3>Purchase orders</h3><div class="card mut">Not set up yet. Run the purchase orders SQL in Supabase, then reload.</div>';
  var list = (POS || []).filter(function (p) {
    return p.status !== "cancelled";
  });
  if (!list.length) return "";
  var open = list.filter(function (p) {
      return p.status === "draft" || p.status === "sent" || p.status === "partial";
    }),
    done = list
      .filter(function (p) {
        return p.status === "received";
      })
      .slice(0, 5),
    row = function (p) {
      var issues = p.lines.filter(function (l) {
        return l.issue && l.issue !== "extra";
      }).length;
      return (
        '<button class="item prow" data-po="open" data-id="' +
        p.id +
        '"><span class="prow-name"><b>' +
        poLabel(p) +
        " · " +
        esc(p.supplier_name || "No supplier") +
        '</b><br><span class="mut">' +
        p.lines.length +
        " item" +
        (p.lines.length === 1 ? "" : "s") +
        " · " +
        money(poTotal(p)) +
        (p.expected_on && p.status !== "received" ? " · expected " + niceDate(p.expected_on) : "") +
        (p.received_at && p.status === "received" ? " · received " + ago(p.received_at) : "") +
        '</span></span><span class="row">' +
        (issues
          ? '<span class="tag r">' + issues + " problem" + (issues === 1 ? "" : "s") + "</span>"
          : "") +
        poTag(p) +
        "</span></button>"
      );
    };
  return (
    (open.length ? "<h3>Open purchase orders</h3>" + open.map(row).join("") : "") +
    (done.length ? "<h3>Recently received</h3>" + done.map(row).join("") : "")
  );
}
// Today: deliveries due today or overdue.
function poDue() {
  if (!can("suppliers") || !POS) return [];
  return POS.filter(function (p) {
    return (
      (p.status === "sent" || p.status === "partial") && p.expected_on && p.expected_on <= ld()
    );
  });
}

/* ---------- events ---------- */
async function poSaveLine(id, patch) {
  var po = poById(PO_ID),
    l =
      po &&
      po.lines.find(function (x) {
        return x.id === id;
      });
  if (!l) return;
  var r = await sb.from("purchase_order_lines").update(patch).eq("id", id);
  if (r.error) return toast(r.error.message);
  Object.assign(l, patch);
  render();
}
$("view").addEventListener("change", async function (e) {
  var t = e.target;
  if (t.dataset.pl === "qty" && +t.value > 0)
    return poSaveLine(t.dataset.id, { qty_ordered: +t.value });
  if (t.dataset.pl === "cost") return poSaveLine(t.dataset.id, { unit_cost: +t.value || 0 });
  if (t.id === "po-exp") {
    var po = poById(PO_ID),
      r = await sb
        .from("purchase_orders")
        .update({ expected_on: t.value || null })
        .eq("id", PO_ID);
    if (r.error) return toast(r.error.message);
    po.expected_on = t.value || null;
    return render();
  }
  if (t.id === "po-add" && t.value) {
    var p = prod(t.value),
      po2 = poById(PO_ID),
      ins = await sb
        .from("purchase_order_lines")
        .insert({
          po_id: PO_ID,
          business_id: biz.id,
          product_id: p.id,
          product_name: p.name,
          unit: p.unit,
          qty_ordered: hasPack(p) ? +p.pack_size : 1,
          unit_cost: Math.round((ucost(p) || 0) * 10000) / 10000,
        })
        .select("*")
        .single();
    if (ins.error) return toast(ins.error.message);
    po2.lines.push(ins.data);
    render();
  }
});
$("view").addEventListener("click", async function (e) {
  var t = e.target.closest("[data-po]");
  if (!t) return;
  var a = t.dataset.po,
    po = poById(PO_ID);
  if (a === "open") return openPO(t.dataset.id);
  if (a === "create") return createPO(t.dataset.id);
  if (a === "back") return openPO(PO_ID);
  if (a === "receive") return openPO(PO_ID, "receive");
  if (a === "copy" || a === "copyCredit") {
    try {
      await navigator.clipboard.writeText(a === "copy" ? poText(po) : creditText(po));
      toast("Copied");
    } catch (x) {
      toast("Could not copy. Select the text instead.");
    }
    return;
  }
  if (a === "sent" || a === "markSent") {
    // The email/text link opens the phone's app; the order counts as sent from now.
    var pu = { status: "sent", sent_at: new Date().toISOString() },
      r = await sb.from("purchase_orders").update(pu).eq("id", po.id);
    if (r.error) return toast(r.error.message);
    Object.assign(po, pu);
    if (a === "markSent") render();
    else setTimeout(render, 300);
    return toast(poLabel(po) + " marked as sent");
  }
  if (a === "rmline") {
    if (po.lines.length === 1)
      return toast("An order needs at least one item. Delete the draft instead.");
    var rl = await sb.from("purchase_order_lines").delete().eq("id", t.dataset.id);
    if (rl.error) return toast(rl.error.message);
    po.lines = po.lines.filter(function (l) {
      return l.id !== t.dataset.id;
    });
    return render();
  }
  if (a === "delete" || a === "cancel") {
    if (
      !confirm(
        a === "delete"
          ? "Delete this draft order?"
          : "Cancel " + poLabel(po) + "? Let the supplier know too.",
      )
    )
      return;
    var rd =
      a === "delete"
        ? await sb.from("purchase_orders").delete().eq("id", po.id)
        : await sb.from("purchase_orders").update({ status: "cancelled" }).eq("id", po.id);
    if (rd.error) return toast(rd.error.message);
    if (a === "delete")
      POS = POS.filter(function (p) {
        return p.id !== po.id;
      });
    else po.status = "cancelled";
    view = "suppliers";
    render();
    return toast(a === "delete" ? "Draft deleted" : poLabel(po) + " cancelled");
  }
  if (a === "doReceive") {
    if (busy) return;
    busy = true;
    t.disabled = true;
    t.textContent = "Receiving…";
    try {
      await receivePO();
    } catch (x) {
      toast(x.message || "Could not receive the delivery");
    } finally {
      busy = false;
    }
  }
});
