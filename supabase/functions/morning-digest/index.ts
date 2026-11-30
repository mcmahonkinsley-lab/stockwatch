// Stockwatch morning digest and phone alerts.
// Runs every hour (Supabase cron). For each business whose local time matches its chosen
// send hour, it emails the owner what is expiring, what to order today, and price increases,
// and sends a short phone alert to every team member who turned alerts on for that location.
// Signed-in users can call it with { test: true } (owner's test email) or
// { test: true, push: true, business_id } (a test alert to their own phones).
//
// Secrets (Edge Functions -> Secrets):
//   GMAIL_APP_PASSWORD  Gmail app password for the sending account (required)
//   DIGEST_SECRET       shared secret the cron job sends in the x-digest-secret header (required)
//   GMAIL_USER          sending Gmail address (optional, defaults below)
//   APP_URL             link to the app (optional, defaults below)
//   VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY  push keys for phone alerts (optional; alerts are skipped without them)
// "Verify JWT" must be OFF for this function: it checks the cron secret or the user's token itself.

import { createClient } from "npm:@supabase/supabase-js@2";
import nodemailer from "npm:nodemailer@6";
import webpush from "npm:web-push@3";

const APP_URL = Deno.env.get("APP_URL") || "https://stockwatch-app.github.io/stockwatch/";
const GMAIL_USER = Deno.env.get("GMAIL_USER") || "stockwatch.helper@gmail.com";
const DEFAULT_TZ = "America/Chicago";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), {
    status: s,
    headers: { ...cors, "Content-Type": "application/json" },
  });

// --- digest logic start ---
type Product = {
  id: string;
  name: string;
  unit: string;
  min_qty: number | null;
  supplier_id: string | null;
};
type Batch = { product_id: string; qty: number; cost: number | null; exp: string | null };
type Move = {
  product_id: string | null;
  type: string;
  qty: number;
  value: number | null;
  reason: string | null;
  created_at: string;
};
type Supplier = { id: string; name: string; lead_days: number | null };

const DAY = 864e5;

export function localParts(tz: string, now: Date): { date: string; hour: number; tz: string } {
  let zone = tz || DEFAULT_TZ;
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      hour12: false,
    }).formatToParts(now);
  } catch (_) {
    zone = DEFAULT_TZ;
    return localParts(zone, now);
  }
  const get = (t: string) => parts.find((p) => p.type === t)?.value || "";
  return {
    date: `${get("year")}-${get("month")}-${get("day")}`,
    hour: Number(get("hour")) % 24,
    tz: zone,
  };
}

function daysBetween(from: string, to: string): number {
  const [y1, m1, d1] = from.split("-").map(Number);
  const [y2, m2, d2] = to.slice(0, 10).split("-").map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / DAY);
}

export type Digest = {
  expiring: { name: string; unit: string; qty: number; value: number; days: number }[];
  reorder: {
    name: string;
    unit: string;
    order: number;
    onHand: number;
    daysLeft: number | null;
    supplier: string;
  }[];
  prices: {
    name: string;
    unit: string;
    prev: number;
    last: number;
    pct: number;
    supplier: string;
  }[];
  urgentCount: number;
};

