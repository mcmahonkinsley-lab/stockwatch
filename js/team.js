/* Stockwatch: staff accounts. Owners invite people by email to a location as Staff or Manager.
   The database rules (supabase/sql/staff-accounts.sql) enforce access; this file decides what each
   role sees in the app and runs the Team card on the More page. */

// What each role may do. Owners can do everything.
//   costs     - see stock values, unit costs and margins (managers yes, staff no)
//   money     - Decisions page and All locations: revenue, profit, food cost (owner only)
//   suppliers - Suppliers page, editing suppliers (managers yes)
//   edit      - edit products (managers yes)
var ROLE_CAN = { manager: ["costs", "suppliers", "edit"], staff: [] };
function can(what) {
  if (ROLE === "owner") return true;
  return (ROLE_CAN[ROLE] || []).indexOf(what) >= 0;
}
var ROLE_LABEL = { owner: "Owner", manager: "Manager", staff: "Staff" };

// Screens a role may open, and the bottom-menu items it sees.
function viewAllowed(v) {
  if (v === "insights" || v === "alllocs") return can("money");
  if (v === "suppliers" || v === "po") return can("suppliers"); // purchase orders show costs
  if (v === "menu") return can("edit"); // recipes show prices and ingredient costs
  return true;
}
// The Menu & recipes button, for people allowed to open it.
function menuBtn() {
  return can("edit") ? '<button data-a="go" data-id="menu">Menu &amp; recipes</button>' : "";
}
function navItems() {
  return NAV.filter(function (n) {
    return viewAllowed(n[0]);
  });
}

// Every location this person owns or works at, with their role at each.
// Before the staff SQL is run, memberships doesn't exist and this returns just the owned locations.
async function loadMyLocations(u) {
  var r = await sb.from("businesses").select("id,name,owner_id").order("name");
  if (r.error) return r;
  var mem = await sb.from("memberships").select("business_id,role").eq("user_id", u.id),
    roles = {};
  if (!mem.error)
    (mem.data || []).forEach(function (m) {
      roles[m.business_id] = m.role;
    });
  return {
    data: (r.data || [])
      .filter(function (b) {
        return b.owner_id === u.id || roles[b.id];
      })
      .map(function (b) {
        return {
          id: b.id,
          name: b.name,
          owner_id: b.owner_id,
          role: b.owner_id === u.id ? "owner" : roles[b.id],
        };
      }),
  };
}

// Team list for the open location (owners only). false = the staff SQL hasn't been run yet.
async function loadTeam() {
  if (ROLE !== "owner" || !biz) return [];
  var r = await sb.from("memberships").select("*").eq("business_id", biz.id).order("created_at");
  return r.error ? false : r.data || [];
}

// "you", or the part of a teammate's email before the @, for history lines.
function whoDid(m) {
  if (!m || !m.created_by) return "";
  if (user && m.created_by === user.id) return "you";
  var t = (TEAM || []).find(function (x) {
    return x.user_id === m.created_by;
  });
  return t ? t.email.split("@")[0] : "";
}

function appUrl() {
  return location.origin + location.pathname.replace(/index\.html$/, "");
}
function inviteText(email) {
  return (
    "Hi! I've added you to " +
    biz.name +
    " on Stockwatch.\n\n" +
    "1. Go to " +
    appUrl() +
    "\n2. Tap Create account and sign up with " +
    email +
    "\n3. Confirm your email (check spam), then sign in.\n\n" +
    "You'll go straight to " +
    biz.name +
    "."
  );
}

