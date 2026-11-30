/* Stockwatch: sign in, sign up, password reset, startup */
/* ---------- auth ---------- */
function msg(t) {
  $("amsg").textContent = t;
}
function showApp() {
  $("auth").style.display = "none";
  $("shell").style.display = "block";
}
function showAuth() {
  $("auth").style.display = "block";
  $("shell").style.display = "none";
  $("aform").hidden = false;
  $("bform").hidden = true;
  $("rform").hidden = true;
}
function showReset() {
  $("auth").style.display = "block";
  $("shell").style.display = "none";
  $("aform").hidden = true;
  $("bform").hidden = true;
  $("rform").hidden = false;
  msg("Choose a new password.");
}
async function enter(u) {
  user = u;
  var r = await sb.from("businesses").select("id,name").eq("owner_id", u.id).limit(1);
  if (r.error) {
    msg("Could not load your business: " + r.error.message);
    return;
  }
  if (r.data.length) {
    biz = r.data[0];
    showApp();
    await load();
  } else {
    $("aform").hidden = true;
    $("bform").hidden = false;
    msg("Add your business name to finish setup.");
  }
}
$("si").onclick = async function () {
  var r = await sb.auth.signInWithPassword({
    email: $("em").value.trim(),
    password: $("pw").value,
  });
  if (r.error) return msg(r.error.message);
  enter(r.data.user);
};
$("su").onclick = async function () {
  if ($("pw").value.length < 6) return msg("Use a password with at least 6 characters.");
  var r = await sb.auth.signUp({ email: $("em").value.trim(), password: $("pw").value });
  if (r.error) return msg(r.error.message);
  if (!r.data.session) return msg("Check your email for a confirmation link, then sign in.");
  enter(r.data.user);
};
$("bsave").onclick = async function () {
  var bt = this;
  if (bt.disabled) return;
  var n = $("bn").value.trim();
  if (!n) return msg("Enter your business name.");
  bt.disabled = true;
  var r = await sb
    .from("businesses")
    .insert({ owner_id: user.id, name: n })
    .select("id,name")
    .single();
  if (r.error) {
    bt.disabled = false;
    return msg(r.error.message);
  }
  biz = r.data;
  showApp();
  await load();
};
var rec = /type=recovery/.test(location.hash + location.search);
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
$("rsave").onclick = async function () {
  var pw = $("rpw").value;
  if (pw.length < 6) return msg("Use a password with at least 6 characters.");
  var r = await sb.auth.updateUser({ password: pw });
  if (r.error) return msg(r.error.message);
  rec = false;
  history.replaceState(null, "", location.pathname);
  $("rform").hidden = true;
  msg("Password updated.");
  enter(r.data.user);
};
sb.auth.getSession().then(function (r) {
  if (r.data.session && !rec) enter(r.data.session.user);
});
sb.auth.onAuthStateChange(function (ev) {
  if (ev === "PASSWORD_RECOVERY") {
    rec = true;
    showReset();
  }
  if (ev === "SIGNED_OUT") {
    user = biz = null;
    P = [];
    B = [];
    M = [];
    showAuth();
    msg("You are signed out.");
  }
});
