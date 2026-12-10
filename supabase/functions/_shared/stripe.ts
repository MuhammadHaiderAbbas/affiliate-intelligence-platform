// Stripe helpers shared by the billing Edge Functions. Card data never touches
// this code or the database: Stripe Checkout and the Billing Portal collect it.
import { Stripe } from "./deps.ts";
import type { User } from "./deps.ts";
import { checkStripeKeyMode, isPlanKey, planKeyForPrice } from "./core/plans.ts";
import { subscriptionRow } from "./core/stripe-mapping.ts";
import type { Sql } from "./db.ts";
import { env, envFlag } from "./env.ts";
import { HttpError } from "./http.ts";

export type StripeClient = InstanceType<typeof Stripe>;

let client: StripeClient | null = null;

export const billingEnabled = () => envFlag("BILLING_ENABLED");

export function stripe(): StripeClient {
  if (!billingEnabled()) throw new HttpError(503, "Billing is not enabled yet.");
  const key = env("STRIPE_SECRET_KEY");
  const problem = checkStripeKeyMode(key, envFlag("STRIPE_ALLOW_LIVE"));
  if (problem) {
    console.error(problem);
    throw new HttpError(503, "Billing is not configured.");
  }
  client ??= new Stripe(key!, {
    httpClient: Stripe.createFetchHttpClient(),
    maxNetworkRetries: 2,
    appInfo: { name: "affiliate-intelligence-platform" },
  });
  return client;
}

export const cryptoProvider = Stripe.createSubtleCryptoProvider();

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Accept a user id from Stripe metadata only if it is a real user. */
export async function knownUserId(sql: Sql, candidate: string | null | undefined): Promise<string | null> {
  if (!candidate || !UUID.test(candidate)) return null;
  const [row] = await sql<{ id: string }[]>`select id from auth.users where id = ${candidate}`;
  return row?.id ?? null;
}

export async function userIdForCustomer(sql: Sql, customerId: string | null): Promise<string | null> {
  if (!customerId) return null;
  const [row] = await sql<{ user_id: string }[]>`
    select user_id from billing.customers where stripe_customer_id = ${customerId}`;
  return row?.user_id ?? null;
}

export async function findOrCreateCustomer(sql: Sql, s: StripeClient, user: User): Promise<string> {
  const [existing] = await sql<{ stripe_customer_id: string }[]>`
    select stripe_customer_id from billing.customers where user_id = ${user.id}`;
  if (existing) return existing.stripe_customer_id;
  const customer = await s.customers.create(
    { email: user.email, metadata: { user_id: user.id } },
    { idempotencyKey: `customer:${user.id}` },
  );
  await sql`insert into billing.customers (user_id, stripe_customer_id, email)
            values (${user.id}, ${customer.id}, ${user.email ?? null})
            on conflict (user_id) do nothing`;
  const [row] = await sql<{ stripe_customer_id: string }[]>`
    select stripe_customer_id from billing.customers where user_id = ${user.id}`;
  return row!.stripe_customer_id;
}

/** Insert or update a subscription from a Stripe Subscription object. */
export async function upsertSubscription(sql: Sql, subscription: unknown, userIdHint: string | null = null): Promise<void> {
  const row = subscriptionRow(subscription);
  const userId = (await userIdForCustomer(sql, row.stripe_customer_id)) ??
    (await knownUserId(sql, userIdHint)) ??
    (await knownUserId(sql, row.user_id_hint));
  const metadataPlan = (subscription as { metadata?: Record<string, string> }).metadata?.plan_key;
  const planKey = planKeyForPrice(row.price_id, env) ?? (isPlanKey(metadataPlan) ? metadataPlan : null);
  await sql`
    insert into billing.subscriptions (id, user_id, stripe_customer_id, status, plan_key, price_id,
                                       current_period_end, cancel_at_period_end, canceled_at)
    values (${row.id}, ${userId}, ${row.stripe_customer_id}, ${row.status}, ${planKey}, ${row.price_id},
            ${row.current_period_end}, ${row.cancel_at_period_end}, ${row.canceled_at})
    on conflict (id) do update set
      user_id = coalesce(excluded.user_id, billing.subscriptions.user_id),
      stripe_customer_id = excluded.stripe_customer_id,
      status = excluded.status,
      plan_key = coalesce(excluded.plan_key, billing.subscriptions.plan_key),
      price_id = excluded.price_id,
      current_period_end = excluded.current_period_end,
      cancel_at_period_end = excluded.cancel_at_period_end,
      canceled_at = excluded.canceled_at`;
}
