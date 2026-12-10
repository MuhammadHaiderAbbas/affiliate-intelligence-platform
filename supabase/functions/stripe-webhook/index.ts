// Stripe webhook: the only place that grants or removes paid access.
// Every event is verified, recorded once by its Stripe event id, and applied
// in a transaction. Failed events return 500 so Stripe retries them.
import { checkoutSummary, HANDLED_EVENT_TYPES, idOf, invoiceRow, paymentRow } from "../_shared/core/stripe-mapping.ts";
import { db, type Sql } from "../_shared/db.ts";
import { env, envFlag } from "../_shared/env.ts";
import { billingEnabled, cryptoProvider, knownUserId, stripe, type StripeClient, upsertSubscription, userIdForCustomer } from "../_shared/stripe.ts";

type StripeEvent = { id: string; type: string; livemode: boolean; data: { object: unknown } };

const text = (status: number, body: string) =>
  new Response(body, { status, headers: { "Content-Type": "text/plain", "Cache-Control": "no-store" } });

async function applyEvent(tx: Sql, s: StripeClient, event: StripeEvent): Promise<void> {
  const object = event.data.object;
  switch (event.type) {
    case "checkout.session.completed": {
      const session = checkoutSummary(object);
      const userId = await knownUserId(tx, session.userId);
      if (userId && session.customerId) {
        await tx`insert into billing.customers (user_id, stripe_customer_id) values (${userId}, ${session.customerId})
                 on conflict do nothing`;
      }
      if (session.mode === "subscription" && session.subscriptionId) {
        await upsertSubscription(tx, await s.subscriptions.retrieve(session.subscriptionId), userId);
      }
      if (session.kind === "report" && session.paymentStatus === "paid" && session.reportId && userId) {
        await tx`
          insert into billing.report_purchases (user_id, research_report_id, checkout_session_id, payment_intent_id,
                                                amount, currency)
          select ${userId}, r.id, ${session.id}, ${session.paymentIntentId}, ${session.amountTotal}, ${session.currency}
          from public.research_reports r where r.id = ${session.reportId}
          on conflict do nothing`;
      }
      return;
    }
    case "checkout.session.expired":
      return; // Nothing was bought; recorded in webhook_events only.
    case "customer.subscription.created":
    case "customer.subscription.updated": {
      // Re-read the subscription so out-of-order events cannot apply stale state.
      const id = idOf(object);
      if (!id) throw new Error("Subscription event without id.");
      await upsertSubscription(tx, await s.subscriptions.retrieve(id));
      return;
    }
    case "customer.subscription.deleted":
      await upsertSubscription(tx, object);
      return;
    case "invoice.paid":
    case "invoice.payment_failed": {
      const inv = invoiceRow(object);
      const userId = await userIdForCustomer(tx, inv.stripe_customer_id);
      await tx`
        insert into billing.invoices (id, user_id, stripe_customer_id, subscription_id, status, amount_due, amount_paid,
                                      currency, hosted_invoice_url, period_start, period_end)
        values (${inv.id}, ${userId}, ${inv.stripe_customer_id}, ${inv.subscription_id}, ${inv.status}, ${inv.amount_due},
                ${inv.amount_paid}, ${inv.currency}, ${inv.hosted_invoice_url}, ${inv.period_start}, ${inv.period_end})
        on conflict (id) do update set
          user_id = coalesce(excluded.user_id, billing.invoices.user_id), status = excluded.status,
          amount_due = excluded.amount_due, amount_paid = excluded.amount_paid,
          hosted_invoice_url = excluded.hosted_invoice_url`;
      if (inv.subscription_id) await upsertSubscription(tx, await s.subscriptions.retrieve(inv.subscription_id));
      return;
    }
    case "payment_intent.succeeded":
    case "payment_intent.payment_failed": {
      const pay = paymentRow(object);
      const userId = (await userIdForCustomer(tx, pay.stripe_customer_id)) ?? (await knownUserId(tx, pay.user_id_hint));
      await tx`
        insert into billing.payments (id, user_id, stripe_customer_id, amount, currency, status, kind)
        values (${pay.id}, ${userId}, ${pay.stripe_customer_id}, ${pay.amount}, ${pay.currency}, ${pay.status}, ${pay.kind})
        on conflict (id) do update set status = excluded.status, user_id = coalesce(excluded.user_id, billing.payments.user_id)`;
      return;
    }
    case "charge.refunded": {
      const charge = object as { payment_intent?: unknown; amount_refunded?: number; amount?: number };
      const paymentIntent = idOf(charge.payment_intent);
      if (!paymentIntent) return;
      const refunded = charge.amount_refunded ?? 0;
      await tx`update billing.payments set refunded_amount = ${refunded} where id = ${paymentIntent}`;
      // A fully refunded report purchase no longer grants access.
      if (refunded > 0 && refunded >= (charge.amount ?? Number.MAX_SAFE_INTEGER)) {
        await tx`delete from billing.report_purchases where payment_intent_id = ${paymentIntent}`;
      }
      return;
    }
  }
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return text(405, "Method not allowed");
  if (!billingEnabled()) return text(503, "Billing is not enabled");
  const secret = env("STRIPE_WEBHOOK_SECRET");
  const signature = req.headers.get("stripe-signature");
  if (!secret || !signature) return text(400, "Missing signature");

  const s = stripe();
  const payload = await req.text();
  let event: StripeEvent;
  try {
    event = (await s.webhooks.constructEventAsync(payload, signature, secret, undefined, cryptoProvider)) as unknown as StripeEvent;
  } catch {
    return text(400, "Invalid signature");
  }
  if (event.livemode && !envFlag("STRIPE_ALLOW_LIVE")) return text(400, "Live events are not accepted");

  const sql = db();
  await sql`insert into billing.webhook_events (stripe_event_id, type, livemode)
            values (${event.id}, ${event.type}, ${event.livemode}) on conflict (stripe_event_id) do nothing`;
  try {
    const outcome = await sql.begin(async (tx) => {
      // The row lock serialises concurrent deliveries of the same event.
      const [row] = await tx<{ status: string }[]>`
        select status from billing.webhook_events where stripe_event_id = ${event.id} for update`;
      if (row?.status === "processed" || row?.status === "ignored") return "duplicate";
      await tx`update billing.webhook_events set attempts = attempts + 1
               where stripe_event_id = ${event.id} and status = 'failed'`;
      if (!HANDLED_EVENT_TYPES.has(event.type)) {
        await tx`update billing.webhook_events set status = 'ignored', processed_at = now() where stripe_event_id = ${event.id}`;
        return "ignored";
      }
      await applyEvent(tx as unknown as Sql, s, event);
      await tx`update billing.webhook_events set status = 'processed', processed_at = now(), error = null
               where stripe_event_id = ${event.id}`;
      return "processed";
    });
    return text(200, outcome);
  } catch (error) {
    console.error(`stripe event ${event.id} (${event.type}) failed:`, error);
    await sql`update billing.webhook_events set status = 'failed', error = ${String(error).slice(0, 1000)}
              where stripe_event_id = ${event.id}`;
    return text(500, "Processing failed");
  }
});
