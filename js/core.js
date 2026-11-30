/* Stockwatch: settings, shared state, small helpers, install prompt */
var SUPABASE_URL = "https://watmifdjgtbavzynbcaa.supabase.co",
  KEY = "sb_publishable_n7T2VcfsMlcVbyDML67_kg_29Ujwfli";
if (!window.supabase || !window.supabase.createClient) {
  document.getElementById("boot").style.display = "none";
  document.getElementById("auth").style.display = "block";
  document.getElementById("amsg").textContent =
    "Could not load Supabase. Open this file in a regular browser tab (not inside Claude) with an internet connection, then refresh.";
  document.getElementById("si").disabled = document.getElementById("su").disabled = true;
  throw new Error("Supabase library did not load");
}
var sb = window.supabase.createClient(SUPABASE_URL, KEY),
  user = null,
  biz = null,
  P = [],
  B = [],
  M = [];
var view = "today",
  q = "",
  cat = "All",
  low = false,
  per = "30",
  SU = [],
  busy = false,
  FN = "clever-handler",
  stockSupplier = "All",
  openP = {},
  MENU = [],
  MING = [],
  DEC = [],
  FIND = [],
  phsel = "",
  SOFTFAIL = [],
  ALERTS = null, // morning email settings row; false if the alert_settings table is missing
  todayAll = {}, // which Today lists are expanded ("use", "soon")
  itab = "summary", // Decisions page tab
  BIZS = [], // every location (business) this person can open; biz is the one open now
  ROLE = "owner", // this person's role at the open location: "owner", "manager" or "staff"
  TEAM = []; // team members of the open location (owners only)
var NAV = [
    ["today", "Today"],
    ["stock", "Stock"],
    ["receive", "Receive"],
    ["sales", "Sales"],
    ["suppliers", "Suppliers"],
    ["insights", "Decisions"],
    ["more", "More"],
  ],
  IC = {
    today: "M3 11l9-8 9 8v10h-6v-6H9v6H3z",
    stock: "M3 7l9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4M12 11v10",
    receive: "M3 7h11v9H3zM14 10h4l3 3v3h-7",
    suppliers:
      "M17 21v-2a4 4 0 00-4-4H7a4 4 0 00-4 4v2M10 11a4 4 0 100-8 4 4 0 000 8M21 21v-2a4 4 0 00-3-3.87M16 3.13a4 4 0 010 7.75",
    sales: "M12 2v20M17 6H9.5a3.5 3.5 0 000 7h5a3.5 3.5 0 010 7H6",
    waste: "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13",
    insights: "M4 20V10M10 20V4M16 20v-8M22 20H2",
    more: "M5 12h.01M12 12h.01M19 12h.01",
  };
var CATS = ["Produce", "Dairy", "Bakery", "Meat", "Beverages", "Dry goods", "Other"],
  REASONS = ["Expired", "Spoiled", "Prep error", "Dropped", "Other"];
