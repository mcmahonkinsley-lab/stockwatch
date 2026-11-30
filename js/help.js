/* Stockwatch: getting started, help, and feedback.
   - gettingStarted(): the checklist on Today, in the order a new business needs it, ticked off automatically.
   - V_help(): short "how do I…" answers for every feature.
   - Send feedback: saved to the feedback table (feedback.sql) so you can read it in Supabase. */

// Small per-location memory on this device, for steps the data can't show (a count with no changes, alerts on).
function bizFlag(name, set) {
  var k = "sw_" + name + "_" + (biz && biz.id);
  try {
    if (set) localStorage.setItem(k, "1");
    return localStorage.getItem(k) === "1";
  } catch (e) {
    return false;
  }
}

function gettingStarted() {
  if (ROLE !== "owner" || !biz || (typeof DEMO !== "undefined" && DEMO) || bizFlag("gs_hidden"))
    return { html: "", showing: false };
  var steps = [
    [
      P.length > 0,
      "Add your products",
      "Pick starter products, scan an invoice, or paste a list.",
      "receive",
    ],
    [
      bizFlag("counted") ||
        M.some(function (m) {
          return m.type === "adjusted" && /^Count/.test(m.reason || "");
        }),
      "Count what's on your shelves",
      "Walk each area once so Stockwatch starts from real numbers.",
      "count",
    ],
    [
      SU.length > 0,
      "Add your suppliers",
      "With delivery days, so reorders arrive in time.",
      "suppliers",
    ],
    [
      P.some(function (p) {
        return +p.sell_price > 0;
      }) || MENU.length > 0,
      "Set prices or build your menu",
      "Unlocks margins, food cost and profit per item.",
      "stock",
    ],
    [
      M.some(function (m) {
        return m.type === "sold";
      }),
      "Connect Square or log your sales",
      "Sales keep stock, food cost and reorders up to date.",
      "more",
    ],
    [
      bizFlag("push") || (PUSHST && PUSHST.biz === biz.id && PUSHST.status === "on"),
      "Get alerts on your phone",
      "One alert each morning when something expires or needs ordering.",
      "more",
    ],
  ];
  if (TEAM !== false)
    steps.push([
      TEAM.length > 0,
      "Invite your team",
      "Staff can receive, count and log waste without seeing your numbers.",
      "more",
    ]);
  if (POS !== false && can("suppliers"))
    steps.push([
      (POS || []).length > 0,
      "Send your first purchase order",
      "From the reorder list, then check the delivery against it.",
      "suppliers",
    ]);
  var done = steps.filter(function (s) {
      return s[0];
    }).length,
    todo = steps.filter(function (s) {
      return !s[0];
    });
  if (!todo.length) return { html: "", showing: false };
  var all = todayAll.gs,
    shown = all ? steps : todo.slice(0, 3);
  // Once stock is in, today's work comes first: the checklist shrinks to one line with the next step.
  if (P.length && !all)
    return {
      showing: true,
      html:
        '<div class="card row sp" style="margin-bottom:14px;border-left:4px solid var(--sage);padding:10px 14px"><span><b>Getting started ' +
        done +
        "/" +
        steps.length +
        '</b> <span class="mut">· Next:</span> <a href="#" data-a="go" data-id="' +
        todo[0][3] +
        '">' +
        todo[0][1] +
        '</a></span><span class="row"><button data-h="all" style="padding:4px 10px;font-size:13px">All steps</button><button data-h="hide" style="padding:4px 10px;font-size:13px">Hide</button></span></div>',
    };
  return {
    showing: true,
    html:
      '<div class="card" style="margin-bottom:14px;border-left:4px solid var(--sage)"><div class="row sp"><b>Getting started: ' +
      done +
      " of " +
      steps.length +
      ' done</b><button data-h="hide" style="padding:4px 10px;font-size:13px">Hide</button></div>' +
      '<div class="bar" style="width:' +
      Math.max(4, (done / steps.length) * 100) +
      '%;margin:8px 0 10px"></div>' +
      shown
        .map(function (s) {
          return s[0]
            ? '<div class="row" style="margin:6px 0"><span class="tag">✓</span><span class="mut">' +
                s[1] +
                "</span></div>"
            : '<button class="item prow" data-a="go" data-id="' +
                s[3] +
                '" style="margin-bottom:6px"><span class="prow-name"><b>' +
                s[1] +
                '</b><br><span class="mut">' +
                s[2] +
                "</span></span><span>→</span></button>";
        })
        .join("") +
      '<button data-h="all" style="margin-top:4px">' +
      (all ? "Show only what's next" : "See all steps") +
      '</button> <button data-a="go" data-id="help" style="margin-top:4px">Help</button></div>',
  };
}

