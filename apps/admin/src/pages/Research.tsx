import { useState } from "react";
import { formatDateTime, renderMarkdown } from "@aip/shared";
import { Card, Json, LoadState, Page, StatusBadge, Table } from "../components/ui";
import { useLoad } from "../lib/hooks";
import { q, supabase } from "../lib/supabase";

interface Report {
  id: string; status: string; title: string | null; summary: string | null; body_md: string | null; confidence: number | null;
  verification: unknown; created_at: string;
  products: { brand: string | null; name: string; status: string } | null;
}

export function Research() {
  const [status, setStatus] = useState("complete");
  const reports = useLoad(`reports:${status}`, () => {
    let query = supabase.from("research_reports")
      .select("id, status, title, summary, body_md, confidence, verification, created_at, products(brand, name, status)")
      .order("created_at", { ascending: false }).limit(100);
    if (status) query = query.eq("status", status);
    return q<Report[]>(query);
  });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = reports.data?.find((r) => r.id === selectedId) ?? null;

  return (
    <Page title="Research" description="Research reports with their verified and unverified claims.">
      <div className="flex items-center gap-2">
        <select className="input w-48" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">
          {["complete", "draft", "superseded", ""].map((s) => <option key={s} value={s}>{s || "All"}</option>)}
        </select>
        <button className="btn-secondary" onClick={reports.reload}>Refresh</button>
      </div>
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
                { header: "Created", render: (r) => <span className="text-xs">{formatDateTime(r.created_at)}</span> },
              ]}
            />
          </LoadState>
        </Card>
        {selected && (
          <Card title={selected.title ?? "Report"}>
            <div className="prose prose-sm prose-slate mt-4 max-w-none" dangerouslySetInnerHTML={{ __html: renderMarkdown(selected.body_md ?? "") }} />
            <details className="mt-4"><summary className="cursor-pointer text-sm text-slate-600">Verification output</summary><Json value={selected.verification} /></details>
          </Card>
        )}
      </div>
    </Page>
  );
}

