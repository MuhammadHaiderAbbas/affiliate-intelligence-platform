import { useState } from "react";
import { formatDate, formatDateTime } from "@aip/shared";
import { ActionStatus, Card, LoadState, Page, StatusBadge, Table } from "../components/ui";
import { useAuth } from "../lib/auth";
import { useAction, useLoad } from "../lib/hooks";
import { q, rpc, supabase } from "../lib/supabase";

interface ProductRow {
  id: string; brand: string | null; name: string; slug: string; status: string; verification_status: string;
  status_reason: string | null; category_id: string | null; discovered_at: string; last_verified_at: string | null;
  categories: { name: string } | null; opportunity_scores: { score: number } | null;
}
interface Evidence { id: string; claim: string; source_url: string; source_domain: string | null; source_provider: string; status: string }
interface Report { id: string; status: string; confidence: number | null; created_at: string; summary: string | null }

const STATUSES = ["", "candidate", "researching", "verified", "published", "rejected", "archived"];

export function Products() {
  const { isAdmin } = useAuth();
  const [status, setStatus] = useState("");
  const [selected, setSelected] = useState<ProductRow | null>(null);
  const products = useLoad(`products:${status}`, () => {
    let query = supabase.from("products")
      .select("id, brand, name, slug, status, verification_status, status_reason, category_id, discovered_at, last_verified_at, categories(name), opportunity_scores(score)")
      .order("discovered_at", { ascending: false }).limit(200);
    if (status) query = query.eq("status", status);
    return q<ProductRow[]>(query);
  });
  const categories = useLoad("categories", () => q<Array<{ id: string; name: string }>>(supabase.from("categories").select("id, name").order("name")));
  const action = useAction();

  return (
    <Page title="Products" description="Every product the pipeline has found, with its verification state.">
      <div className="flex flex-wrap items-center gap-2">
        <label className="text-sm text-slate-600" htmlFor="status">Status</label>
        <select id="status" className="input w-48" value={status} onChange={(e) => setStatus(e.target.value)}>
          {STATUSES.map((s) => <option key={s} value={s}>{s || "All"}</option>)}
        </select>
        <button className="btn-secondary" onClick={products.reload}>Refresh</button>
      </div>
      <ActionStatus action={action} />
      <div className="grid gap-6 xl:grid-cols-[3fr_2fr]">
        <Card>
          <LoadState loading={products.loading} error={products.error}>
            <Table
              rows={products.data}
              rowKey={(r) => r.id}
              selectedKey={selected?.id}
              onRowClick={setSelected}
              columns={[
                { header: "Product", render: (r) => <span className="font-medium">{[r.brand, r.name].filter(Boolean).join(" ")}</span> },
                { header: "Category", render: (r) => r.categories?.name ?? "–" },
                { header: "Status", render: (r) => <StatusBadge status={r.status} /> },
                { header: "Evidence", render: (r) => <StatusBadge status={r.verification_status} /> },
                { header: "Score", render: (r) => r.opportunity_scores ? Number(r.opportunity_scores.score).toFixed(1) : "–", className: "text-right" },
                { header: "Found", render: (r) => <span className="text-xs">{formatDate(r.discovered_at)}</span> },
              ]}
            />
          </LoadState>
        </Card>
        {selected && (
          <ProductDetail
            key={selected.id}
            product={selected}
            canEdit={isAdmin}
            categories={categories.data ?? []}
            onAction={(fn, msg) => action.run(fn, msg, products.reload)}
          />
        )}
      </div>
    </Page>
  );
}

function ProductDetail({ product, canEdit, categories, onAction }: {
  product: ProductRow;
  canEdit: boolean;
  categories: Array<{ id: string; name: string }>;
  onAction: (fn: () => Promise<unknown>, message: string) => void;
}) {
  const reports = useLoad(`reports:${product.id}`, () =>
    q<Report[]>(supabase.from("research_reports").select("id, status, confidence, created_at, summary").eq("product_id", product.id).order("created_at", { ascending: false }).limit(5)));
  const latest = reports.data?.[0];
  const evidence = useLoad(`evidence:${latest?.id ?? "none"}`, () =>
    latest ? q<Evidence[]>(supabase.from("evidence").select("id, claim, source_url, source_domain, source_provider, status").eq("research_report_id", latest.id)) : Promise.resolve([]));
  const update = (patch: Record<string, unknown>, message: string) =>
    onAction(() => q(supabase.from("products").update(patch).eq("id", product.id)), message);
  const enqueue = (jobType: string, message: string) =>
    onAction(() => rpc("admin_enqueue", { p_job_type: jobType, p_payload: { product_id: product.id } }), message);

  return (
    <Card title={[product.brand, product.name].filter(Boolean).join(" ")}>
      <div className="space-y-4 text-sm">
        {product.status_reason && <p className="text-amber-800">{product.status_reason}</p>}
        <p className="text-slate-600">Last verified {formatDateTime(product.last_verified_at)} · slug <code>{product.slug}</code></p>
        {canEdit && (
          <div className="flex flex-wrap gap-2">
            <button className="btn-secondary" onClick={() => enqueue("research.collect", "Research queued.")}>Re-research</button>
            <button className="btn-secondary" onClick={() => enqueue("scoring.score", "Scoring queued.")}>Re-score</button>
            {product.status !== "archived" && <button className="btn-secondary" onClick={() => update({ status: "archived" }, "Product archived.")}>Archive</button>}
            {product.status !== "rejected" && product.status !== "published" && (
              <button className="btn-secondary" onClick={() => update({ status: "rejected", status_reason: "Rejected by staff." }, "Product rejected.")}>Reject</button>
            )}
            <select
              className="input w-44"
              value={product.category_id ?? ""}
              aria-label="Category"
              onChange={(e) => update({ category_id: e.target.value || null }, "Category updated.")}
            >
              <option value="">No category</option>
              {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
        )}
        <div>
          <h3 className="font-semibold text-slate-900">Latest research</h3>
          <LoadState loading={reports.loading} error={reports.error}>
            {latest ? (
              <p className="mt-1">
                <StatusBadge status={latest.status} /> confidence {latest.confidence == null ? "–" : `${Math.round(Number(latest.confidence) * 100)}%`} · {latest.summary ?? ""}
              </p>
            ) : <p className="mt-1 text-slate-500">No research yet.</p>}
          </LoadState>
        </div>
        {latest && (
          <LoadState loading={evidence.loading} error={evidence.error}>
            <ul className="space-y-2">
              {evidence.data?.map((e) => (
                <li key={e.id} className="rounded-md border border-slate-200 p-2">
                  <div className="flex items-center gap-2"><StatusBadge status={e.status} />{e.source_provider === "mock" && <span className="text-xs text-amber-700">mock evidence</span>}</div>
                  <p className="mt-1">{e.claim}</p>
                  <a className="break-all text-xs text-brand-700 hover:underline" href={e.source_url} target="_blank" rel="noopener noreferrer">{e.source_domain ?? e.source_url}</a>
                </li>
              ))}
            </ul>
          </LoadState>
        )}
      </div>
    </Card>
  );
}
