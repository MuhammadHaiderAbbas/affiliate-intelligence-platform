import { useState } from "react";
import { formatDateTime, renderMarkdown } from "@aip/shared";
import { ActionStatus, Card, Field, Json, LoadState, Page, StatusBadge, Table } from "../components/ui";
import { useAuth } from "../lib/auth";
import { useAction, useLoad } from "../lib/hooks";
import { q, supabase } from "../lib/supabase";

interface Report {
  id: string; status: string; title: string | null; summary: string | null; body_md: string | null; confidence: number | null;
  verification: unknown; is_paid: boolean; price_gbp: number | null; created_at: string;
  products: { brand: string | null; name: string; status: string } | null;
}

export function Research() {
  const { isAdmin } = useAuth();
  const [status, setStatus] = useState("complete");
  const reports = useLoad(`reports:${status}`, () => {
    let query = supabase.from("research_reports")
      .select("id, status, title, summary, body_md, confidence, verification, is_paid, price_gbp, created_at, products(brand, name, status)")
      .order("created_at", { ascending: false }).limit(100);
    if (status) query = query.eq("status", status);
    return q<Report[]>(query);
  });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = reports.data?.find((r) => r.id === selectedId) ?? null;
  const action = useAction();

  return (
    <Page title="Research" description="Research reports with their verified and unverified claims. Complete reports can be sold as paid reports.">
      <div className="flex items-center gap-2">
        <select className="input w-48" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">
          {["complete", "draft", "superseded", ""].map((s) => <option key={s} value={s}>{s || "All"}</option>)}
        </select>
        <button className="btn-secondary" onClick={reports.reload}>Refresh</button>
      </div>
      <ActionStatus action={action} />
      <div className="grid gap-6 xl:grid-cols-2">
        <Card>
          <LoadState loading={reports.loading} error={reports.error}>
            <Table
              rows={reports.data}
              rowKey={(r) => r.id}
              selectedKey={selectedId}
              onRowClick={(r) => setSelectedId(r.id)}
              columns={[
                { header: "Product", render: (r) => [r.products?.brand, r.products?.name].filter(Boolean).join(" ") },
                { header: "Status", render: (r) => <StatusBadge status={r.status} /> },
                { header: "Confidence", render: (r) => r.confidence == null ? "–" : `${Math.round(Number(r.confidence) * 100)}%` },
                { header: "Paid", render: (r) => r.is_paid ? `£${Number(r.price_gbp).toFixed(2)}` : "–" },
                { header: "Created", render: (r) => <span className="text-xs">{formatDateTime(r.created_at)}</span> },
              ]}
            />
          </LoadState>
        </Card>
        {selected && (
          <Card title={selected.title ?? "Report"}>
            {isAdmin && selected.status === "complete" && (
              <SaleForm key={selected.id} report={selected} onSave={(patch) => action.run(
                () => q(supabase.from("research_reports").update(patch).eq("id", selected.id)), "Report updated.", reports.reload)} />
            )}
            <div className="prose prose-sm prose-slate mt-4 max-w-none" dangerouslySetInnerHTML={{ __html: renderMarkdown(selected.body_md ?? "") }} />
            <details className="mt-4"><summary className="cursor-pointer text-sm text-slate-600">Verification output</summary><Json value={selected.verification} /></details>
          </Card>
        )}
      </div>
    </Page>
  );
}

function SaleForm({ report, onSave }: { report: Report; onSave: (patch: Record<string, unknown>) => void }) {
  const [paid, setPaid] = useState(report.is_paid);
  const [price, setPrice] = useState(report.price_gbp == null ? "9.99" : String(report.price_gbp));
  return (
    <form
      className="flex flex-wrap items-end gap-3 rounded-md bg-slate-50 p-3"
      onSubmit={(e) => {
        e.preventDefault();
        onSave({ is_paid: paid, price_gbp: paid ? Number(price) : null });
      }}
    >
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={paid} onChange={(e) => setPaid(e.target.checked)} /> Sell as a paid report</label>
      <Field label="Price (GBP)"><input className="input w-28" type="number" min="0.5" step="0.01" value={price} onChange={(e) => setPrice(e.target.value)} disabled={!paid} /></Field>
      <button className="btn-primary">Save</button>
      <p className="w-full text-xs text-slate-500">Paid reports appear on the pricing page once the product is published. Business subscribers get every paid report.</p>
    </form>
  );
}