function teamCard() {
  if (ROLE !== "owner" || (typeof DEMO !== "undefined" && DEMO)) return "";
  var h =
    '<div class="card" style="margin-top:12px"><b>Team at ' +
    esc(biz.name) +
    "</b>" +
    '<p class="mut" style="margin:2px 0 8px"><b>Staff</b> can receive deliveries, count, and log sales, usage and waste. <b>Managers</b> can also manage suppliers, reorders and products. Only you see money pages, the team, locations and settings.</p>';
  if (TEAM === false)
    return (
      h +
      '<p class="mut" style="margin:0">Not set up yet. Run the staff accounts SQL in Supabase, then reload.</p></div>'
    );
  h +=
    (TEAM.length
      ? TEAM.map(function (m) {
          return (
            '<div class="row sp" style="margin-bottom:6px"><span>' +
            esc(m.email) +
            " " +
            (m.user_id ? '<span class="tag">Active</span>' : '<span class="tag g">Invited</span>') +
            '</span><span class="row"><select data-t="role" data-id="' +
            m.id +
            '" style="width:auto">' +
            ["staff", "manager"]
              .map(function (r) {
                return (
                  '<option value="' +
                  r +
                  '"' +
                  (m.role === r ? " selected" : "") +
                  ">" +
                  ROLE_LABEL[r] +
                  "</option>"
                );
              })
              .join("") +
            '</select><button class="bad" data-t="remove" data-id="' +
            m.id +
            '">Remove</button></span></div>'
          );
        }).join("")
      : '<p class="mut">No one else yet.</p>') +
    '<div class="form" style="margin-top:10px"><label>Email<input id="tmail" type="email" placeholder="sam@example.com"></label>' +
    '<label>Role<select id="trole"><option value="staff">Staff</option><option value="manager">Manager</option></select></label>' +
    '<div><button class="pri" data-t="invite">Invite</button></div></div><div id="tmsg"></div>';
  return h + "</div>";
}

// Shown to staff and managers on the More page instead of the owner's cards.
function roleCard() {
  if (ROLE === "owner") return "";
  return (
    '<div class="card" style="margin-top:12px"><b>You are ' +
    (ROLE === "manager" ? "a Manager" : "Staff") +
    " at " +
    esc(biz.name) +
    '</b><p class="mut" style="margin:2px 0 0">' +
    (ROLE === "manager"
      ? "You can receive, count, log sales and waste, and manage suppliers, reorders and products."
      : "You can receive deliveries, count stock, and log sales, usage and waste.") +
    " Ask the owner if you need more access.</p></div>"
  );
}

async function inviteMember() {
  var em = (($("tmail") || {}).value || "").trim().toLowerCase(),
    role = ($("trole") || {}).value === "manager" ? "manager" : "staff";
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(em)) return toast("Enter a valid email address.");
  if (user && em === String(user.email || "").toLowerCase())
    return toast("That's your own email. You already own this location.");
  if (
    TEAM.some(function (m) {
      return m.email.toLowerCase() === em;
    })
  )
    return toast(em + " is already on the team.");
  var r = await sb
    .from("memberships")
    .insert({ business_id: biz.id, email: em, role: role })
    .select()
    .single();
  if (r.error) return toast("Could not invite: " + r.error.message);
  TEAM.push(r.data);
  render();
  var box = $("tmsg");
  if (box)
    box.innerHTML =
      '<div class="card" style="margin-top:10px;border-left:4px solid var(--sage)"><b>' +
      esc(em) +
      " can join now.</b>" +
      '<p class="mut" style="margin:4px 0 8px">Send them this message (text or email):</p>' +
      '<textarea id="tinvite" rows="7" readonly>' +
      esc(inviteText(em)) +
      '</textarea><div class="row" style="margin-top:8px"><button data-t="copy">Copy message</button></div></div>';
}

$("view").addEventListener("click", async function (e) {
  var t = e.target.closest("[data-t]");
  if (!t || t.tagName === "SELECT") return;
  var a = t.dataset.t,
    id = t.dataset.id;
  if (a === "invite") {
    if (busy) return;
    busy = true;
    try {
      await inviteMember();
    } finally {
      busy = false;
    }
  } else if (a === "copy") {
    var txt = $("tinvite").value;
    try {
      await navigator.clipboard.writeText(txt);
      toast("Invite message copied");
    } catch (x) {
      $("tinvite").select();
      toast("Select the message and copy it");
    }
  } else if (a === "remove") {
    var m = TEAM.find(function (x) {
      return x.id === id;
    });
    if (
      !m ||
      !confirm("Remove " + m.email + " from " + biz.name + "? They will lose access right away.")
    )
      return;
    var r = await sb.from("memberships").delete().eq("id", id);
    if (r.error) return toast(r.error.message);
    TEAM = TEAM.filter(function (x) {
      return x.id !== id;
    });
    render();
    toast("Removed " + m.email);
  }
});
$("view").addEventListener("change", async function (e) {
  var t = e.target;
  if (t.dataset.t !== "role") return;
  var r = await sb.from("memberships").update({ role: t.value }).eq("id", t.dataset.id);
  if (r.error) return toast(r.error.message);
  var m = TEAM.find(function (x) {
    return x.id === t.dataset.id;
  });
  if (m) m.role = t.value;
  toast("Now " + ROLE_LABEL[t.value]);
});