/* ---------- Help ---------- */
var HELP = [
  [
    "Getting started",
    [
      [
        "What should I do first?",
        "Add your products (Receive, or the starter list when you sign up), then count what's on your shelves (Stock, Count stock). From then on, receive every delivery and record sales, and Today tells you what to use, sell, throw away and order.",
      ],
      [
        "Can I try it without my real data?",
        "Yes. Sign out and tap Try a sample café on the sign-in page. Nothing you do there is saved.",
      ],
      [
        "How do I put Stockwatch on my phone?",
        "Open the site on your phone. iPhone: Safari, Share, Add to Home Screen. Android: the browser menu, Install app. It then opens full screen like an app.",
      ],
    ],
  ],
  [
    "Receiving deliveries",
    [
      [
        "What's the fastest way to add a delivery?",
        "Receive, Scan invoice photo. Take a picture of the invoice (up to 3 pages), check the rows, and import. You can also paste a list, or add items one by one.",
      ],
      [
        "What does Estimated next to an expiry date mean?",
        "The invoice didn't print a date, so Stockwatch suggests one from how long that product usually lasts. Change or clear it before importing.",
      ],
      [
        "My supplier sells by the case but I use by the bottle.",
        "Open the product, tap Edit, and set Comes in (case) and how many bottles are in one. Receiving 2 cases then adds 48 bottles at the right cost per bottle.",
      ],
    ],
  ],
  [
    "Counting stock",
    [
      [
        "How do I count?",
        "Stock, Count stock, pick an area, enter what's actually there (blank means skip), Review, then Apply. You'll see what was short or over, in dollars, before anything changes.",
      ],
      [
        "How do I fix one product quickly?",
        "Tap the product on the Stock page, then Correct count.",
      ],
      [
        "What are storage areas?",
        "Walk-in cooler, Dry storage and so on. Set them under Count stock, Set up storage areas, so each count is one walk through one area.",
      ],
    ],
  ],
  [
    "Sales",
    [
      [
        "How do sales get in?",
        "Best: connect Square (More, Square) and sales come in every hour. Otherwise log them on the Sales page, paste a POS summary, or import a CSV.",
      ],
      [
        "Square sold something Stockwatch doesn't know.",
        "It waits on the Square card under More. Pick what it is once (suggestions are filled in), and future sales match automatically.",
      ],
      [
        "What's the difference between a product and a menu item?",
        "A product is something you stock (milk). A menu item is something you sell that uses products (a latte uses milk and beans). Selling a menu item takes its ingredients out of stock.",
      ],
    ],
  ],
  [
    "Ordering",
    [
      [
        "How does Stockwatch know what to order?",
        "From how fast you use each product, the supplier's delivery days, and your minimum stock. Suppliers, What to order shows it per supplier.",
      ],
      [
        "What are purchase orders for?",
        "Create one from What to order, send it, then Receive delivery against it. Short, damaged and late deliveries are flagged, and a credit request is written for you.",
      ],
    ],
  ],
  [
    "Numbers",
    [
      [
        "Where do I see food cost and profit?",
        "Decisions. Summary shows the month at a glance; Month end gives opening stock + purchases − closing stock = food used, with a CSV for your accountant.",
      ],
      [
        "Why might a past month's numbers change?",
        "Past stock values are rebuilt from your history. A count at month end makes them exact.",
      ],
    ],
  ],
  [
    "Team, locations and alerts",
    [
      [
        "How do I add staff?",
        "More, Team, invite their email as Staff or Manager. They sign up with that email and land in your location. Staff never see costs, prices or sales dollars.",
      ],
      [
        "I have more than one location.",
        "More, Locations, Add location. You can copy products, suppliers and menu. Switch at the top of any screen, or compare them all.",
      ],
      [
        "How do alerts work?",
        "Owners get a morning email (and a monthly summary on the 1st). Anyone can turn on phone alerts under More, Phone alerts.",
      ],
    ],
  ],
  [
    "Your data",
    [
      [
        "Who can see my data?",
        "Only you and the people you invite, and staff can't see money. See the privacy page for details.",
      ],
      [
        "Can I get my data out?",
        "Yes: More, Export stock to CSV; Decisions, Export CSV; and the month-end CSV.",
      ],
    ],
  ],
];
function V_help() {
  return (
    '<h2>Help</h2><p class="mut" style="margin:-6px 0 14px">Short answers for every part of Stockwatch. Can\'t find it? Send feedback at the bottom and you\'ll hear back.</p>' +
    HELP.map(function (sec) {
      return (
        "<h3>" +
        esc(sec[0]) +
        "</h3>" +
        sec[1]
          .map(function (qa) {
            return (
              '<details class="item"><summary><b>' +
              esc(qa[0]) +
              '</b><span class="mut">+</span></summary><p style="margin:8px 0 0">' +
              esc(qa[1]) +
              "</p></details>"
            );
          })
          .join("")
      );
    }).join("") +
    feedbackCard() +
    '<p class="mut" style="margin-top:14px"><a href="privacy.html" target="_blank" rel="noopener">Privacy: what Stockwatch stores and who can see it</a></p>'
  );
}

