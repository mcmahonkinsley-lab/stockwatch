/* Stockwatch: phone alerts (web push). Anyone on the team can turn alerts on for the location that
   is open, on each phone or computer they use. The morning-digest function sends them each morning. */

// Public half of the push keys (safe to publish). The private half is the VAPID_PRIVATE_KEY secret in Supabase.
var VAPID_PUBLIC =
  "BDyQFFq3_lCu71O0Cj8ATSWWW0JFTVyVNudAV-DjvdH_q1dibC5frqOU52maI1gyfeXjDDKXOyDGLDES984CzY4";
// { biz, status: "checking"|"unsupported"|"needinstall"|"blocked"|"off"|"on"|"missing", row }
var PUSHST = null;

function pushSupported() {
  return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}
function b64ToBytes(s) {
  var pad = "=".repeat((4 - (s.length % 4)) % 4),
    raw = atob((s + pad).replace(/-/g, "+").replace(/_/g, "/")),
    out = new Uint8Array(raw.length);
  for (var i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

// Works out whether this phone has alerts on for the open location, then redraws the More page.
async function checkPush() {
  var id = biz && biz.id;
  if (!pushSupported()) {
    PUSHST = { biz: id, status: isIOS() && !installed() ? "needinstall" : "unsupported" };
  } else if (Notification.permission === "denied") {
    PUSHST = { biz: id, status: "blocked" };
  } else {
    PUSHST = { biz: id, status: "off" };
    try {
      var reg = await navigator.serviceWorker.ready,
        sub = await reg.pushManager.getSubscription();
      if (sub) {
        var r = await sb
          .from("push_subscriptions")
          .select("*")
          .eq("business_id", id)
          .eq("endpoint", sub.endpoint)
          .maybeSingle();
        if (r.error)
          PUSHST = {
            biz: id,
            status: /push_subscriptions/.test(r.error.message) ? "missing" : "off",
          };
        else if (r.data) PUSHST = { biz: id, status: "on", row: r.data };
      }
    } catch (e) {}
  }
  if (view === "more") render();
}

function pushCard() {
  if ((typeof DEMO !== "undefined" && DEMO) || !biz) return "";
  if (!PUSHST || PUSHST.biz !== biz.id) {
    PUSHST = { biz: biz.id, status: "checking" };
    setTimeout(checkPush, 0);
  }
  var s = PUSHST.status,
    h = '<div class="card" style="margin-top:12px"><b>Phone alerts</b>',
    body;
  if (s === "checking") body = '<p class="mut" style="margin:2px 0 0">Checking this phone…</p>';
  else if (s === "needinstall")
    body =
      '<p class="mut" style="margin:2px 0 0">On iPhone and iPad, alerts work once Stockwatch is on your home screen: open this site in Safari, tap Share, then <b>Add to Home Screen</b>. Then open Stockwatch from the home screen and turn alerts on here.</p>';
  else if (s === "unsupported")
    body =
      '<p class="mut" style="margin:2px 0 0">This browser can\'t show alerts. Try Chrome, Edge, or Safari on a phone with Stockwatch installed.</p>';
  else if (s === "blocked")
    body =
      '<p class="mut" style="margin:2px 0 0">Alerts are blocked for Stockwatch on this device. Allow notifications for this site in your browser or phone settings, then reload.</p>';
  else if (s === "missing")
    body =
      '<p class="mut" style="margin:2px 0 0">Not set up yet. Run the phone alerts SQL in Supabase, then reload.</p>';
  else if (s === "off")
    body =
      '<p class="mut" style="margin:2px 0 8px">Get an alert on this phone each morning when something at ' +
      esc(biz.name) +
      ' is expiring or needs ordering.</p><button class="pri" data-p="on">Turn on alerts on this phone</button>';
  else {
    var pr = (PUSHST.row && PUSHST.row.prefs) || {},
      box = function (k, label) {
        return (
          '<label class="row" style="font-weight:500"><input type="checkbox" data-p="pref" data-id="' +
          k +
          '" style="width:auto"' +
          (pr[k] ? " checked" : "") +
          "> " +
          label +
          "</label>"
        );
      };
    body =
      '<p class="mut" style="margin:2px 0 8px">On for ' +
      esc(biz.name) +
      " on this phone. Sent each morning when something needs attention.</p>" +
      box("expiry", "Stock expired or expiring today or tomorrow") +
      box("reorder", "Products to order today") +
      (can("costs") ? box("price", "Supplier price increases") : "") +
      '<div class="row" style="margin-top:8px"><button data-p="test">Send a test alert</button><button class="bad" data-p="off">Turn off on this phone</button></div><div id="ptest" class="mut" style="margin-top:6px"></div>';
  }
  return h + body + "</div>";
}

async function pushOn() {
  var perm = await Notification.requestPermission();
  if (perm !== "granted") {
    PUSHST = { biz: biz.id, status: perm === "denied" ? "blocked" : "off" };
    return render();
  }
  var reg = await navigator.serviceWorker.ready,
    sub =
      (await reg.pushManager.getSubscription()) ||
      (await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: b64ToBytes(VAPID_PUBLIC),
      })),
    j = sub.toJSON(),
    r = await sb
      .from("push_subscriptions")
      .upsert(
        { business_id: biz.id, endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth },
        { onConflict: "business_id,endpoint" },
      )
      .select()
      .single();
  if (r.error) {
    if (/push_subscriptions/.test(r.error.message)) PUSHST = { biz: biz.id, status: "missing" };
    else toast("Could not turn on alerts: " + r.error.message);
    return render();
  }
  PUSHST = { biz: biz.id, status: "on", row: r.data };
  bizFlag("push", true);
  render();
  toast("Phone alerts are on");
}
async function pushOff() {
  var row = PUSHST && PUSHST.row;
  if (row) {
    var r = await sb.from("push_subscriptions").delete().eq("id", row.id);
    if (r.error) return toast(r.error.message);
  }
  PUSHST = { biz: biz.id, status: "off" };
  render();
  toast("Phone alerts are off on this phone");
}
async function pushPref(key, on) {
  var row = PUSHST.row,
    prefs = Object.assign({}, row.prefs || {});
  prefs[key] = on;
  var r = await sb.from("push_subscriptions").update({ prefs: prefs }).eq("id", row.id);
  if (r.error) return toast(r.error.message);
  row.prefs = prefs;
  toast("Saved");
}
async function pushTest() {
  var o = $("ptest");
  if (o) o.textContent = "Sending…";
  var r = await sb.functions.invoke("morning-digest", {
      body: { test: true, push: true, business_id: biz.id },
    }),
    m = r.data && r.data.error;
  if (!m && r.error) {
    m = r.error.message || "unknown error";
    try {
      var j = await r.error.context.json();
      m = j.error || j.message || m;
    } catch (x) {}
  }
  if (o)
    o.innerHTML = m
      ? '<b style="color:var(--red)">Not sent.</b> ' + esc(m)
      : "Sent. It should appear on this phone in a few seconds.";
}

$("view").addEventListener("click", async function (e) {
  var t = e.target.closest("[data-p]");
  if (!t || t.dataset.p === "pref") return;
  if (busy) return;
  busy = true;
  try {
    if (t.dataset.p === "on") await pushOn();
    else if (t.dataset.p === "off") await pushOff();
    else if (t.dataset.p === "test") await pushTest();
  } catch (x) {
    toast(x.message || "Something went wrong");
  } finally {
    busy = false;
  }
});
$("view").addEventListener("change", function (e) {
  if (e.target.dataset.p === "pref") pushPref(e.target.dataset.id, e.target.checked);
});
