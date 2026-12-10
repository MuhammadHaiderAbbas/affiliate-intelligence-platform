// Create a Stripe Checkout session for a subscription plan or a paid research
// report. Access is granted later by the webhook, never by the success page.
import { requireUser } from "../_shared/auth.ts";
import { resolvePlanPrice } from "../_shared/core/plans.ts";
import { db, rateLimit } from "../_shared/db.ts";
import { env, publicSiteUrl } from "../_shared/env.ts";
import { handler, HttpError, json, readJson } from "../_shared/http.ts";
import { findOrCreateCustomer, stripe } from "../_shared/stripe.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

Deno.serve(handler(["POST"], async (req) => {
  const s = stripe(); // 503 unless BILLING_ENABLED and a test key (or deliberate live key)
  const sql = db();
  const user = await requireUser(req);
  const body = await readJson(req);

  if (!(await rateLimit(sql, `checkout:${user.id}`, 10, 600))) throw new HttpError(429, "Too many checkout attempts. Try again in a few minutes.");

  const site = publicSiteUrl();
  const customer = await findOrCreateCustomer(sql, s, user);
  const bucket = Math.floor(Date.now() / 600_000); // same request within 10 minutes reuses the session

  if (body.kind === "subscription") {
    const plan = resolvePlanPrice(body.plan, env);
    if (!plan.ok) throw new HttpError(400, plan.error);
    const [active] = await sql`
      select 1 from billing.subscriptions
      where user_id = ${user.id} and status in ('active', 'trialing', 'past_due')`;
    if (active) throw new HttpError(409, "You already have a subscription. Change it from the billing page.");

    const session = await s.checkout.sessions.create({
      mode: "subscription",
      customer,
      client_reference_id: user.id,
      line_items: [{ price: plan.priceId, quantity: 1 }],
      metadata: { user_id: user.id, kind: "subscription", plan_key: plan.planKey },
      subscription_data: { metadata: { user_id: user.id, plan_key: plan.planKey } },
      allow_promotion_codes: true,
      success_url: `${site}/account/?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${site}/pricing/?checkout=cancelled`,
    }, { idempotencyKey: `checkout:${user.id}:${plan.planKey}:${bucket}` });
    return json(req, { url: session.url });
  }

  if (body.kind === "report") {
    const reportId = typeof body.research_report_id === "string" ? body.research_report_id : "";
    if (!UUID.test(reportId)) throw new HttpError(400, "research_report_id must be a UUID.");
    // The price always comes from the database, never from the browser.
    const [report] = await sql<{ id: string; title: string | null; price_gbp: string }[]>`
      select id, title, price_gbp::text from public.research_reports
      where id = ${reportId} and is_paid and status = 'complete' and price_gbp is not null`;
    if (!report) throw new HttpError(404, "Report not found or not for sale.");
    const [owned] = await sql`
      select 1 from billing.report_purchases where user_id = ${user.id} and research_report_id = ${reportId}`;
    if (owned) throw new HttpError(409, "You already own this report.");

    const amount = Math.round(Number(report.price_gbp) * 100);
    const metadata = { user_id: user.id, kind: "report", research_report_id: report.id };
    const session = await s.checkout.sessions.create({
      mode: "payment",
      customer,
      client_reference_id: user.id,
      line_items: [{
        quantity: 1,
        price_data: {
          currency: "gbp",
          unit_amount: amount,
          product_data: { name: (report.title ?? "Research report").slice(0, 250) },
        },
      }],
      metadata,
      payment_intent_data: { metadata },
      success_url: `${site}/account/?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${site}/pricing/?checkout=cancelled`,
    }, { idempotencyKey: `checkout:${user.id}:report:${report.id}:${amount}:${bucket}` });
    return json(req, { url: session.url });
  }

  throw new HttpError(400, 'kind must be "subscription" or "report".');
}));
