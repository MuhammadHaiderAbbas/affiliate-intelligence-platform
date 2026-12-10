// Map Stripe objects to database rows. Field locations differ between Stripe
// API versions (e.g. current_period_end moved onto subscription items, and an
// invoice's subscription moved under parent.subscription_details), so every
// lookup tolerates both shapes.

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null;

export function idOf(v: unknown): string | null {
  if (typeof v === "string") return v;
  if (isObj(v) && typeof v.id === "string") return v.id;
  return null;
}

function at(obj: unknown, path: string[]): unknown {
  let cur: unknown = obj;
  for (const key of path) {
    if (!isObj(cur)) return undefined;
    cur = cur[key];
  }
  return cur;
}

const unixToIso = (v: unknown): string | null => (typeof v === "number" ? new Date(v * 1000).toISOString() : null);
const str = (v: unknown): string | null => (typeof v === "string" ? v : null);
const int = (v: unknown): number => (typeof v === "number" ? Math.round(v) : 0);

export const HANDLED_EVENT_TYPES = new Set([
  "checkout.session.completed",
  "checkout.session.expired",
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "invoice.paid",
  "invoice.payment_failed",
  "payment_intent.succeeded",
  "payment_intent.payment_failed",
  "charge.refunded",
]);

export interface SubscriptionRow {
  id: string;
  stripe_customer_id: string;
  status: string;
  price_id: string | null;
  current_period_end: string | null;
  cancel_at_period_end: boolean;
  canceled_at: string | null;
  user_id_hint: string | null;
}

export function subscriptionRow(sub: unknown): SubscriptionRow {
  const firstItem = at(sub, ["items", "data", "0"]);
  const id = idOf(sub);
  const customer = idOf(at(sub, ["customer"]));
  if (!id || !customer) throw new Error("Subscription is missing id or customer.");
  return {
    id,
    stripe_customer_id: customer,
    status: str(at(sub, ["status"])) ?? "unknown",
    price_id: idOf(at(firstItem, ["price"])),
    current_period_end: unixToIso(at(firstItem, ["current_period_end"])) ?? unixToIso(at(sub, ["current_period_end"])),
    cancel_at_period_end: at(sub, ["cancel_at_period_end"]) === true,
    canceled_at: unixToIso(at(sub, ["canceled_at"])),
    user_id_hint: str(at(sub, ["metadata", "user_id"])),
  };
}

export interface InvoiceRow {
  id: string;
  stripe_customer_id: string | null;
  subscription_id: string | null;
  status: string | null;
  amount_due: number;
  amount_paid: number;
  currency: string;
  hosted_invoice_url: string | null;
  period_start: string | null;
  period_end: string | null;
}

export function invoiceRow(inv: unknown): InvoiceRow {
  const id = idOf(inv);
  if (!id) throw new Error("Invoice is missing id.");
  return {
    id,
    stripe_customer_id: idOf(at(inv, ["customer"])),
    subscription_id:
      idOf(at(inv, ["parent", "subscription_details", "subscription"])) ?? idOf(at(inv, ["subscription"])),
    status: str(at(inv, ["status"])),
    amount_due: int(at(inv, ["amount_due"])),
    amount_paid: int(at(inv, ["amount_paid"])),
    currency: str(at(inv, ["currency"])) ?? "gbp",
    hosted_invoice_url: str(at(inv, ["hosted_invoice_url"])),
    period_start: unixToIso(at(inv, ["period_start"])),
    period_end: unixToIso(at(inv, ["period_end"])),
  };
}

export interface PaymentRow {
  id: string;
  stripe_customer_id: string | null;
  amount: number;
  currency: string;
  status: string;
  kind: "subscription" | "report" | "other";
  user_id_hint: string | null;
}

export function paymentRow(pi: unknown): PaymentRow {
  const id = idOf(pi);
  if (!id) throw new Error("PaymentIntent is missing id.");
  const kind = str(at(pi, ["metadata", "kind"]));
  return {
    id,
    stripe_customer_id: idOf(at(pi, ["customer"])),
    amount: int(at(pi, ["amount"])),
    currency: str(at(pi, ["currency"])) ?? "gbp",
    status: str(at(pi, ["status"])) ?? "unknown",
    kind: kind === "report" ? "report" : kind === "subscription" ? "subscription" : "other",
    user_id_hint: str(at(pi, ["metadata", "user_id"])),
  };
}

export interface CheckoutSummary {
  id: string;
  mode: string | null;
  kind: string | null;
  userId: string | null;
  customerId: string | null;
  subscriptionId: string | null;
  paymentIntentId: string | null;
  paymentStatus: string | null;
  reportId: string | null;
  amountTotal: number;
  currency: string;
}

export function checkoutSummary(session: unknown): CheckoutSummary {
  const id = idOf(session);
  if (!id) throw new Error("Checkout session is missing id.");
  return {
    id,
    mode: str(at(session, ["mode"])),
    kind: str(at(session, ["metadata", "kind"])),
    userId: str(at(session, ["metadata", "user_id"])) ?? str(at(session, ["client_reference_id"])),
    customerId: idOf(at(session, ["customer"])),
    subscriptionId: idOf(at(session, ["subscription"])),
    paymentIntentId: idOf(at(session, ["payment_intent"])),
    paymentStatus: str(at(session, ["payment_status"])),
    reportId: str(at(session, ["metadata", "research_report_id"])),
    amountTotal: int(at(session, ["amount_total"])),
    currency: str(at(session, ["currency"])) ?? "gbp",
  };
}