export function buildDigest(d: {
  products: Product[];
  batches: Batch[];
  moves: Move[];
  suppliers: Supplier[];
  today: string; // YYYY-MM-DD in the business's time zone
  now: number; // ms
}): Digest {
  const { products, batches, moves, suppliers, today, now } = d;
  const byId = new Map(products.map((p) => [p.id, p]));

  // Expired, expiring today, or expiring tomorrow
  const expiring: Digest["expiring"] = [];
  for (const b of batches) {
    if (!b.exp || !(+b.qty > 0)) continue;
    const p = byId.get(b.product_id);
    if (!p) continue;
    const days = daysBetween(today, b.exp);
    if (days <= 1)
      expiring.push({
        name: p.name,
        unit: p.unit,
        qty: +b.qty,
        value: +b.qty * (+(b.cost ?? 0) || 0),
        days,
      });
  }
  expiring.sort((a, b) => a.days - b.days || b.value - a.value);

  // Order today (same rules as the app's Reorder list: run out before a delivery could arrive)
  const reorder: Digest["reorder"] = [];
  for (const p of products) {
    const s = suppliers.find((x) => x.id === p.supplier_id);
    const lead = s ? +(s.lead_days ?? 0) || 2 : 2;
    const mv = moves.filter((m) => m.product_id === p.id);
    const first = mv.length ? Math.min(...mv.map((m) => new Date(m.created_at).getTime())) : now;
    const span = Math.max(7, Math.min(28, (now - first) / DAY));
    const used = mv
      .filter(
        (m) =>
          (m.type === "used" || m.type === "wasted" || m.type === "sold") &&
          new Date(m.created_at).getTime() > now - 28 * DAY,
      )
      .reduce((a, m) => a + +m.qty, 0);
    const perDay = used / (span / 7) / 7;
    const onHand = batches.filter((b) => b.product_id === p.id).reduce((a, b) => a + +b.qty, 0);
    const min = +(p.min_qty ?? 0) || 0;
    const point = Math.max(perDay * (lead + 2), min);
    if (!(point > 0) || onHand > point) continue;
    let order = Math.max(1, Math.ceil(perDay * (lead + 7) + min - onHand));
    if (perDay === 0) order = Math.max(1, Math.ceil(min * 2 - onHand));
    const left = perDay > 0 ? onHand / perDay : null;
    const by = left === null ? 0 : Math.floor(left - lead);
    if (by <= 0)
      reorder.push({
        name: p.name,
        unit: p.unit,
        order,
        onHand: Math.round(onHand * 100) / 100,
        daysLeft: left === null ? null : Math.round(left),
        supplier: s?.name || "",
      });
  }

  // Price increases on deliveries received in the last 24 hours (10% or more over the one before)
  const prices: Digest["prices"] = [];
  for (const p of products) {
    const rc = moves
      .filter(
        (m) => m.product_id === p.id && m.type === "received" && +m.qty > 0 && +(m.value ?? 0) > 0,
      )
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
    if (rc.length < 2 || now - new Date(rc[0].created_at).getTime() > DAY) continue;
    const u0 = +(rc[0].value ?? 0) / +rc[0].qty;
    const u1 = +(rc[1].value ?? 0) / +rc[1].qty;
    const ch = (u0 - u1) / u1;
    if (ch >= 0.1)
      prices.push({
        name: p.name,
        unit: p.unit,
        prev: u1,
        last: u0,
        pct: Math.round(ch * 100),
        supplier: rc[0].reason || "",
      });
  }

  return { expiring, reorder, prices, urgentCount: expiring.length + reorder.length };
}

const esc = (s: unknown) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
  );
const money = (n: number) => "$" + (Math.round(n * 100) / 100).toFixed(2);
const qtyStr = (n: number) => String(Math.round(n * 100) / 100);
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function expiryLabel(days: number): string {
  if (days < 0) return `Expired ${plural(-days, "day", "days")} ago`;
  if (days === 0) return "Expires today";
  return "Expires tomorrow";
}

