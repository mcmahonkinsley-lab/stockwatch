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
function sqOptions() {
  return (
    '<option value="">Choose what this is…</option>' +
    (MENU.length
      ? '<optgroup label="Menu items (uses the recipe)">' +
        MENU.map(function (d) {
          return '<option value="m:' + d.id + '">' + esc(d.name) + "</option>";
        }).join("") +
        "</optgroup>"
      : "") +
    '<optgroup label="Products">' +
    P.slice()
      .sort(function (a, b) {
        return a.name.localeCompare(b.name);
      })
      .map(function (p) {
        return '<option value="p:' + p.id + '">' + esc(p.name) + "</option>";
      })
      .join("") +
    '</optgroup><option value="ignore">Not something we track (ignore)</option>'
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
  var pend = d.pending || [];
  if (pend.length)
    h +=
      '<div style="margin:8px 0"><b>' +
      pend.length +
      " Square item" +
      (pend.length === 1 ? "" : "s") +
      ' to match</b><p class="mut" style="margin:2px 0 8px">Tell Stockwatch what each one is, once. Their waiting sales are recorded right away, and future ones automatically.</p>' +
      pend
        .map(function (x, i) {
          return (
            '<div class="item" style="display:block"><div class="row sp"><span><b>' +
            esc(x.name) +
            '</b><br><span class="mut">' +
            x.lines +
            " sale" +
            (x.lines === 1 ? "" : "s") +
            " waiting · " +
            num(+x.qty) +
            ' sold</span></span></div><div class="row" style="margin-top:8px"><select data-q="pick" data-i="' +
            i +
            '" style="width:auto;max-width:100%">' +
            sqOptions() +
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
async function squareMatch(i) {
  var x = ((SQ && SQ.data && SQ.data.pending) || [])[i],
    sel = document.querySelector('[data-q=pick][data-i="' + i + '"]'),
    v = sel && sel.value;
  if (!x || !v) return toast("Choose what this Square item is first.");
  var r = await sb.rpc("sw_square_match", {
    b: biz.id,
    p_name: x.name,
    p_product: v.indexOf("p:") === 0 ? v.slice(2) : null,
    p_menu: v.indexOf("m:") === 0 ? v.slice(2) : null,
    p_ignore: v === "ignore",
  });
  if (r.error) return toast(r.error.message);
  toast(
    v === "ignore"
      ? "Ignoring " + x.name
      : "Matched " +
          x.name +
          ". Recorded " +
          (r.data || 0) +
          " waiting sale" +
          (r.data === 1 ? "" : "s") +
          ".",
  );
  if (r.data) await load();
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
    else if (q === "disconnect") await squareDisconnect();
  } catch (x) {
    toast(x.message || "Something went wrong");
  } finally {
    busy = false;
  }
});
