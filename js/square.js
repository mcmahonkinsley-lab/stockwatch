/* Stockwatch: Square connection (owner only). Connect once per location; sales then arrive every hour.
   Square item names are matched to products or menu items once; unmatched sales wait here until matched. */

var SQ = null; // { biz, status: "checking"|"missing"|"ready", data }
// Coming back from Square's sign-in page: ?square=connected (or cancelled/expired/error).
var SQ_RETURN = (location.search.match(/[?&]square=(\w+)/) || [])[1] || null;
if (SQ_RETURN) history.replaceState(null, "", location.pathname);

async function sqLoad() {
  var id = biz && biz.id,
    r = await sb.rpc("sw_square_status", { b: id });
  if (!biz || biz.id !== id) return;
  SQ = r.error
    ? {
        biz: id,
        status: RPCMISSING.test(r.error.message || "") ? "missing" : "error",
        error: r.error.message,
      }
    : { biz: id, status: "ready", data: r.data };
  if (view === "more") render();
}
// Called after sign-in finishes loading: finish a Square connection that just came back.
async function squareReturn() {
  if (!SQ_RETURN) return;
  var how = SQ_RETURN;
  SQ_RETURN = null;
  view = "more";
  render();
  if (how === "connected") {
    toast("Square connected. Getting your recent sales…");
    await squareSync();
  } else
    toast(
      how === "cancelled"
        ? "Square connection cancelled."
        : "Square connection didn't finish. Please try again.",
    );
}

function sqAgo(t) {
  if (!t) return "never";
  var m = Math.round((Date.now() - new Date(t)) / 60000);
  return m < 1
    ? "just now"
    : m < 60
      ? m + " min ago"
      : m < 1440
        ? Math.round(m / 60) + " h ago"
        : Math.round(m / 1440) + " days ago";
}
// Best guess for a Square item name: "m:<menu id>" or "p:<product id>", or "" when unsure.
// Ignores sizes and extras like "(Large)", "16oz", "lg", then prefers menu items and the longest name match.
function sqSuggest(name) {
  var clean = function (s) {
      return String(s || "")
        .toLowerCase()
        .replace(/\([^)]*\)/g, " ")
        .replace(/\b\d+(\.\d+)?\s*(oz|ml|l|lb|g|ct|pk|pack)\b/g, " ")
        .replace(/\b(small|medium|large|regular|sm|md|lg|xl|reg)\b/g, " ")
        .replace(/[^a-z0-9 ]+/g, " ")
        .replace(/\s+/g, " ")
        .trim();
    },
    n = clean(name);
  if (!n) return "";
  var all = MENU.map(function (d) {
    return { v: "m:" + d.id, n: clean(d.name) };
  }).concat(
    P.map(function (p) {
      return { v: "p:" + p.id, n: clean(p.name) };
    }),
  );
  var exact = all.find(function (x) {
    return x.n === n;
  });
  if (exact) return exact.v;
  var part = all
    .filter(function (x) {
      return x.n.length >= 4 && (n.indexOf(x.n) >= 0 || x.n.indexOf(n) >= 0);
    })
    .sort(function (a, b) {
      return b.n.length - a.n.length;
    });
  return part.length ? part[0].v : "";
}
function sqOptions(sel) {
  var opt = function (v, label) {
    return (
      '<option value="' + v + '"' + (v === sel ? " selected" : "") + ">" + esc(label) + "</option>"
    );
  };
  return (
    '<option value="">Choose what this is…</option>' +
    (MENU.length
      ? '<optgroup label="Menu items (uses the recipe)">' +
        MENU.map(function (d) {
          return opt("m:" + d.id, d.name);
        }).join("") +
        "</optgroup>"
      : "") +
    '<optgroup label="Products">' +
    P.slice()
      .sort(function (a, b) {
        return a.name.localeCompare(b.name);
      })
      .map(function (p) {
        return opt("p:" + p.id, p.name);
      })
      .join("") +
    "</optgroup>" +
    opt("new", "+ Add as a new product") +
    opt("ignore", "Not something we track (ignore)")
  );
}

