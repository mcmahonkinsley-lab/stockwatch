/* Stockwatch: working without signal (walk-in coolers, basements, patchy wifi).
   - Selling, using, wasting and receiving stock still work offline: each change is saved on this
     phone (the "outbox"), shown in the app straight away, and sent in order once there's signal.
   - The last loaded data is kept on the phone, so Stockwatch can open with no connection at all
     (the service worker, sw.js, keeps the app's own files).
   - Anything that can't wait (new products, counts, orders, settings) says plainly that it needs
     a connection, instead of a confusing "Failed to fetch". */
var OUTBOX_KEY = "sw_outbox_v1",
  SNAP_KEY = "sw_snapshot_v1",
  OUTBOX_FAILED_KEY = "sw_outbox_failed_v1",
  OFFLINE = false, // the last request couldn't reach the server
  OFFLINE_START = false; // opened from the saved copy, so a full load is due when signal returns
var NETERR =
  /failed to fetch|networkerror|network request failed|load failed|fetch failed|internet connection appears|err_internet|err_network/i;
var AUTHERR = /jwt|401|not authenticated|invalid claim|refresh token|session/i;

function isNetErr(e) {
  return NETERR.test(String((e && (e.message || e.details)) || e || ""));
}
// A failed request counts as "offline" for a minute; after that the next action tries the network
// again, so one blip never leaves the app stuck offline.
var OFFLINE_AT = 0;
function setOffline(v) {
  OFFLINE = !!v;
  if (v) OFFLINE_AT = Date.now();
}
function offlineNow() {
  if (typeof DEMO !== "undefined" && DEMO) return false;
  return (
    navigator.onLine === false || OFFLINE_START || (OFFLINE && Date.now() - OFFLINE_AT < 60000)
  );
}
// Turn a raw network failure into words a person can act on.
function friendlyError(t) {
  return isNetErr(t)
    ? "No connection. This needs signal; try again when you're back online."
    : String(t && t.message ? t.message : t);
}

