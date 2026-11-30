/* Stockwatch: automatic error reports.
   When something breaks on someone's phone (a script error, a page that can't be shown, an error
   message they were shown, a saved-offline change the database refused), a short report is saved to
   the app_errors table (supabase/sql/error-reports.sql) so you can see it without being told.
   Loaded first, so it catches problems in every other file. Reports wait on the device until someone
   is signed in, and the same problem is only sent once per visit. */
var ERR_KEY = "sw_errors_v1",
  ERR_SEEN = {},
  ERR_SENT = 0,
  ERR_MAX = 25; // per visit, so one broken loop can't flood the table

function errQueue() {
  try {
    return JSON.parse(localStorage.getItem(ERR_KEY) || "[]");
  } catch (e) {
    return [];
  }
}
function errSave(q) {
  try {
    localStorage.setItem(ERR_KEY, JSON.stringify(q.slice(-30)));
  } catch (e) {}
}
// kind: "script" | "promise" | "page" | "shown" | "outbox"
function reportError(kind, message, stack) {
  try {
    message = String(message || "Unknown error").slice(0, 1000);
    var key = kind + "|" + message;
    if (ERR_SEEN[key] || ERR_SENT >= ERR_MAX) return;
    ERR_SEEN[key] = 1;
    ERR_SENT++;
    var g = function (n) {
      return typeof window[n] !== "undefined" ? window[n] : null;
    };
    var b = g("biz");
    var q = errQueue();
    q.push({
      kind: kind,
      message: message,
      stack: stack ? String(stack).slice(0, 3000) : null,
      page: g("view"),
      version: typeof appVersion === "function" ? appVersion() : null,
      business_id: b && b.id && !g("DEMO") ? b.id : null,
      role: g("ROLE"),
      online: navigator.onLine !== false,
      path: location.pathname, // never the query or hash: sign-in links carry tokens there
      device: (navigator.userAgent || "").slice(0, 200),
      at: new Date().toISOString(),
    });
    errSave(q);
    setTimeout(sendErrors, 0);
  } catch (e) {
    // reporting must never cause a problem of its own
  }
}
var errSending = false;
async function sendErrors() {
  var u = typeof user !== "undefined" ? user : null;
  if (errSending || !u || (typeof DEMO !== "undefined" && DEMO) || navigator.onLine === false)
    return;
  var q = errQueue();
  if (!q.length || typeof sb === "undefined" || !sb) return;
  errSending = true;
  try {
    var rows = q.map(function (r) {
      var o = Object.assign({}, r);
      o.happened_at = o.at;
      delete o.at;
      return o;
    });
    var res = await sb.from("app_errors").insert(rows);
    // Sent, or the table isn't there yet / refused it: either way don't keep retrying the same rows.
    if (!res || !res.error || !/fetch|network|load failed/i.test(res.error.message || ""))
      errSave(errQueue().slice(q.length));
  } catch (e) {
  } finally {
    errSending = false;
  }
}

window.addEventListener("error", function (e) {
  if (!e || !e.message) return; // a broken image or similar, not a script error
  reportError(
    "script",
    e.message +
      (e.filename ? " (" + e.filename.split("/").pop().split("?")[0] + ":" + e.lineno + ")" : ""),
    e.error && e.error.stack,
  );
});
window.addEventListener("unhandledrejection", function (e) {
  var r = e && e.reason;
  reportError("promise", (r && r.message) || String(r), r && r.stack);
});
window.addEventListener("online", function () {
  sendErrors();
});
