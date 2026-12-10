// Admin tool: refund a payment through Stripe (full or partial). Owners and
// admins only; every request is recorded and audited. Agents cannot call this.
import { requireRole } from "../_shared/auth.ts";
import { audit, db } from "../_shared/db.ts";
import { handler, HttpError, json, readJson } from "../_shared/http.ts";
import { stripe } from "../_shared/stripe.ts";

Deno.serve(handler(["POST"], async (req) => {
  const s = stripe();
  const sql = db();
  const { user } = await requireRole(req, sql, ["owner", "admin"]);
  const body = await readJson(req);

  const paymentIntent = typeof body.payment_intent_id === "string" ? body.payment_intent_id : "";
  if (!/^pi_[A-Za-z0-9]+$/.test(paymentIntent)) throw new HttpError(400, "payment_intent_id must be a Stripe PaymentIntent id.");
  const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 500) : "";
  if (reason.length < 3) throw new HttpError(400, "Give a reason for the refund.");
  const amount = body.amount === undefined || body.amount === null ? null : Number(body.amount);
  if (amount !== null && (!Number.isInteger(amount) || amount <= 0)) throw new HttpError(400, "amount is in pence and must be a positive integer.");

  const [payment] = await sql<{ amount: number; refunded_amount: number; status: string }[]>`
    select amount, refunded_amount, status from billing.payments where id = ${paymentIntent}`;
  if (!payment) throw new HttpError(404, "Payment not found.");
  if (payment.status !== "succeeded") throw new HttpError(409, "Only succeeded payments can be refunded.");
  const refundable = payment.amount - payment.refunded_amount;
  if (refundable <= 0) throw new HttpError(409, "This payment is already fully refunded.");
  if (amount !== null && amount > refundable) throw new HttpError(400, `At most ${refundable} pence can be refunded.`);

  const [request] = await sql<{ id: string }[]>`
    insert into billing.refund_requests (payment_intent_id, amount, reason, requested_by)
    values (${paymentIntent}, ${amount}, ${reason}, ${user.id}) returning id`;
  try {
    const refund = await s.refunds.create(
      { payment_intent: paymentIntent, ...(amount !== null ? { amount } : {}), reason: "requested_by_customer", metadata: { refund_request_id: request!.id } },
      { idempotencyKey: `refund:${request!.id}` },
    );
    await sql`update billing.refund_requests set status = 'succeeded', stripe_refund_id = ${refund.id}, completed_at = now()
              where id = ${request!.id}`;
    await audit(sql, user.id, "billing.refund", "payment", paymentIntent, { amount, refund_id: refund.id, reason });
    return json(req, { refund_request_id: request!.id, refund_id: refund.id, status: refund.status });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await sql`update billing.refund_requests set status = 'failed', error = ${message.slice(0, 500)}, completed_at = now()
              where id = ${request!.id}`;
    await audit(sql, user.id, "billing.refund_failed", "payment", paymentIntent, { amount, error: message.slice(0, 200) });
    throw new HttpError(502, "Stripe refused the refund. See the refund requests list for details.");
  }
}));
