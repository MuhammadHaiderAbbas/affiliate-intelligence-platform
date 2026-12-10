#!/usr/bin/env node
// Create the subscription products and prices in Stripe TEST mode, the
// customer portal configuration and (optionally) the webhook endpoint, then
// print the values to put in supabase/functions/.env. Safe to run again: it
// reuses prices by lookup key and never creates duplicates.
//
//   STRIPE_SECRET_KEY=sk_test_... node scripts/stripe-setup.mjs
//   STRIPE_SECRET_KEY=sk_test_... SUPABASE_URL=https://<ref>.supabase.co node scripts/stripe-setup.mjs
//
// Live keys are refused: this platform starts in test mode.
import Stripe from "stripe";

const key = process.env.STRIPE_SECRET_KEY ?? "";
if (!/^(sk|rk)_test_/.test(key)) {
  console.error("Set STRIPE_SECRET_KEY to a TEST mode key (sk_test_...). Live keys are refused by this script.");
  process.exit(1);
}
const stripe = new Stripe(key, { maxNetworkRetries: 2 });

const PRODUCTS = [
  { id: "aip_pro", name: "Professional", description: "Opportunity rankings and research reports.", prices: [
    { lookup: "pro_monthly", env: "STRIPE_PRICE_PRO_MONTHLY", amount: 1999, interval: "month" },
    { lookup: "pro_yearly", env: "STRIPE_PRICE_PRO_YEARLY", amount: 19990, interval: "year" },
  ] },
  { id: "aip_business", name: "Business", description: "Everything in Professional plus all paid research reports.", prices: [
    { lookup: "business_monthly", env: "STRIPE_PRICE_BUSINESS_MONTHLY", amount: 4999, interval: "month" },
    { lookup: "business_yearly", env: "STRIPE_PRICE_BUSINESS_YEARLY", amount: 49990, interval: "year" },
  ] },
];

// Must match HANDLED_EVENT_TYPES in supabase/functions/_shared/core/stripe-mapping.ts.
const WEBHOOK_EVENTS = [
  "checkout.session.completed", "checkout.session.expired",
  "customer.subscription.created", "customer.subscription.updated", "customer.subscription.deleted",
  "invoice.paid", "invoice.payment_failed",
  "payment_intent.succeeded", "payment_intent.payment_failed",
  "charge.refunded",
];

async function ensureProduct(p) {
  try {
    return await stripe.products.retrieve(p.id);
  } catch (error) {
    if (error?.code !== "resource_missing") throw error;
    return stripe.products.create({ id: p.id, name: p.name, description: p.description, metadata: { app: "affiliate-intelligence" } });
  }
}

async function ensurePrice(productId, price) {
  const existing = await stripe.prices.list({ lookup_keys: [price.lookup], active: true, limit: 1 });
  const found = existing.data[0];
  if (found && found.unit_amount === price.amount && found.recurring?.interval === price.interval) return found;
  // transfer_lookup_key moves the key from an old price with a different amount.
  return stripe.prices.create({
    product: productId,
    currency: "gbp",
    unit_amount: price.amount,
    recurring: { interval: price.interval },
    lookup_key: price.lookup,
    transfer_lookup_key: Boolean(found),
    metadata: { plan_key: price.lookup },
  });
}

const env = {};
const portalProducts = [];
for (const product of PRODUCTS) {
  const created = await ensureProduct(product);
  const ids = [];
  for (const price of product.prices) {
    const p = await ensurePrice(created.id, price);
    env[price.env] = p.id;
    ids.push(p.id);
  }
  portalProducts.push({ product: created.id, prices: ids });
}

// Customer portal: update card, see invoices, switch plan, cancel at period end.
const configs = await stripe.billingPortal.configurations.list({ is_default: true, limit: 1 });
if (configs.data.length === 0) {
  await stripe.billingPortal.configurations.create({
    business_profile: { headline: "Manage your Affiliate Intelligence subscription" },
    features: {
      invoice_history: { enabled: true },
      payment_method_update: { enabled: true },
      subscription_cancel: { enabled: true, mode: "at_period_end" },
      subscription_update: { enabled: true, default_allowed_updates: ["price"], products: portalProducts, proration_behavior: "create_prorations" },
    },
  });
  console.log("Created the default customer portal configuration.");
}

const supabaseUrl = (process.env.SUPABASE_URL ?? "").replace(/\/+$/, "");
if (supabaseUrl) {
  const url = `${supabaseUrl}/functions/v1/stripe-webhook`;
  const endpoints = await stripe.webhookEndpoints.list({ limit: 100 });
  const existing = endpoints.data.find((e) => e.url === url);
  if (existing) {
    await stripe.webhookEndpoints.update(existing.id, { enabled_events: WEBHOOK_EVENTS });
    console.log(`Webhook endpoint already exists (${existing.id}); its events were updated.`);
    console.log("Its signing secret is shown in the Stripe Dashboard (Developers → Webhooks).");
  } else {
    const endpoint = await stripe.webhookEndpoints.create({ url, enabled_events: WEBHOOK_EVENTS, description: "Affiliate Intelligence billing" });
    env.STRIPE_WEBHOOK_SECRET = endpoint.secret;
  }
}

console.log("\nAdd these lines to supabase/functions/.env (then `npx supabase secrets set --env-file supabase/functions/.env`):\n");
for (const [name, value] of Object.entries(env)) console.log(`${name}=${value}`);
console.log("BILLING_ENABLED=true");