function squareCard() {
  if (ROLE !== "owner" || (typeof DEMO !== "undefined" && DEMO) || !biz) return "";
  if (!SQ || SQ.biz !== biz.id) {
    SQ = { biz: biz.id, status: "checking" };
    setTimeout(sqLoad, 0);
  }
  var h = '<div class="card" style="margin-top:12px"><b>Square</b>';
  if (SQ.status === "checking")
    return h + '<p class="mut" style="margin:2px 0 0">Checking…</p></div>';
  if (SQ.status === "missing")
    return (
      h +
      '<p class="mut" style="margin:2px 0 0">Not set up yet. Run the Square SQL in Supabase, then reload.</p></div>'
    );
  if (SQ.status === "error")
    return h + '<p class="mut" style="margin:2px 0 0">' + esc(SQ.error) + "</p></div>";
  var d = SQ.data || {};
  if (!d.connected)
    return (
      h +
      '<p class="mut" style="margin:2px 0 8px">Use Square at the register? Connect it and your sales come in automatically every hour: stock goes down, and food cost and reorders stay up to date without importing anything.</p>' +
      '<button class="pri" data-q="connect">Connect Square</button></div>'
    );
  h +=
    '<p class="mut" style="margin:2px 0 8px">Connected to <b>' +
    esc(d.merchant_name || "your Square account") +
    "</b>" +
    (d.environment === "sandbox" ? ' <span class="tag g">Test mode</span>' : "") +
    ". Last sync " +
    sqAgo(d.last_sync_at) +
    " · " +
    (d.recorded_30d || 0) +
    " sales recorded in the last 30 days.</p>" +
    (d.last_error
      ? '<p style="color:var(--red);margin:0 0 8px">Last sync problem: ' +
        esc(d.last_error) +
        "</p>"
      : "");
  var pend = d.pending || [],
    sugg = pend.map(function (x) {
      return sqSuggest(x.name);
    }),
    nSugg = sugg.filter(Boolean).length;
  if (pend.length)
    h +=
      '<div style="margin:8px 0"><div class="row sp"><b>' +
      pend.length +
      " Square item" +
      (pend.length === 1 ? "" : "s") +
      " to match</b>" +
      (nSugg
        ? '<button class="pri" data-q="matchall">Save all ' +
          nSugg +
          " suggestion" +
          (nSugg === 1 ? "" : "s") +
          "</button>"
        : "") +
      '</div><p class="mut" style="margin:2px 0 8px">Tell Stockwatch what each one is, once. Suggestions are filled in for you; fix any that are wrong. Waiting sales are recorded right away, and future ones automatically.</p>' +
      pend
        .map(function (x, i) {
          return (
            '<div class="item" style="display:block"><div class="row sp"><span><b>' +
            esc(x.name) +
            "</b>" +
            (sugg[i] ? ' <span class="tag">Suggested</span>' : "") +
            '<br><span class="mut">' +
            x.lines +
            " sale" +
            (x.lines === 1 ? "" : "s") +
            " waiting · " +
            num(+x.qty) +
            ' sold</span></span></div><div class="row" style="margin-top:8px"><select data-q="pick" data-i="' +
            i +
            '" style="width:auto;max-width:100%">' +
            sqOptions(sugg[i]) +
            '</select><button data-q="match" data-i="' +
            i +
            '">Save</button></div></div>'
          );
        })
        .join("") +
      "</div>";
  return (
    h +
    '<div class="row"><button class="pri" data-q="sync">Sync now</button><button class="bad" data-q="disconnect">Disconnect</button></div><div id="sqmsg" class="mut" style="margin-top:6px"></div></div>'
  );
}

