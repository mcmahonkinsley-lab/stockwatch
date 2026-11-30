// Stockwatch <-> Square. One function, four jobs:
//   POST {action:"start", business_id}       owner asks to connect -> returns the Square sign-in URL
//   GET  ?code=...&state=...                  Square sends the owner back here after they approve
//   POST {action:"sync", business_id}         owner taps "Sync now"
//   POST {action:"sync"} + x-digest-secret    the hourly cron job syncs every connected location
//   POST {action:"disconnect", business_id}   handled in SQL (sw_square_disconnect); kept here for revoking later
// Secrets: SQUARE_APP_ID, SQUARE_APP_SECRET, SQUARE_ENV ("sandbox" or "production"), DIGEST_SECRET
// Optional: APP_URL, SQUARE_VERSION. "Verify JWT" must be OFF (Square's redirect carries no Supabase token).
// In the Square Developer Dashboard, set the OAuth Redirect URL to: <SUPABASE_URL>/functions/v1/square

import { createClient } from "npm:@supabase/supabase-js@2";

const APP_URL = Deno.env.get("APP_URL") || "https://stockwatch-app.github.io/stockwatch/";
const ENV = (Deno.env.get("SQUARE_ENV") || "sandbox") === "production" ? "production" : "sandbox";
const VERSION = Deno.env.get("SQUARE_VERSION") || "2025-01-23";
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};
const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const back = (q: string) => new Response(null, { status: 302, headers: { Location: APP_URL + "?" + q } });

// --- square logic start ---
export function squareBase(env: string): string {
  return env === "production" ? "https://connect.squareup.com" : "https://connect.squareupsandbox.com";
}
export function authorizeUrl(appId: string, env: string, state: string): string {
  const scopes = ["ORDERS_READ", "ITEMS_READ", "MERCHANT_PROFILE_READ"].join("+");
  return `${squareBase(env)}/oauth2/authorize?client_id=${encodeURIComponent(appId)}&scope=${scopes}&session=false&state=${encodeURIComponent(state)}`;
}
// Same name rules as the app: case and extra spaces don't matter.
export function normName(s: string): string {
  return String(s || "").toLowerCase().replace(/\s+/g, " ").trim();
}
type Money = { amount?: number | string } | undefined;
const dollars = (m: Money) => (m && m.amount != null ? Number(m.amount) / 100 : 0);
export type Line = { ref: string; name: string; qty: number; priceEach: number; closedAt: string };
// Turn Square orders into sale lines. Price each = what the customer paid for the line, before tax.
export function linesFromOrders(orders: any[]): Line[] {
  const out: Line[] = [];
  for (const o of orders || []) {
    if (o.state && o.state !== "COMPLETED") continue;
    for (const li of o.line_items || []) {
      const qty = Number(li.quantity);
      if (!(qty > 0)) continue;
      const variation = li.variation_name && !/^regular$/i.test(li.variation_name) ? li.variation_name : "";
      const name = (li.name || "Custom amount") + (variation ? ` (${variation})` : "");
      const paid = dollars(li.total_money) - dollars(li.total_tax_money);
      out.push({
        ref: `square:${o.id}:${li.uid || li.catalog_object_id || out.length}`,
        name,
        qty,
        priceEach: Math.round((paid / qty) * 100) / 100,
        closedAt: o.closed_at || o.updated_at || o.created_at,
      });
    }
  }
  return out;
}
// Which Stockwatch item a Square name means: a saved match first, then an exact name match.
export function resolveName(
  name: string,
  map: { square_name: string; product_id: string | null; menu_item_id: string | null; ignore: boolean }[],
  products: { id: string; name: string }[],
  menu: { id: string; name: string }[],
): { product_id: string | null; menu_item_id: string | null; ignore: boolean; auto: boolean } | null {
  const n = normName(name);
  const saved = map.find((m) => m.square_name === name) || map.find((m) => normName(m.square_name) === n);
  if (saved) return { product_id: saved.product_id, menu_item_id: saved.menu_item_id, ignore: saved.ignore, auto: false };
  // Exact name first, then the name without its size ("Latte (Large)" -> "Latte").
  const base = n.replace(/\s*\([^)]*\)\s*$/, "").trim();
  for (const key of base && base !== n ? [n, base] : [n]) {
    const dish = menu.find((d) => normName(d.name) === key);
    if (dish) return { product_id: null, menu_item_id: dish.id, ignore: false, auto: true };
    const p = products.find((x) => normName(x.name) === key);
    if (p) return { product_id: p.id, menu_item_id: null, ignore: false, auto: true };
  }
  return null;
}
// --- square logic end ---

const admin = () =>
  createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