export function renderEmail(bizName: string, dg: Digest, today: string, test: boolean) {
  const bits: string[] = [];
  const expired = dg.expiring.filter((x) => x.days < 0).length;
  const soon = dg.expiring.length - expired;
  if (expired) bits.push(`${expired} expired`);
  if (soon) bits.push(`${soon} expiring soon`);
  if (dg.reorder.length) bits.push(`${dg.reorder.length} to order today`);
  if (!dg.urgentCount && dg.prices.length)
    bits.push(plural(dg.prices.length, "price increase", "price increases"));
  const subject =
    (test ? "[Test] " : "") + "Stockwatch: " + (bits.length ? bits.join(", ") : "all clear today");

  const dateLabel = new Date(today + "T12:00:00Z").toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });
  const section = (color: string, title: string, rows: string[]) =>
    rows.length
      ? `<h3 style="color:${color};font-size:16px;margin:22px 0 8px">${title}</h3>` +
        `<table style="width:100%;border-collapse:collapse;font-size:14px">${rows.join("")}</table>`
      : "";
  const row = (left: string, right: string) =>
    `<tr><td style="padding:8px 0;border-bottom:1px solid #e6e9e3">${left}</td>` +
    `<td style="padding:8px 0;border-bottom:1px solid #e6e9e3;text-align:right;color:#68736b;white-space:nowrap">${right}</td></tr>`;

  const expRows = dg.expiring.map((x) =>
    row(
      `<b>${esc(x.name)}</b><br><span style="color:#68736b">${qtyStr(x.qty)} ${esc(x.unit)}${x.value ? " · " + money(x.value) : ""}</span>`,
      expiryLabel(x.days),
    ),
  );
  const ordRows = dg.reorder.map((x) =>
    row(
      `<b>${esc(x.name)}</b><br><span style="color:#68736b">${qtyStr(x.onHand)} ${esc(x.unit)} left${x.daysLeft !== null ? `, about ${plural(x.daysLeft, "day", "days")}` : ""}${x.supplier ? " · " + esc(x.supplier) : ""}</span>`,
      `Order ${x.order} ${esc(x.unit)}`,
    ),
  );
  const priceRows = dg.prices.map((x) =>
    row(
      `<b>${esc(x.name)}</b><br><span style="color:#68736b">${money(x.prev)} → ${money(x.last)} per ${esc(x.unit)}${x.supplier ? " · " + esc(x.supplier) : ""}</span>`,
      `Up ${x.pct}%`,
    ),
  );

  const atRisk = dg.expiring.reduce((a, x) => a + x.value, 0);
  const intro = dg.urgentCount
    ? `<p style="margin:0 0 4px">Here is what needs attention today${atRisk ? `. <b>${money(atRisk)}</b> of stock is expired or about to expire` : ""}.</p>`
    : `<p style="margin:0 0 4px"><b>All clear.</b> Nothing is expiring in the next day and nothing needs ordering today.</p>`;

  const html =
    `<div style="font-family:Segoe UI,Arial,sans-serif;max-width:560px;margin:0 auto;color:#28332c">` +
    `<div style="color:#68736b;font-size:12px;text-transform:uppercase;letter-spacing:.06em">${esc(dateLabel)}</div>` +
    `<h2 style="color:#46634e;margin:4px 0 12px">Good morning, ${esc(bizName)}</h2>` +
    intro +
    section("#a64e48", "Use or throw away", expRows) +
    section("#a64e48", "Order today", ordRows) +
    section("#94723c", "Supplier price increases", priceRows) +
    `<p style="margin:26px 0"><a href="${APP_URL}" style="background:#66816d;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:600">Open Stockwatch</a></p>` +
    `<p style="color:#68736b;font-size:12px">You get this because the morning email is on for ${esc(bizName)}. Turn it off or change the time in Stockwatch under More.</p>` +
    `</div>`;

  const lines = [`Good morning, ${bizName} (${dateLabel})`, ""];
  if (!dg.urgentCount)
    lines.push("All clear. Nothing is expiring in the next day and nothing needs ordering today.");
  if (dg.expiring.length) {
    lines.push("USE OR THROW AWAY");
    for (const x of dg.expiring)
      lines.push(`- ${x.name}: ${qtyStr(x.qty)} ${x.unit}, ${expiryLabel(x.days).toLowerCase()}`);
    lines.push("");
  }
  if (dg.reorder.length) {
    lines.push("ORDER TODAY");
    for (const x of dg.reorder)
      lines.push(`- ${x.name}: order ${x.order} ${x.unit} (${qtyStr(x.onHand)} left)`);
    lines.push("");
  }
  if (dg.prices.length) {
    lines.push("SUPPLIER PRICE INCREASES");
    for (const x of dg.prices)
      lines.push(`- ${x.name}: ${money(x.prev)} -> ${money(x.last)} per ${x.unit} (up ${x.pct}%)`);
    lines.push("");
  }
  lines.push(`Open Stockwatch: ${APP_URL}`);
  return { subject, html, text: lines.join("\n") };
}
// Phone alert text for one subscription, or null when nothing it asked about needs attention.
export function pushText(
  bizName: string,
  dg: Digest,
  prefs: { expiry?: boolean; reorder?: boolean; price?: boolean } | null,
): { title: string; body: string } | null {
  const p = prefs || { expiry: true, reorder: true, price: false };
  const list = (names: string[]) => names.slice(0, 3).join(", ") + (names.length > 3 ? ` +${names.length - 3} more` : "");
  const parts: string[] = [];
  if (p.expiry && dg.expiring.length) {
    const expired = dg.expiring.filter((x) => x.days < 0).length;
    parts.push(
      (expired ? `${expired} expired` + (dg.expiring.length > expired ? `, ${dg.expiring.length - expired} expiring` : "") : `${dg.expiring.length} expiring`) +
        ": " +
        list(dg.expiring.map((x) => x.name)),
    );
  }
  if (p.reorder && dg.reorder.length) parts.push("Order today: " + list(dg.reorder.map((x) => x.name)));
  if (p.price && dg.prices.length)
    parts.push("Price up: " + list(dg.prices.map((x) => `${x.name} +${x.pct}%`)));
  if (!parts.length) return null;
  const body = parts.join(". ") + ".";
  return { title: `Stockwatch · ${bizName}`, body: body.length > 180 ? body.slice(0, 177) + "…" : body };
}
// First day of the month before a local date: "2026-12-01" -> "2026-11-01".
export function prevMonthStart(localDate: string): string {
  const [y, m] = localDate.split("-").map(Number);
  const py = m === 1 ? y - 1 : y;
  const pm = m === 1 ? 12 : m - 1;
  return `${py}-${String(pm).padStart(2, "0")}-01`;
}