async function sqInvoke(body) {
  var r = await sb.functions.invoke("square", { body: body }),
    m = r.data && r.data.error;
  if (!m && r.error) {
    m = r.error.message || "unknown error";
    try {
      var j = await r.error.context.json();
      m = j.error || j.message || m;
    } catch (x) {}
  }
  return m ? { error: m } : r.data;
}
async function squareConnect() {
  var r = await sqInvoke({ action: "start", business_id: biz.id });
  if (r.error) return toast(r.error);
  location.href = r.url; // Square's sign-in page; it sends the owner back with ?square=connected
}
async function squareSync() {
  if ($("sqmsg")) $("sqmsg").textContent = "Syncing with Square…";
  var r = await sqInvoke({ action: "sync", business_id: biz.id });
  if (r.error) {
    toast("Square: " + r.error);
  } else {
    toast(
      r.recorded
        ? "Recorded " +
            r.recorded +
            " Square sale" +
            (r.recorded === 1 ? "" : "s") +
            (r.waiting ? ". " + r.waiting + " waiting to be matched." : "")
        : r.waiting
          ? r.waiting + " Square sale" + (r.waiting === 1 ? "" : "s") + " waiting to be matched"
          : "Square is up to date",
    );
    if (r.recorded) await load();
  }
  await sqLoad();
}
// Save one match. v is "m:<id>", "p:<id>", "new" or "ignore". Returns sales recorded, or null on error.
async function sqSaveMatch(x, v) {
  if (v === "new") {
    // A Square item Stockwatch doesn't have yet: add it as a product (each, Other), then match it.
    var np = await sb
      .from("products")
      .insert({
        business_id: biz.id,
        name: x.name.replace(/\s*\([^)]*\)\s*$/, "").trim() || x.name,
        unit: "each",
        category: "Other",
        min_qty: 0,
      })
      .select("id")
      .single();
    if (np.error) {
      toast("Could not add the product: " + np.error.message);
      return null;
    }
    v = "p:" + np.data.id;
  }
  var r = await sb.rpc("sw_square_match", {
    b: biz.id,
    p_name: x.name,
    p_product: v.indexOf("p:") === 0 ? v.slice(2) : null,
    p_menu: v.indexOf("m:") === 0 ? v.slice(2) : null,
    p_ignore: v === "ignore",
  });
  if (r.error) {
    toast(r.error.message);
    return null;
  }
  return r.data || 0;
}
async function squareMatch(i) {
  var x = ((SQ && SQ.data && SQ.data.pending) || [])[i],
    sel = document.querySelector('[data-q=pick][data-i="' + i + '"]'),
    v = sel && sel.value;
  if (!x || !v) return toast("Choose what this Square item is first.");
  var n = await sqSaveMatch(x, v);
  if (n === null) return;
  toast(
    v === "ignore"
      ? "Ignoring " + x.name
      : "Matched " + x.name + ". Recorded " + n + " waiting sale" + (n === 1 ? "" : "s") + ".",
  );
  await load();
  await sqLoad();
}
// Save every item whose dropdown currently shows a choice (the suggestions, plus any the owner changed).
async function squareMatchAll() {
  var pend = (SQ && SQ.data && SQ.data.pending) || [],
    items = 0,
    sales = 0;
  for (var i = 0; i < pend.length; i++) {
    var sel = document.querySelector('[data-q=pick][data-i="' + i + '"]');
    if (!sel || !sel.value) continue;
    var n = await sqSaveMatch(pend[i], sel.value);
    if (n === null) break;
    items++;
    sales += n;
  }
  if (!items) return toast("Nothing to save yet.");
  toast(
    "Matched " +
      items +
      " item" +
      (items === 1 ? "" : "s") +
      " and recorded " +
      sales +
      " waiting sale" +
      (sales === 1 ? "" : "s") +
      ".",
  );
  await load();
  await sqLoad();
}
async function squareDisconnect() {
  if (
    !confirm(
      "Disconnect Square from " + biz.name + "? Sales stop coming in. Sales already recorded stay.",
    )
  )
    return;
  var r = await sb.rpc("sw_square_disconnect", { b: biz.id });
  if (r.error) return toast(r.error.message);
  toast("Square disconnected");
  await sqLoad();
}

$("view").addEventListener("click", async function (e) {
  var t = e.target.closest("[data-q]");
  if (!t || t.tagName === "SELECT") return;
  if (busy) return;
  busy = true;
  try {
    var q = t.dataset.q;
    if (q === "connect") await squareConnect();
    else if (q === "sync") await squareSync();
    else if (q === "match") await squareMatch(+t.dataset.i);
    else if (q === "matchall") await squareMatchAll();
    else if (q === "disconnect") await squareDisconnect();
  } catch (x) {
    toast(x.message || "Something went wrong");
  } finally {
    busy = false;
  }
});