/* ---------- Feedback ---------- */
function feedbackCard() {
  return (
    '<div class="card" style="margin-top:16px"><b>Send feedback</b><p class="mut" style="margin:2px 0 8px">Something confusing, broken, or missing? Tell us in a sentence. It goes straight to the people who build Stockwatch.</p>' +
    '<textarea id="fbtext" rows="4" placeholder="What happened, or what you wish it did"></textarea>' +
    '<div class="row" style="margin-top:8px"><button class="pri" data-h="send">Send feedback</button></div><div id="fbmsg" class="mut" style="margin-top:6px"></div></div>'
  );
}
async function sendFeedback() {
  var t = (($("fbtext") || {}).value || "").trim(),
    o = $("fbmsg");
  if (t.length < 3) return toast("Write a few words first.");
  var row = {
      business_id: biz ? biz.id : null,
      message: t.slice(0, 4000),
      page: view,
      version: appVersion(),
      role: ROLE,
      device: navigator.userAgent.slice(0, 200),
    },
    r = await sb.from("feedback").insert(row);
  if (r.error) {
    // Keep what they wrote so nothing is lost; usually feedback.sql hasn't been run yet.
    if (o)
      o.textContent = /feedback/.test(r.error.message || "")
        ? "Feedback isn't switched on yet (feedback.sql hasn't been run). Your message is still in the box."
        : "Couldn't send: " + r.error.message;
    return;
  }
  $("fbtext").value = "";
  if (o) o.textContent = "Thanks! We read every message.";
  toast("Feedback sent. Thank you!");
}

$("view").addEventListener("click", async function (e) {
  var t = e.target.closest("[data-h]");
  if (!t) return;
  var a = t.dataset.h;
  if (a === "hide") {
    bizFlag("gs_hidden", true);
    render();
    toast("Checklist hidden. It's still in Help.");
  } else if (a === "all") {
    todayAll.gs = !todayAll.gs;
    render();
  } else if (a === "send") {
    if (busy) return;
    busy = true;
    try {
      await sendFeedback();
    } finally {
      busy = false;
    }
  }
});