type MonthReport = {
  month_label: string;
  opening_value: number;
  purchases: number;
  closing_value: number;
  food_used: number;
  revenue: number;
  food_cost_pct: number | null;
  waste: number;
  waste_prev: number;
  count_shortfall: number;
  price_increases: { name: string; from: number; to: number; pct: number }[];
  top_waste: { name: string; value: number }[];
};
// The monthly owner email: the month-end numbers, plus what Stockwatch helped with.
export function renderMonthly(bizName: string, r: MonthReport, test: boolean) {
  const n = (x: unknown) => Number(x) || 0;
  const pct = r.food_cost_pct != null ? `${r.food_cost_pct}%` : null;
  const subject =
    (test ? "[Test] " : "") +
    `Stockwatch: your ${r.month_label} at ${bizName}` +
    (pct ? ` · food cost ${pct}` : "");
  const wasteDiff = n(r.waste) - n(r.waste_prev);
  const wins: string[] = [];
  if (n(r.waste_prev) > 0 && wasteDiff < 0) wins.push(`Waste down ${money(-wasteDiff)} from the month before.`);
  for (const x of r.price_increases || [])
    wins.push(`Caught a ${x.pct}% price increase on ${x.name} (${money(n(x.from))} → ${money(n(x.to))}).`);
  const watch: string[] = [];
  if (n(r.waste_prev) > 0 && wasteDiff > 0) watch.push(`Waste up ${money(wasteDiff)} from the month before.`);
  if (n(r.count_shortfall) > 0) watch.push(`${money(n(r.count_shortfall))} of stock went missing in counts.`);
  const top = (r.top_waste || []).slice(0, 3);
  if (top.length) watch.push("Most thrown away: " + top.map((x) => `${x.name} (${money(n(x.value))})`).join(", ") + ".");

  const row = (label: string, value: string, bold = false) =>
    `<tr><td style="padding:6px 0;border-bottom:1px solid #e6e9e3">${label}</td><td style="padding:6px 0;border-bottom:1px solid #e6e9e3;text-align:right${bold ? ";font-weight:700" : ""}">${value}</td></tr>`;
  const list = (title: string, color: string, items: string[]) =>
    items.length
      ? `<h3 style="color:${color};font-size:16px;margin:20px 0 6px">${title}</h3>` +
        items.map((x) => `<p style="margin:4px 0">${esc(x)}</p>`).join("")
      : "";
  const html =
    `<div style="font-family:Segoe UI,Arial,sans-serif;max-width:560px;margin:0 auto;color:#28332c">` +
    `<div style="color:#68736b;font-size:12px;text-transform:uppercase;letter-spacing:.06em">Month-end summary</div>` +
    `<h2 style="color:#46634e;margin:4px 0 12px">${esc(bizName)} · ${esc(r.month_label)}</h2>` +
    `<table style="width:100%;border-collapse:collapse;font-size:14px">` +
    row("Opening stock", money(n(r.opening_value))) +
    row("+ Purchases", money(n(r.purchases))) +
    row("− Closing stock", money(n(r.closing_value))) +
    row("= Food used", money(n(r.food_used)), true) +
    row("Sales", money(n(r.revenue))) +
    (pct ? row("Food cost", pct, true) : "") +
    row("Waste", money(n(r.waste))) +
    `</table>` +
    list("What Stockwatch helped with", "#46634e", wins) +
    list("Worth a look", "#94723c", watch) +
    `<p style="margin:24px 0"><a href="${APP_URL}" style="background:#66816d;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:600">See the full report</a></p>` +
    `<p style="color:#68736b;font-size:12px">In Stockwatch, open Decisions, then Month end, to download this month for your accountant. Turn this email off under More, Morning email.</p></div>`;
  const text = [
    `${bizName} · ${r.month_label}`,
    "",
    `Opening stock ${money(n(r.opening_value))} + purchases ${money(n(r.purchases))} - closing stock ${money(n(r.closing_value))} = food used ${money(n(r.food_used))}`,
    `Sales ${money(n(r.revenue))}${pct ? ` · food cost ${pct}` : ""} · waste ${money(n(r.waste))}`,
    ...(wins.length ? ["", "WHAT STOCKWATCH HELPED WITH", ...wins.map((x) => "- " + x)] : []),
    ...(watch.length ? ["", "WORTH A LOOK", ...watch.map((x) => "- " + x)] : []),
    "",
    `Full report: ${APP_URL}`,
  ].join("\n");
  return { subject, html, text };
}
// --- digest logic end ---