var $ = function (i) {
  return document.getElementById(i);
};
var IP = null;
window.addEventListener("beforeinstallprompt", function (e) {
  e.preventDefault();
  IP = e;
});
window.addEventListener("appinstalled", function () {
  IP = null;
  toast("Stockwatch installed");
});
function installed() {
  return matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
}
function isIOS() {
  return (
    /iphone|ipad|ipod/i.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
  );
}
function installCard() {
  if (installed())
    return '<div class="card" style="margin-top:12px"><b>Installed</b><p class="mut" style="margin:2px 0 0">You are using the Stockwatch app.</p></div>';
  return '<div class="card" style="margin-top:12px"><b>Get the app</b><p class="mut" style="margin:2px 0 8px">Add Stockwatch to your home screen so it opens full screen with its own icon.</p><button class="pri" data-a="install">Install app</button><div id="instout" class="mut" style="margin-top:8px"></div></div>';
}
async function doInstall() {
  var o = $("instout");
  if (IP) {
    IP.prompt();
    var c = await IP.userChoice;
    IP = null;
    if (c.outcome !== "accepted")
      o.textContent = "No problem. You can install it any time from here.";
    return;
  }
  if (isIOS())
    o.innerHTML =
      "<b>On iPhone or iPad:</b> open this site in <b>Safari</b>, tap the <b>Share</b> button (the square with an arrow), then tap <b>Add to Home Screen</b>.";
  else
    o.innerHTML =
      "Open your browser menu (⋮ or ⋯) and choose <b>Install app</b> or <b>Add to Home screen</b>. On a computer, look for the install icon at the right end of the address bar.";
}
function instHidden() {
  try {
    return !!localStorage.getItem("sw_inst_hide");
  } catch (e) {
    return true;
  }
}
function installBanner() {
  if (installed() || instHidden()) return "";
  return '<div class="card" style="margin-bottom:14px;border-left:4px solid var(--sage)"><div class="row sp"><span><b>Get Stockwatch as an app</b><br><span class="mut">Add it to your home screen so it opens full screen with its own icon.</span></span><span class="row"><button class="pri" data-a="install">Install</button><button data-a="insthide">Not now</button></span></div><div id="instout" class="mut" style="margin-top:8px"></div></div>';
}
function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
  });
}
var MONEY_FMT = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
function money(n) {
  n = +n || 0;
  return (n < 0 ? "-$" : "$") + MONEY_FMT.format(Math.abs(n));
}
// Money that only people allowed to see costs get: "" for staff. pre/post wrap the amount (" · ", " ("…).
function cmoney(n, pre, post) {
  return can("costs") ? (pre || "") + money(n) + (post || "") : "";
}
function num(n) {
  return +(+n).toFixed(2);
}
function toast(t, undo) {
  var e = $("toast");
  if (typeof isNetErr === "function" && isNetErr(t)) {
    t = friendlyError(t); // "Failed to fetch" → what to do about it
    if (typeof netBar === "function") {
      setOffline(true);
      netBar();
    }
  } else if (
    /could not|couldn't|went wrong|failed|error/i.test(t) &&
    typeof reportError === "function"
  )
    reportError("shown", t); // an error someone actually saw on screen
  e.innerHTML =
    esc(t) +
    (undo ? " <button id='undo' style='margin-left:12px;padding:4px 12px'>Undo</button>" : "");
  e.style.display = "flex";
  clearTimeout(toast.t);
  if (undo)
    $("undo").onclick = async function () {
      e.style.display = "none";
      try {
        await undo();
        await load();
        toast("Undone");
      } catch (x) {
        toast("Could not undo");
      }
    };
  toast.t = setTimeout(
    function () {
      e.style.display = "none";
    },
    undo ? 7000 : 3200,
  );
}
function dl(s) {
  if (!s) return 999;
  var p = s.split("-");
  return Math.round((new Date(+p[0], +p[1] - 1, +p[2]) - new Date().setHours(0, 0, 0, 0)) / 864e5);
}
function bs(p) {
  return B.filter(function (b) {
    return b.product_id === p.id;
  }).sort(function (a, b) {
    return (a.exp || "9") < (b.exp || "9") ? -1 : 1;
  });
}
function tot(p) {
  return bs(p).reduce(function (a, b) {
    return a + +b.qty;
  }, 0);
}
function prod(id) {
  return P.find(function (p) {
    return p.id === id;
  });
}
function ago(t) {
  var d = Math.floor((Date.now() - new Date(t)) / 864e5);
  return d < 1 ? "today" : d + "d ago";
}
function weekly(p) {
  var now = Date.now(),
    c = now - 28 * 864e5,
    all = M.filter(function (m) {
      return m.product_id === p.id;
    }),
    first = all.length
      ? Math.min.apply(
          null,
          all.map(function (m) {
            return new Date(m.created_at).getTime();
          }),
        )
      : now,
    days = Math.max(7, Math.min(28, (now - first) / 864e5));
  return (
    M.filter(function (m) {
      return (
        m.product_id === p.id &&
        (m.type === "used" || m.type === "wasted" || m.type === "sold") &&
        new Date(m.created_at) > c
      );
    }).reduce(function (a, m) {
      return a + +m.qty;
    }, 0) /
    (days / 7)
  );
}
function daysOut(p) {
  var w = weekly(p);
  return w > 0 ? Math.round(tot(p) / (w / 7)) : null;
}
function tagFor(b) {
  var n = dl(b.exp);
  if (!b.exp) return '<span class="tag">No date</span>';
  return (
    '<span class="tag ' +
    (n < 0 ? "r" : n <= 3 ? "r" : n <= 7 ? "g" : "") +
    '">' +
    (n < 0 ? "Expired " + -n + "d ago" : n === 0 ? "Expires today" : n + "d left") +
    "</span>"
  );
}
