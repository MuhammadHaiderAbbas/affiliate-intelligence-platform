// Admin tool: re-read subscriptions from Stripe (for example after a missed
// webhook). Owners and admins only.
import { requireRole } from "../_shared/auth.ts";
import { audit, db } from "../_shared/db.ts";
import { handler, HttpError, json, readJson } from "../_shared/http.ts";
import { stripe, upsertSubscription } from "../_shared/stripe.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

Deno.serve(handler(["POST"], async (req) => {
  const s = stripe();
  const sql = db();
  const { user } = await requireRole(req, sql, ["owner", "admin"]);
  const body = await readJson(req);
  const userId = typeof body.user_id === "string" && body.user_id ? body.user_id : null;
  if (userId && !UUID.test(userId)) throw new HttpError(400, "user_id must be a UUID.");

  const customers = await sql<{ stripe_customer_id: string }[]>`
    select stripe_customer_id from billing.customers
    where ${userId}::uuid is null or user_id = ${userId}::uuid
    order by created_at desc limit 50`;
  let synced = 0;
  for (const c of customers) {
    for await (const sub of s.subscriptions.list({ customer: c.stripe_customer_id, status: "all", limit: 20 })) {
      await upsertSubscription(sql, sub);
      synced++;
    }
  }
  await audit(sql, user.id, "billing.subscription_sync", "user", userId, { customers: customers.length, synced });
  return json(req, { customers: customers.length, subscriptions: synced });
}));
