import type { FormEvent } from "react";
import { formatDateTime, formatPence } from "@aip/shared";
import { ActionStatus, Card, Field, LoadState, Page, StatusBadge, Table } from "../components/ui";
import { useAuth } from "../lib/auth";
import { useAction, useLoad } from "../lib/hooks";
import { invoke, rpc } from "../lib/supabase";

interface BillingOverview {
  subscriptions: { plan_key: string; status: string; n: number }[];
  recent_payments: { id: string; kind: string; amount: number; refunded_amount: number; currency: string; status: string; created_at: string }[];
  recent_invoices: { id: string; status: string; amount_due: number; amount_paid: number; currency: string; created_at: string }[];
  webhook_events: { stripe_event_id: string; type: string; status: string; attempts: number; error: string | null; received_at: string; livemode: boolean }[];
  report_purchases: number;
  refund_requests: { id: string; payment_intent_id: string; amount: number | null; reason: string; status: string; error: string | null; created_at: string }[];
}

export function Billing() {
  const { isAdmin } = useAuth();
  const overview = useLoad("billing", () => rpc<BillingOverview>("admin_billing_overview"));
  const action = useAction();
  const b = overview.data;

  function refund(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const v = Object.fromEntries(new FormData(form)) as Record<string, string>;
    const pounds = v.amount?.trim();
    const amount = pounds ? Math.round(Number(pounds) * 100) : null;
    if (!confirm(`Refund ${amount ? formatPence(amount) : "the full remaining amount"} of ${v.payment_intent_id}?`)) return;
    void action.run(async () => {
      await invoke("stripe-refund-request", { payment_intent_id: v.payment_intent_id, amount, reason: v.reason });
      form.reset();
    }, "Refund requested. Stripe confirms it through the webhook.", overview.reload);
  }

  return (
    <Page
      title="Billing"
      description="Stripe test mode by default. Subscriptions are only unlocked by verified webhooks, never by the checkout success page. No card data is stored in this database."
      actions={isAdmin && (
        <button className="btn-secondary" disabled={action.busy} onClick={() => action.run(async () => {
          const r = await invoke<{ customers: number; subscriptions: number }>("stripe-subscription-sync");
          return r;
        }, "Subscriptions re-synced from Stripe.", overview.reload)}>Sync from Stripe</button>
      )}
    >
      <ActionStatus action={action} />
      <LoadState loading={overview.loading} error={overview.error}>
        {b && (
          <>
            <div className="grid gap-6 lg:grid-cols-2">
              <Card title="Subscriptions">
                <Table rows={b.subscriptions} rowKey={(r) => `${r.plan_key}:${r.status}`} empty="No subscriptions yet." columns={[
                  { header: "Plan", render: (r) => r.plan_key },
                  { header: "Status", render: (r) => <StatusBadge status={r.status} /> },
                  { header: "Count", render: (r) => r.n },
                ]} />
                <p className="mt-3 text-sm text-slate-600">Paid research reports sold: {b.report_purchases}</p>
              </Card>
              {isAdmin && (
                <Card title="Refund a payment">
                  <form className="space-y-3" onSubmit={refund}>
                    <Field label="Payment intent"><input name="payment_intent_id" className="input font-mono" placeholder="pi_…" pattern="pi_[A-Za-z0-9]+" required /></Field>
                    <Field label="Amount (£)" hint="Leave empty to refund everything not yet refunded."><input name="amount" className="input" type="number" min="0.01" step="0.01" /></Field>
                    <Field label="Reason"><input name="reason" className="input" required minLength={3} maxLength={500} /></Field>
                    <button className="btn-danger" disabled={action.busy}>Request refund</button>
                  </form>
                </Card>
              )}
            </div>
            <Card title="Recent payments">
              <Table rows={b.recent_payments} rowKey={(r) => r.id} empty="No payments yet." columns={[
                { header: "Payment", render: (r) => <code className="text-xs">{r.id}</code> },
                { header: "Kind", render: (r) => r.kind },
                { header: "Amount", render: (r) => formatPence(r.amount, r.currency) },
                { header: "Refunded", render: (r) => (r.refunded_amount ? formatPence(r.refunded_amount, r.currency) : "–") },
                { header: "Status", render: (r) => <StatusBadge status={r.status} /> },
                { header: "Date", render: (r) => <span className="text-xs">{formatDateTime(r.created_at)}</span> },
              ]} />
            </Card>
            <div className="grid gap-6 xl:grid-cols-2">
              <Card title="Invoices">
                <Table rows={b.recent_invoices} rowKey={(r) => r.id} empty="No invoices yet." columns={[
                  { header: "Invoice", render: (r) => <code className="text-xs">{r.id}</code> },
                  { header: "Paid", render: (r) => formatPence(r.amount_paid, r.currency) },
                  { header: "Status", render: (r) => <StatusBadge status={r.status} /> },
                  { header: "Date", render: (r) => <span className="text-xs">{formatDateTime(r.created_at)}</span> },
                ]} />
              </Card>
              <Card title="Refund requests">
                <Table rows={b.refund_requests} rowKey={(r) => r.id} empty="No refunds requested." columns={[
                  { header: "Payment", render: (r) => <code className="text-xs">{r.payment_intent_id}</code> },
                  { header: "Amount", render: (r) => (r.amount ? formatPence(r.amount) : "Full") },
                  { header: "Status", render: (r) => <StatusBadge status={r.status} /> },
                  { header: "Reason", render: (r) => <span className="text-xs">{r.error ?? r.reason}</span> },
                ]} />
              </Card>
            </div>
            <Card title="Webhook events">
              <Table rows={b.webhook_events} rowKey={(r) => r.stripe_event_id} empty="No webhook events received yet." columns={[
                { header: "Event", render: (r) => <code className="text-xs">{r.type}</code> },
                { header: "Status", render: (r) => <StatusBadge status={r.status} /> },
                { header: "Attempts", render: (r) => r.attempts },
                { header: "Mode", render: (r) => (r.livemode ? "live" : "test") },
                { header: "Error", render: (r) => <span className="text-xs text-red-700">{r.error ?? ""}</span> },
                { header: "Received", render: (r) => <span className="text-xs">{formatDateTime(r.received_at)}</span> },
              ]} />
            </Card>
          </>
        )}
      </LoadState>
    </Page>
  );
}