async function squareFetch(path: string, token: string, init: RequestInit = {}) {
  const r = await fetch(squareBase(ENV) + path, {
    ...init,
    signal: AbortSignal.timeout(30000),
    headers: { "Content-Type": "application/json", "Square-Version": VERSION, Authorization: `Bearer ${token}`, ...(init.headers || {}) },
  });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Square ${r.status}: ${(body.errors?.[0]?.detail || body.message || "").slice(0, 160)}`);
  return body;
}
async function tokenRequest(payload: Record<string, string>) {
  const r = await fetch(squareBase(ENV) + "/oauth2/token", {
    method: "POST",
    signal: AbortSignal.timeout(30000),
    headers: { "Content-Type": "application/json", "Square-Version": VERSION },
    body: JSON.stringify({ client_id: Deno.env.get("SQUARE_APP_ID"), client_secret: Deno.env.get("SQUARE_APP_SECRET"), ...payload }),
  });
  const body = await r.json().catch(() => ({}));
  if (!r.ok || !body.access_token) throw new Error(`Square sign-in failed: ${(body.errors?.[0]?.detail || body.message || r.status).toString().slice(0, 160)}`);
  return body as { access_token: string; refresh_token?: string; expires_at?: string; merchant_id?: string };
}

async function ownerOf(db: ReturnType<typeof admin>, req: Request, businessId: string) {
  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  const { data } = token ? await db.auth.getUser(token) : { data: { user: null } };
  if (!data.user) return { error: json({ error: "Please sign in again." }, 401) };
  const b = await db.from("businesses").select("id,owner_id").eq("id", businessId).maybeSingle();
  if (!b.data || b.data.owner_id !== data.user.id) return { error: json({ error: "Only the owner can connect Square." }, 403) };
  return { user: data.user };
}

// Pull new completed orders for one location and record their sale lines.
async function syncOne(db: ReturnType<typeof admin>, c: any) {
  const res = { recorded: 0, duplicates: 0, waiting: 0, ignored: 0 };
  let token = c.access_token;
  if (c.refresh_token && (!c.expires_at || new Date(c.expires_at).getTime() < Date.now() + 2 * 864e5)) {
    const t = await tokenRequest({ grant_type: "refresh_token", refresh_token: c.refresh_token });
    token = t.access_token;
    await db.from("square_connections").update({ access_token: t.access_token, refresh_token: t.refresh_token || c.refresh_token, expires_at: t.expires_at || null }).eq("business_id", c.business_id);
  }
  let locations: string[] = c.location_ids || [];
  if (!locations.length) {
    const l = await squareFetch("/v2/locations", token);
    locations = (l.locations || []).map((x: any) => x.id);
    await db.from("square_connections").update({ location_ids: locations }).eq("business_id", c.business_id);
  }
  if (!locations.length) return res;
  // Look back a little past the last sync (recording is idempotent), or 7 days the first time.
  const startAt = new Date((c.last_sync_at ? new Date(c.last_sync_at).getTime() - 15 * 60000 : Date.now() - 7 * 864e5)).toISOString();
  const syncStarted = new Date().toISOString();
  const orders: any[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 25; page++) {
    const r = await squareFetch("/v2/orders/search", token, {
      method: "POST",
      body: JSON.stringify({
        location_ids: locations.slice(0, 10),
        limit: 200,
        cursor,
        query: {
          filter: { state_filter: { states: ["COMPLETED"] }, date_time_filter: { closed_at: { start_at: startAt } } },
          sort: { sort_field: "CLOSED_AT", sort_order: "ASC" },
        },
      }),
    });
    orders.push(...(r.orders || []));
    cursor = r.cursor;
    if (!cursor) break;
  }
  const lines = linesFromOrders(orders);
  if (lines.length) {
    const [m, p, d] = await Promise.all([
      db.from("square_item_map").select("square_name,product_id,menu_item_id,ignore").eq("business_id", c.business_id),
      db.from("products").select("id,name").eq("business_id", c.business_id),
      db.from("menu_items").select("id,name").eq("business_id", c.business_id),
    ]);
    const map = (m.data || []) as any[];
    for (const line of lines) {
      const hit = resolveName(line.name, map, p.data || [], d.data || []);
      if (hit && hit.auto) {
        // Remember exact-name matches so the owner can see and change them later.
        await db.from("square_item_map").upsert({ business_id: c.business_id, square_name: line.name, product_id: hit.product_id, menu_item_id: hit.menu_item_id, ignore: false });
        map.push({ square_name: line.name, ...hit });
      }
      if (hit && hit.ignore) {
        res.ignored++;
        continue;
      }
      if (!hit) {
        await db.from("square_pending").upsert(
          { external_ref: line.ref, business_id: c.business_id, square_name: line.name, qty: line.qty, price_each: line.priceEach, closed_at: line.closedAt },
          { onConflict: "external_ref", ignoreDuplicates: true },
        );
        res.waiting++;
        continue;
      }
      const r = await db.rpc("sw_record_external_sale", {
        p_business: c.business_id,
        p_ref: line.ref,
        p_product: hit.product_id,
        p_menu: hit.menu_item_id,
        p_qty: line.qty,
        p_price: line.priceEach,
        p_at: line.closedAt,
        p_source: "Square",
      });
      if (r.error) throw new Error(r.error.message);
      if (r.data === "recorded") res.recorded++;
      else if (r.data === "duplicate") res.duplicates++;
    }
  }
  await db.from("square_connections").update({ last_sync_at: syncStarted, last_error: null }).eq("business_id", c.business_id);
  return res;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const db = admin();
  try {
    // Square sends the owner back here after they approve (or cancel).
    if (req.method === "GET") {
      const u = new URL(req.url);
      const state = u.searchParams.get("state") || "";
      const code = u.searchParams.get("code");
      if (!code) return back("square=cancelled");
      const s = await db.from("square_oauth_states").select("*").eq("state", state).maybeSingle();
      if (!s.data || Date.now() - new Date(s.data.created_at).getTime() > 30 * 60000) return back("square=expired");
      await db.from("square_oauth_states").delete().eq("state", state);
      const t = await tokenRequest({ grant_type: "authorization_code", code });
      let merchantName = "";
      try {
        if (t.merchant_id) merchantName = (await squareFetch(`/v2/merchants/${t.merchant_id}`, t.access_token)).merchant?.business_name || "";
      } catch (_) {}
      const up = await db.from("square_connections").upsert({
        business_id: s.data.business_id,
        merchant_id: t.merchant_id || null,
        merchant_name: merchantName || null,
        environment: ENV,
        access_token: t.access_token,
        refresh_token: t.refresh_token || null,
        expires_at: t.expires_at || null,
        location_ids: null,
        last_sync_at: null,
        last_error: null,
        connected_by: s.data.user_id,
      });
      if (up.error) throw new Error(up.error.message);
      return back("square=connected");
    }

    const body = await req.json().catch(() => ({}));
    if (body.action === "start") {
      if (!Deno.env.get("SQUARE_APP_ID") || !Deno.env.get("SQUARE_APP_SECRET"))
        return json({ error: "Square isn't set up yet: add SQUARE_APP_ID and SQUARE_APP_SECRET in Supabase secrets." }, 500);
      const o = await ownerOf(db, req, String(body.business_id || ""));
      if (o.error) return o.error;
      const state = crypto.randomUUID().replace(/-/g, "") + crypto.randomUUID().replace(/-/g, "");
      const ins = await db.from("square_oauth_states").insert({ state, business_id: body.business_id, user_id: o.user!.id });
      if (ins.error) return json({ error: "Run the Square SQL first: " + ins.error.message }, 500);
      return json({ url: authorizeUrl(Deno.env.get("SQUARE_APP_ID")!, ENV, state) });
    }

    if (body.action === "sync") {
      const secret = Deno.env.get("DIGEST_SECRET");
      const isCron = !!secret && req.headers.get("x-digest-secret") === secret;
      let q = db.from("square_connections").select("*");
      if (!isCron) {
        const o = await ownerOf(db, req, String(body.business_id || ""));
        if (o.error) return o.error;
        q = q.eq("business_id", body.business_id);
      }
      const conns = await q;
      if (conns.error) return json({ error: "Run the Square SQL first: " + conns.error.message }, 500);
      if (!isCron && !conns.data?.length) return json({ error: "This location isn't connected to Square." }, 404);
      const total = { recorded: 0, duplicates: 0, waiting: 0, ignored: 0, errors: [] as string[] };
      for (const c of conns.data || []) {
        try {
          const r = await syncOne(db, c);
          total.recorded += r.recorded;
          total.duplicates += r.duplicates;
          total.waiting += r.waiting;
          total.ignored += r.ignored;
        } catch (e) {
          const msg = String((e as Error).message || e).slice(0, 200);
          total.errors.push(msg);
          await db.from("square_connections").update({ last_error: msg }).eq("business_id", c.business_id);
          if (!isCron) return json({ error: msg }, 502);
        }
      }
      return json(total);
    }
    return json({ error: "Unknown request" }, 400);
  } catch (e) {
    console.error(e);
    if (req.method === "GET") return back("square=error");
    return json({ error: "Server error: " + String((e as Error).message || e).slice(0, 200) }, 500);
  }
});
