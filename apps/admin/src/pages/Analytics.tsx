import { useMemo, useState } from "react";
import { formatDate, formatGbp } from "@aip/shared";
import { Card, LoadState, Page, Stat, StatusBadge, Table } from "../components/ui";
import { useLoad } from "../lib/hooks";
import { q, supabase } from "../lib/supabase";

interface Click { clicked_at: string; visitor_hash: string; referrer_host: string | null; affiliate_links: { slug: string } | null; articles: { title: string } | null }
interface Transaction { id: string; external_id: string; sale_amount: number | null; commission: number; currency: string; status: string; occurred_at: string; affiliate_networks: { name: string } | null }
interface Revenue { id: string; period_start: string; period_end: string; affiliate_revenue: number; stripe_revenue: number; currency: string }

const MAX_CLICKS = 5000;

function countBy<T>(rows: T[], key: (row: T) => string) {
  const map = new Map<string, { clicks: number; visitors: Set<string> }>();
  return { map, add: (row: T, visitor: string) => {
    const k = key(row);
    const entry = map.get(k) ?? { clicks: 0, visitors: new Set<string>() };
    entry.clicks += 1;
    entry.visitors.add(visitor);
    map.set(k, entry);
  } };
}

export function Analytics() {
  const [days, setDays] = useState(30);
  const clicks = useLoad(`clicks:${days}`, () => {
    const since = new Date(Date.now() - days * 86_400_000).toISOString();
    return q<Click[]>(supabase.from("affiliate_clicks")
      .select("clicked_at, visitor_hash, referrer_host, affiliate_links(slug), articles(title)")
      .gte("clicked_at", since).order("clicked_at", { ascending: false }).limit(MAX_CLICKS));
  });
  const transactions = useLoad("transactions", () => q<Transaction[]>(supabase.from("affiliate_transactions")
    .select("id, external_id, sale_amount, commission, currency, status, occurred_at, affiliate_networks(name)")
    .order("occurred_at", { ascending: false }).limit(100)));
  const revenue = useLoad("revenue", () => q<Revenue[]>(supabase.from("revenue_reports")
    .select("id, period_start, period_end, affiliate_revenue, stripe_revenue, currency").order("period_start", { ascending: false }).limit(24)));

  const summary = useMemo(() => {
    const rows = clicks.data ?? [];
    const byDay = countBy(rows, (r) => r.clicked_at.slice(0, 10));
    const byLink = countBy(rows, (r) => r.affiliate_links?.slug ?? "(deleted link)");
    const byArticle = countBy(rows, (r) => r.articles?.title ?? "(no article)");
    const byReferrer = countBy(rows, (r) => r.referrer_host ?? "(direct)");
    const visitors = new Set<string>();
    for (const r of rows) {
      byDay.add(r, r.visitor_hash); byLink.add(r, r.visitor_hash); byArticle.add(r, r.visitor_hash); byReferrer.add(r, r.visitor_hash);
      visitors.add(r.visitor_hash);
    }
    const toRows = (m: typeof byDay.map) => [...m.entries()].map(([key, v]) => ({ key, clicks: v.clicks, visitors: v.visitors.size })).sort((a, b) => b.clicks - a.clicks);
    const dayRows = [...byDay.map.entries()].map(([key, v]) => ({ key, clicks: v.clicks, visitors: v.visitors.size })).sort((a, b) => a.key.localeCompare(b.key));
    return { total: rows.length, visitors: visitors.size, dayRows, links: toRows(byLink.map).slice(0, 15), articles: toRows(byArticle.map).slice(0, 15), referrers: toRows(byReferrer.map).slice(0, 10) };
  }, [clicks.data]);

  const commission = (transactions.data ?? []).filter((t) => t.status !== "declined").reduce((a, t) => a + Number(t.commission), 0);
  const peak = Math.max(1, ...summary.dayRows.map((d) => d.clicks));
  const breakdown = (title: string, rows: { key: string; clicks: number; visitors: number }[]) => (
    <Card title={title}>
      <Table rows={rows} rowKey={(r) => r.key} empty="No clicks yet." columns={[
        { header: "Name", render: (r) => <span className="break-all">{r.key}</span> },
        { header: "Clicks", render: (r) => r.clicks, className: "text-right" },
        { header: "Visitors", render: (r) => r.visitors, className: "text-right" },
      ]} />
    </Card>
  );

  return (
    <Page title="Analytics" description="Affiliate clicks are counted with a salted daily hash, so unique visitors are estimated without storing IP addresses. Commission is reported by affiliate networks and kept separate from Stripe revenue."
      actions={
        <select className="input w-40" value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Period">
          {[7, 30, 90].map((d) => <option key={d} value={d}>Last {d} days</option>)}
        </select>
      }>
      <LoadState loading={clicks.loading} error={clicks.error}>
        <div className="grid gap-4 sm:grid-cols-3">
          <Stat label="Clicks" value={summary.total} hint={summary.total >= MAX_CLICKS ? `Showing the latest ${MAX_CLICKS}` : undefined} />
          <Stat label="Unique visitors (daily)" value={summary.visitors} />
          <Stat label="Commission (recent transactions)" value={formatGbp(commission)} hint="Pending, approved and paid" />
        </div>
        <Card title="Clicks per day">
          {summary.dayRows.length === 0 ? <p className="text-sm text-slate-500">No clicks in this period.</p> : (
            <div className="flex h-40 items-end gap-1" role="img" aria-label="Clicks per day">
              {summary.dayRows.map((d) => (
                <div key={d.key} className="group relative flex-1">
                  <div className="rounded-t bg-brand-600" style={{ height: `${Math.max(4, (d.clicks / peak) * 150)}px` }} title={`${d.key}: ${d.clicks} clicks, ${d.visitors} visitors`} />
                </div>
              ))}
            </div>
          )}
        </Card>
        <div className="grid gap-6 lg:grid-cols-3">
          {breakdown("Top links", summary.links)}
          {breakdown("Top articles", summary.articles)}
          {breakdown("Referrers", summary.referrers)}
        </div>
      </LoadState>
      <Card title="Affiliate transactions">
        <LoadState loading={transactions.loading} error={transactions.error}>
          <Table rows={transactions.data} rowKey={(r) => r.id} empty="No transactions imported yet. Add them from your network's reports." columns={[
            { header: "Date", render: (r) => formatDate(r.occurred_at) },
            { header: "Network", render: (r) => r.affiliate_networks?.name ?? "–" },
            { header: "Reference", render: (r) => <code className="text-xs">{r.external_id}</code> },
            { header: "Sale", render: (r) => formatGbp(r.sale_amount) },
            { header: "Commission", render: (r) => formatGbp(r.commission) },
            { header: "Status", render: (r) => <StatusBadge status={r.status} /> },
          ]} />
        </LoadState>
      </Card>
      <Card title="Revenue reports">
        <LoadState loading={revenue.loading} error={revenue.error}>
          <Table rows={revenue.data} rowKey={(r) => r.id} empty="No revenue reports yet." columns={[
            { header: "Period", render: (r) => `${formatDate(r.period_start)} – ${formatDate(r.period_end)}` },
            { header: "Affiliate", render: (r) => formatGbp(r.affiliate_revenue) },
            { header: "Stripe", render: (r) => formatGbp(r.stripe_revenue) },
          ]} />
        </LoadState>
      </Card>
    </Page>
  );
}