type Settings = {
  business_id: string;
  email_enabled: boolean;
  only_urgent: boolean;
  send_hour: number;
  timezone: string;
  last_sent_on: string | null;
  last_test_at: string | null;
  monthly_enabled?: boolean;
  last_monthly_on?: string | null;
};
type Sub = {
  id: string;
  user_id: string;
  business_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  prefs: { expiry?: boolean; reorder?: boolean; price?: boolean } | null;
  last_sent_on: string | null;
};

const VAPID_PUBLIC = Deno.env.get("VAPID_PUBLIC_KEY") || "";
const VAPID_PRIVATE = Deno.env.get("VAPID_PRIVATE_KEY") || "";
const pushReady = !!(VAPID_PUBLIC && VAPID_PRIVATE);
if (pushReady) webpush.setVapidDetails("mailto:" + GMAIL_USER, VAPID_PUBLIC, VAPID_PRIVATE);

// Send one phone alert. Returns "gone" when the phone has unsubscribed, so the row can be removed.
async function sendPush(sub: Sub, payload: { title: string; body: string; url?: string; tag?: string }) {
  try {
    await webpush.sendNotification(
      { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
      JSON.stringify({ url: APP_URL, ...payload }),
      { TTL: 6 * 3600 },
    );
    return "sent";
  } catch (e) {
    const code = (e as { statusCode?: number }).statusCode;
    if (code === 404 || code === 410) return "gone";
    throw e;
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
      auth: { persistSession: false },
    });
    const pass = Deno.env.get("GMAIL_APP_PASSWORD");
    const mailer = pass
      ? nodemailer.createTransport({
          host: "smtp.gmail.com",
          port: 465,
          secure: true,
          auth: { user: GMAIL_USER, pass: pass.replace(/\s+/g, "") },
        })
      : null;

    const secret = Deno.env.get("DIGEST_SECRET");
    const isCron = !!secret && req.headers.get("x-digest-secret") === secret;
    const body = await req.json().catch(() => ({}));
    const now = new Date();

    let businesses: { id: string; name: string; owner_id: string }[] = [];
    let test = false;
    if (isCron) {
      const r = await admin.from("businesses").select("id,name,owner_id");
      if (r.error) throw r.error;
      businesses = r.data || [];
    } else {
      const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
      const { data } = token ? await admin.auth.getUser(token) : { data: { user: null } };
      if (!data.user) return json({ error: "Please sign in again." }, 401);

      // Test phone alert: any team member, for a location they can open, to their own phones.
      if (body.push) {
        if (!pushReady) return json({ error: "Phone alerts aren't set up yet: add the VAPID keys in Supabase secrets." }, 500);
        const b = await admin.from("businesses").select("id,name,owner_id").eq("id", String(body.business_id || "")).maybeSingle();
        if (b.error || !b.data) return json({ error: "Location not found." }, 404);
        if (b.data.owner_id !== data.user.id) {
          const m = await admin.from("memberships").select("id").eq("business_id", b.data.id).eq("user_id", data.user.id).maybeSingle();
          if (!m.data) return json({ error: "You don't have access to this location." }, 403);
        }
        const subs = await admin.from("push_subscriptions").select("*").eq("business_id", b.data.id).eq("user_id", data.user.id);
        if (subs.error) return json({ error: "Run the phone alerts SQL first: " + subs.error.message }, 500);
        if (!subs.data?.length) return json({ error: "Turn on alerts on this phone first." }, 404);
        let sent = 0;
        for (const s of subs.data as Sub[]) {
          const r = await sendPush(s, { title: "Stockwatch · " + b.data.name, body: "Phone alerts are working. You'll get one each morning when something needs attention.", tag: "test" });
          if (r === "gone") await admin.from("push_subscriptions").delete().eq("id", s.id);
          else sent++;
        }
        return sent ? json({ sent }) : json({ error: "This phone's alert permission expired. Turn alerts off and on again." }, 410);
      }

      // Test email: the owner's own (first) location.
      const r = await admin.from("businesses").select("id,name,owner_id").eq("owner_id", data.user.id).limit(1);
      if (r.error) throw r.error;
      if (!r.data?.length) return json({ error: "No business found for this account." }, 404);
      businesses = r.data;
      test = true;

      // Test monthly summary: last month's numbers for that location, sent to the owner now.
      if (body.monthly) {
        if (!mailer) return json({ error: "The GMAIL_APP_PASSWORD secret is missing in Supabase." }, 500);
        const b = businesses[0];
        const st = await admin.from("alert_settings").select("timezone").eq("business_id", b.id).maybeSingle();
        const local = localParts(st.data?.timezone || DEFAULT_TZ, now);
        const rep = await admin.rpc("sw_month_report_data", { b: b.id, month_start: prevMonthStart(local.date) });
        if (rep.error) return json({ error: "Run the month-end SQL first: " + rep.error.message }, 500);
        const mail = renderMonthly(b.name, rep.data as MonthReport, true);
        await mailer.sendMail({ from: `"Stockwatch" <${GMAIL_USER}>`, to: data.user.email!, subject: mail.subject, html: mail.html, text: mail.text });
        return json({ sent: 1, subject: mail.subject });
      }
    }
    if (test && !mailer) return json({ error: "The GMAIL_APP_PASSWORD secret is missing in Supabase." }, 500);

    const ids = businesses.map((b) => b.id);
    const sr = await admin.from("alert_settings").select("*").in("business_id", ids);
    if (sr.error) throw new Error("Could not read alert_settings (did you run the setup SQL?): " + sr.error.message);
    const settings = new Map((sr.data as Settings[]).map((s) => [s.business_id, s]));
    // Phone subscriptions. Before the phone alerts SQL is run this table doesn't exist: just send emails.
    const ps = isCron && pushReady ? await admin.from("push_subscriptions").select("*").in("business_id", ids) : { data: [], error: null };
    const subsByBiz = new Map<string, Sub[]>();
    for (const s of (ps.error ? [] : ps.data || []) as Sub[]) subsByBiz.set(s.business_id, [...(subsByBiz.get(s.business_id) || []), s]);

    const result = { sent: 0, pushed: 0, skipped: 0, errors: [] as string[] };
    for (const b of businesses) {
      const s: Settings = settings.get(b.id) || {
        business_id: b.id,
        email_enabled: true,
        only_urgent: false,
        send_hour: 7,
        timezone: DEFAULT_TZ,
        last_sent_on: null,
        last_test_at: null,
      };
      const local = localParts(s.timezone, now);
      let emailDue = true;
      let subsDue: Sub[] = [];
      let monthlyDue = false;
      if (test) {
        if (s.last_test_at && now.getTime() - new Date(s.last_test_at).getTime() < 60_000)
          return json({ error: "You just sent a test. Please wait a minute and try again." }, 429);
      } else {
        if (local.hour !== s.send_hour) {
          result.skipped++;
          continue;
        }
        emailDue = !!mailer && s.email_enabled && s.last_sent_on !== local.date;
        subsDue = (subsByBiz.get(b.id) || []).filter((x) => x.last_sent_on !== local.date);
        // On the 1st, the owner also gets last month's summary (unless they turned it off).
        monthlyDue = !!mailer && local.date.endsWith("-01") && s.monthly_enabled !== false && s.last_monthly_on !== local.date;
        if (!emailDue && !subsDue.length && !monthlyDue) {
          result.skipped++;
          continue;
        }
      }

      try {
        const since = new Date(now.getTime() - 35 * DAY).toISOString();
        const [p, bt, mv, su] = await Promise.all([
          admin.from("products").select("id,name,unit,min_qty,supplier_id").eq("business_id", b.id),
          admin.from("batches").select("product_id,qty,cost,exp").eq("business_id", b.id),
          admin
            .from("movements")
            .select("product_id,type,qty,value,reason,created_at")
            .eq("business_id", b.id)
            .gte("created_at", since)
            .limit(10000),
          admin.from("suppliers").select("id,name,lead_days").eq("business_id", b.id),
        ]);
        for (const r of [p, bt, mv, su]) if (r.error) throw r.error;
        const dg = buildDigest({
          products: p.data as Product[],
          batches: bt.data as Batch[],
          moves: mv.data as Move[],
          suppliers: su.data as Supplier[],
          today: local.date,
          now: now.getTime(),
        });

        // Phone alerts: each phone gets only what it asked for, and nothing on a quiet day.
        for (const sub of subsDue) {
          try {
            const msg = pushText(b.name, dg, sub.prefs);
            if (msg) {
              const r = await sendPush(sub, { ...msg, tag: "morning-" + local.date });
              if (r === "gone") {
                await admin.from("push_subscriptions").delete().eq("id", sub.id);
                continue;
              }
              result.pushed++;
            }
            await admin.from("push_subscriptions").update({ last_sent_on: local.date }).eq("id", sub.id);
          } catch (e) {
            result.errors.push("push: " + String((e as Error).message || e).slice(0, 120));
          }
        }

        if (monthlyDue) {
          try {
            const rep = await admin.rpc("sw_month_report_data", { b: b.id, month_start: prevMonthStart(local.date) });
            if (rep.error) throw new Error(rep.error.message);
            const owner = await admin.auth.admin.getUserById(b.owner_id);
            const to = owner.data?.user?.email;
            if (to) {
              const mail = renderMonthly(b.name, rep.data as MonthReport, false);
              await mailer!.sendMail({ from: `"Stockwatch" <${GMAIL_USER}>`, to, subject: mail.subject, html: mail.html, text: mail.text });
              result.sent++;
            }
            await admin.from("alert_settings").upsert({ business_id: b.id, last_monthly_on: local.date });
          } catch (e) {
            result.errors.push("monthly: " + String((e as Error).message || e).slice(0, 160));
          }
        }

        if (!emailDue) continue;
        const mark = test ? { last_test_at: now.toISOString() } : { last_sent_on: local.date };
        if (!test && s.only_urgent && dg.urgentCount === 0) {
          await admin.from("alert_settings").upsert({ business_id: b.id, ...mark });
          result.skipped++;
          continue;
        }
        const owner = await admin.auth.admin.getUserById(b.owner_id);
        const to = owner.data?.user?.email;
        if (!to) throw new Error("owner has no email");
        const mail = renderEmail(b.name, dg, local.date, test);
        await mailer!.sendMail({ from: `"Stockwatch" <${GMAIL_USER}>`, to, subject: mail.subject, html: mail.html, text: mail.text });
        await admin.from("alert_settings").upsert({ business_id: b.id, ...mark });
        result.sent++;
        console.log(`Sent digest to business ${b.id}: ${mail.subject}`);
      } catch (e) {
        const msg = String((e as Error).message || e).slice(0, 200);
        console.error(`Digest failed for business ${b.id}: ${msg}`);
        result.errors.push(msg);
        if (test) return json({ error: "Could not send: " + msg }, 502);
      }
    }
    return json(result);
  } catch (e) {
    console.error(e);
    return json({ error: "Server error: " + String((e as Error).message || e).slice(0, 200) }, 500);
  }
});