/* ---------- the outbox ---------- */
function outbox() {
  try {
    return JSON.parse(localStorage.getItem(OUTBOX_KEY) || "[]");
  } catch (e) {
    return [];
  }
}
function saveOutbox(q) {
  try {
    localStorage.setItem(OUTBOX_KEY, JSON.stringify(q));
    return true;
  } catch (e) {
    return false;
  }
}
function outboxFor(id) {
  var b = id || (biz && biz.id);
  return outbox().filter(function (x) {
    return x.biz === b && (!user || x.user === user.id);
  });
}
function outboxFailed() {
  try {
    return JSON.parse(localStorage.getItem(OUTBOX_FAILED_KEY) || "[]");
  } catch (e) {
    return [];
  }
}
function localId() {
  return "local-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}
// Save one change for later. item: { fn, args } for a database function, or { table, row } for an insert.
function queueSave(item, label) {
  var q = outbox();
  item.id = item.id || localId();
  item.biz = biz.id;
  item.user = user && user.id;
  item.label = label;
  item.at = item.at || new Date().toISOString();
  q.push(item);
  if (!saveOutbox(q))
    throw new Error("This phone's storage is full, so the change couldn't be saved.");
  setOffline(true);
  saveSnapshot();
  netBar();
  retrySoon();
  return item.id;
}
function unqueue(id) {
  saveOutbox(
    outbox().filter(function (x) {
      return x.id !== id;
    }),
  );
  netBar();
}

// Selling, using or throwing away stock with no signal: take it out here, send it later.
function takeOffline(p, qty, type, reason, args) {
  args.p_created = args.p_created || new Date().toISOString(); // history keeps the real time
  var left = qty,
    val = 0;
  for (var b of bs(p)) {
    if (left <= 0) break;
    var t = Math.min(left, +b.qty);
    val += t * (+b.cost || 0);
    left = num(left - t);
    b.qty = num(+b.qty - t);
  }
  B = B.filter(function (b) {
    return +b.qty > 0;
  });
  var id = queueSave(
    { fn: "take_stock", args: args },
    typeLabel(type) + " " + num(qty) + " " + p.unit + " " + p.name,
  );
  M.unshift({
    id: id,
    business_id: biz.id,
    product_id: p.id,
    product_name: p.name,
    type: type,
    qty: qty - left,
    value: can("costs") ? val : null,
    revenue: args.p_price ? args.p_price * (qty - left) : null,
    reason: reason || null,
    created_at: args.p_created,
    pending: true,
  });
  take.last = null;
  take.queued = id;
  take.val = val;
  if (left > 0) toast("Only " + num(qty - left) + " " + p.unit + " were in stock.");
}
function typeLabel(t) {
  return { sold: "Sold", used: "Used", wasted: "Threw away", received: "Received" }[t] || t;
}
// Receiving a delivery of a product Stockwatch already knows, with no signal.
function recvOffline(p, o) {
  var args = {
    p_product: p.id,
    p_qty: o.qty,
    p_cost: o.cost || 0,
    p_exp: o.exp || null,
    p_supplier: o.supplier || null,
  };
  var id = queueSave(
    { fn: "receive_stock", args: args },
    "Received " + num(o.qty) + " " + p.unit + " " + p.name,
  );
  var at = new Date().toISOString();
  B.push({
    id: id,
    business_id: biz.id,
    product_id: p.id,
    qty: o.qty,
    cost: can("costs") ? o.cost || 0 : null,
    exp: o.exp || null,
    supplier: o.supplier || null,
    created_at: at,
    pending: true,
  });
  M.unshift({
    id: id + "-m",
    business_id: biz.id,
    product_id: p.id,
    product_name: p.name,
    type: "received",
    qty: o.qty,
    value: can("costs") ? o.qty * (o.cost || 0) : null,
    reason: o.supplier || null,
    created_at: at,
    pending: true,
  });
}
// A history row (e.g. a menu item sold) with no signal.
function mvOffline(row) {
  row = Object.assign({ created_at: new Date().toISOString() }, row);
  var id = queueSave(
    { table: "movements", row: Object.assign({}, row) },
    typeLabel(row.type) + " " + num(row.qty) + " " + row.product_name,
  );
  M.unshift(Object.assign({ id: id, pending: true }, row));
  return { data: { id: id }, error: null, queued: true };
}

/* ---------- sending ---------- */
var flushing = false;
// Sends everything waiting, oldest first. Stops at the first network problem and keeps the rest.
// Changes the database refuses are set aside and shown, never silently dropped.
async function flushOutbox(noLoad) {
  if (flushing || !user || navigator.onLine === false || (typeof DEMO !== "undefined" && DEMO))
    return 0;
  var mine = outbox().filter(function (x) {
    return x.user === user.id;
  });
  if (!mine.length) return 0;
  flushing = true;
  var sent = 0,
    failed = [];
  try {
    for (var it of mine) {
      var r;
      try {
        r = it.fn
          ? await sb.rpc(it.fn, it.args)
          : await sb.from(it.table).insert(it.row).select("id").single();
      } catch (e) {
        r = { error: e };
      }
      if (r.error && (isNetErr(r.error) || AUTHERR.test(r.error.message || ""))) {
        setOffline(isNetErr(r.error));
        break; // try again later; the sign-in refreshes itself once there's signal
      }
      setOffline(false);
      saveOutbox(
        outbox().filter(function (x) {
          return x.id !== it.id;
        }),
      );
      if (r.error) {
        failed.push({ label: it.label, error: r.error.message, at: it.at });
        reportError("outbox", it.label + ": " + r.error.message);
      } else sent++;
    }
  } finally {
    flushing = false;
  }
  if (failed.length)
    try {
      localStorage.setItem(
        OUTBOX_FAILED_KEY,
        JSON.stringify(outboxFailed().concat(failed).slice(-20)),
      );
    } catch (e) {}
  if (sent) toast(sent === 1 ? "1 saved change sent." : sent + " saved changes sent.");
  if ((sent || failed.length) && !noLoad && biz) await load();
  netBar();
  return sent;
}

/* ---------- the copy kept on this phone ---------- */
function saveSnapshot() {
  if (!user || !biz || (typeof DEMO !== "undefined" && DEMO)) return;
  var snap = {
    who: { id: user.id, email: user.email },
    bizs: BIZS,
    biz: biz.id,
    role: ROLE,
    at: new Date().toISOString(),
    P: P,
    B: B,
    M: M.slice(0, 1500),
    SU: SU,
    MENU: MENU,
    MING: MING,
  };
  try {
    localStorage.setItem(SNAP_KEY, JSON.stringify(snap));
  } catch (e) {
    try {
      snap.M = M.slice(0, 200); // phone storage is tight: keep the recent history only
      localStorage.setItem(SNAP_KEY, JSON.stringify(snap));
    } catch (e2) {}
  }
}
function readSnapshot() {
  try {
    return JSON.parse(localStorage.getItem(SNAP_KEY) || "null");
  } catch (e) {
    return null;
  }
}
function clearSnapshot() {
  try {
    localStorage.removeItem(SNAP_KEY);
  } catch (e) {}
}
// Use the saved copy, if it belongs to this person. Returns true if the app is now showing it.
function useSnapshot(uid) {
  var s = readSnapshot();
  if (!s || (uid && s.who.id !== uid)) return false;
  user = user || s.who;
  BIZS = s.bizs || [];
  biz =
    BIZS.find(function (b) {
      return b.id === s.biz;
    }) || null;
  if (!biz) return false;
  ROLE = s.role || biz.role || "owner";
  P = s.P || [];
  B = s.B || [];
  M = s.M || [];
  SU = s.SU || [];
  MENU = s.MENU || [];
  MING = s.MING || [];
  DEC = [];
  ALERTS = null;
  TEAM = false;
  POS = false;
  SNAP_AT = s.at;
  setOffline(true);
  return true;
}
var SNAP_AT = null; // when the copy on screen was saved, while offline
function openOffline(uid) {
  if (!useSnapshot(uid)) return false;
  OFFLINE_START = true;
  showApp();
  render();
  retrySoon();
  return true;
}

/* ---------- the bar at the top ---------- */
function netBar() {
  var v = $("view");
  if (!v || !v.parentNode) return;
  var el = $("netbar");
  if (!el) {
    el = document.createElement("div");
    el.id = "netbar";
    v.parentNode.insertBefore(el, v);
  }
  if (typeof DEMO !== "undefined" && DEMO) return (el.innerHTML = "");
  var n = biz ? outboxFor().length : 0,
    bad = outboxFailed(),
    h = "";
  if (offlineNow())
    h +=
      '<div class="card netbar" style="border-left:4px solid var(--amber,#c98a1b)"><b>No connection.</b> <span class="mut">Selling, using, waste and receiving still work and are saved on this phone' +
      (n ? ": " + n + " waiting to send" : "") +
      (SNAP_AT
        ? ". Showing stock as of " +
          new Date(SNAP_AT).toLocaleString("en-US", {
            month: "short",
            day: "numeric",
            hour: "numeric",
            minute: "2-digit",
          })
        : "") +
      ".</span></div>";
  else if (n)
    h +=
      '<div class="card netbar"><b>' +
      n +
      (n === 1 ? " change" : " changes") +
      ' waiting to send.</b> <button data-net="send" style="margin-left:8px;padding:4px 12px">Send now</button></div>';
  if (bad.length)
    h +=
      '<div class="card netbar" style="border-left:4px solid var(--red)"><b>' +
      (bad.length === 1 ? "1 change" : bad.length + " changes") +
      " saved offline couldn't be recorded:</b><ul style='margin:6px 0'>" +
      bad
        .map(function (f) {
          return "<li>" + esc(f.label) + ' <span class="mut">(' + esc(f.error) + ")</span></li>";
        })
        .join("") +
      '</ul><span class="mut">Check these products and enter them again if needed.</span> <button data-net="clear" style="margin-left:8px;padding:4px 12px">Got it</button></div>';
  el.innerHTML = h;
}
document.addEventListener("click", async function (e) {
  var t = e.target.closest && e.target.closest("[data-net]");
  if (!t) return;
  if (t.dataset.net === "send") {
    t.disabled = true;
    setOffline(false);
    var sent = await flushOutbox();
    if (!sent && outboxFor().length)
      toast("Still no connection. They'll send on their own once there's signal.");
  } else if (t.dataset.net === "clear") {
    try {
      localStorage.removeItem(OUTBOX_FAILED_KEY);
    } catch (x) {}
    netBar();
  }
});

/* ---------- coming back online ---------- */
async function backOnline() {
  setOffline(false);
  netBar();
  if (!user || (typeof DEMO !== "undefined" && DEMO)) return;
  if (OFFLINE_START) {
    // Opened from the saved copy: sign-in may need refreshing, then load everything properly.
    var s = await sb.auth.getSession().catch(function () {
      return null;
    });
    if (!s || !s.data || !s.data.session) return; // still can't reach the server
    OFFLINE_START = false;
    SNAP_AT = null;
    await enter(s.data.session.user);
    return;
  }
  await flushOutbox();
  sendErrors();
}
window.addEventListener("online", backOnline);
window.addEventListener("offline", function () {
  setOffline(true);
  netBar();
});
// Retry every 30 seconds while anything is waiting (navigator.onLine can be wrong on weak signal).
// The timer only runs while there's something to send.
var retryT = null;
function retrySoon() {
  if (retryT) return;
  retryT = setInterval(function () {
    if (!user || !(outbox().length || OFFLINE_START)) {
      clearInterval(retryT);
      retryT = null;
      return;
    }
    if (navigator.onLine !== false) backOnline();
  }, 30000);
}
