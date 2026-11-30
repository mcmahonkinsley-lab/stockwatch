/* Stockwatch: sign in, sign up, password reset, startup */
/* ---------- auth ---------- */
function msg(t) {
  $("amsg").textContent = t;
}
// One place that decides which screen is visible: "loading", "signin", "reset", "business", or "app".
// Every element is optional: right after an update a browser can briefly mix a cached old page
// with new scripts, and a missing element must never stop the app from starting.
function showScreen(which) {
  var set = function (id, fn) {
    var el = $(id);
    if (el) fn(el);
  };
  set("boot", function (el) {
    el.style.display = which === "loading" ? "block" : "none";
  });
  set("auth", function (el) {
    el.style.display =
      which === "signin" || which === "reset" || which === "business" ? "block" : "none";
  });
  set("shell", function (el) {
    el.style.display = which === "app" ? "block" : "none";
  });
  [
    ["aform", "signin"],
    ["pitch", "signin"],
    ["demolink", "signin"],
    ["rform", "reset"],
    ["bform", "business"],
  ].forEach(function (x) {
    set(x[0], function (el) {
      el.hidden = which !== x[1];
    });
  });
}
function showApp() {
  showScreen("app");
}
function showAuth() {
  showScreen("signin");
}
function showReset() {
  showScreen("reset");
  msg("Choose a new password.");
}
async function enter(u) {
  user = u;
  try {
    // Link any team invites waiting for this email (js/team.js), then load every location this
    // person owns or works at. Before the staff SQL is run, both quietly fall back to owner-only.
    await sb.rpc("accept_invites").then(
      function () {},
      function () {},
    );
    var r = await loadMyLocations(u);
    if (r.error && isNetErr(r.error) && openOffline(u.id)) return; // no signal: the copy on this phone
    if (r.error) {
      showScreen("signin");
      msg("Could not load your business: " + r.error.message);
      return;
    }
    if (r.data.length) {
      // Each location is its own business. Reopen the one used last on this device.
      BIZS = r.data;
      biz =
        BIZS.find(function (b) {
          return b.id === lastBizId();
        }) || BIZS[0];
      rememberBiz(biz.id);
      ROLE = biz.role;
      showApp();
      $("view").innerHTML = '<p class="mut">Loading your stock…</p>';
      await load();
      await squareReturn(); // finishing a Square connection, if we just came back from Square
    } else {
      showScreen("business");
      msg("Add your business name to finish setup.");
    }
  } catch (e) {
    if (isNetErr(e) && openOffline(u.id)) return;
    reportError("page", "Startup: " + (e.message || e), e.stack);
    showScreen("signin");
    msg("Something went wrong loading Stockwatch: " + (e.message || e) + ". Refresh to try again.");
  }
}
// Disable a button while its request runs, so a double tap can't send it twice.
async function withButton(id, label, run) {
  var b = $(id),
    old = b.textContent;
  if (b.disabled) return;
  b.disabled = true;
  b.textContent = label;
  try {
    await run();
  } finally {
    b.disabled = false;
    b.textContent = old;
  }
}
$("si").onclick = function () {
  return withButton("si", "Signing in…", async function () {
    var r = await sb.auth.signInWithPassword({
      email: $("em").value.trim(),
      password: $("pw").value,
    });
    if (r.error) return msg(r.error.message);
    await enter(r.data.user);
  });
};
$("su").onclick = function () {
  if ($("pw").value.length < 6) return msg("Use a password with at least 6 characters.");
  return withButton("su", "Creating…", async function () {
    var r = await sb.auth.signUp({ email: $("em").value.trim(), password: $("pw").value });
    if (r.error) return msg(r.error.message);
    if (!r.data.session) return msg("Check your email for a confirmation link, then sign in.");
    await enter(r.data.user);
  });
};
$("bsave").onclick = function () {
  var n = $("bn").value.trim();
  if (!n) return msg("Enter your business name.");
  return withButton("bsave", "Saving…", async function () {
    var r = await sb
      .from("businesses")
      .insert({ owner_id: user.id, name: n })
      .select("id,name")
      .single();
    if (r.error) return msg(r.error.message);
    biz = r.data;
    biz.role = "owner";
    ROLE = "owner";
    BIZS = [biz];
    view = "welcome"; // first-run setup (js/onboard.js)
    OB = null;
    showApp();
    await load();
  });
};
var rec = /type=recovery/.test(location.hash + location.search);
if ($("trydemo"))
  $("trydemo").onclick = function (e) {
    e.preventDefault();
    startDemo();
    showApp();
    view = "today";
    render();
  };
$("fp").onclick = async function (e) {
  e.preventDefault();
  var em = $("em").value.trim();
  if (!em) return msg("Enter your email above, then click Forgot password.");
  var r = await sb.auth.resetPasswordForEmail(em, {
    redirectTo: location.origin + location.pathname.replace(/index\.html$/, ""),
  });
  if (r.error) return msg(r.error.message);
  msg("If that email has an account, a reset link is on its way. Check your spam folder too.");
};
$("rsave").onclick = function () {
  var pw = $("rpw").value;
  if (pw.length < 6) return msg("Use a password with at least 6 characters.");
  return withButton("rsave", "Saving…", async function () {
    var r = await sb.auth.updateUser({ password: pw });
    if (r.error) return msg(r.error.message);
    rec = false;
    history.replaceState(null, "", location.pathname);
    msg("Password updated.");
    await enter(r.data.user);
  });
};
// Pressing Enter in a field does the same as its main button.
[
  ["em", "si"],
  ["pw", "si"],
  ["rpw", "rsave"],
  ["bn", "bsave"],
].forEach(function (pair) {
  $(pair[0]).addEventListener("keydown", function (e) {
    if (e.key === "Enter") {
      e.preventDefault();
      $(pair[1]).click();
    }
  });
});
showScreen("loading");
sb.auth
  .getSession()
  .then(function (r) {
    if (rec) return showReset();
    if (r.data && r.data.session) return enter(r.data.session.user);
    // No signal and the sign-in couldn't be refreshed: open the copy saved on this phone.
    if ((navigator.onLine === false || (r.error && isNetErr(r.error))) && openOffline()) return;
    showAuth();
  })
  .catch(function (e) {
    if (isNetErr(e) && openOffline()) return;
    showAuth();
  });
sb.auth.onAuthStateChange(function (ev) {
  if (ev === "PASSWORD_RECOVERY") {
    rec = true;
    showReset();
  }
  if (ev === "SIGNED_OUT") {
    clearSnapshot(); // don't leave the business's data on a shared phone
    OFFLINE_START = false;
    user = biz = null;
    P = [];
    B = [];
    M = [];
    showAuth();
    msg("You are signed out.");
  }
});
