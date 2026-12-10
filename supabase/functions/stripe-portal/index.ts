// Open the Stripe Billing Portal so customers can manage their subscription,
// payment methods and invoices.
import { requireUser } from "../_shared/auth.ts";
import { db } from "../_shared/db.ts";
import { publicSiteUrl } from "../_shared/env.ts";
import { handler, HttpError, json } from "../_shared/http.ts";
import { stripe } from "../_shared/stripe.ts";

Deno.serve(handler(["POST"], async (req) => {
  const s = stripe();
  const sql = db();
  const user = await requireUser(req);
  const [customer] = await sql<{ stripe_customer_id: string }[]>`
    select stripe_customer_id from billing.customers where user_id = ${user.id}`;
  if (!customer) throw new HttpError(404, "No billing account yet. Choose a plan first.");
  const session = await s.billingPortal.sessions.create({
    customer: customer.stripe_customer_id,
    return_url: `${publicSiteUrl()}/billing/`,
  });
  return json(req, { url: session.url });
}));
