import { useState } from "react";
import { formatDateTime } from "@aip/shared";
import { ActionStatus, Card, Json, LoadState, Page, StatusBadge, Table } from "../components/ui";
import { useAuth } from "../lib/auth";
import { useAction, useLoad } from "../lib/hooks";
import { q, rpc, supabase } from "../lib/supabase";

interface Score {
  product_id: string; score: number; components: Record<string, unknown>; model_version: string; computed_at: string;
  products: { brand: string | null; name: string; status: string } | null;
}

export function Opportunities() {
  const { isAdmin } = useAuth();
  const scores = useLoad("scores", () =>
    q<Score[]>(supabase.from("opportunity_scores").select("product_id, score, components, model_version, computed_at, products(brand, name, status)").order("score", { ascending: false }).limit(200)));
  const [selected, setSelected] = useState<Score | null>(null);
  const action = useAction();

  return (
    <Page title="Opportunities" description="Products ranked by the deterministic opportunity score (demand, commission, confidence, evidence and competition).">
      <ActionStatus action={action} />
      <div className="grid gap-6 xl:grid-cols-[3fr_2fr]">
        <Card actions={<button className="btn-secondary" onClick={scores.reload}>Refresh</button>}>
          <LoadState loading={scores.loading} error={scores.error}>
            <Table
              rows={scores.data}
              rowKey={(r) => r.product_id}
              selectedKey={selected?.product_id}
              onRowClick={setSelected}
              columns={[
                { header: "Score", render: (r) => <span className="font-semibold">{Number(r.score).toFixed(1)}</span> },
                { header: "Product", render: (r) => [r.products?.brand, r.products?.name].filter(Boolean).join(" ") },
                { header: "Status", render: (r) => <StatusBadge status={r.products?.status} /> },
                { header: "Model", render: (r) => <code className="text-xs">{r.model_version}</code> },
                { header: "Computed", render: (r) => <span className="text-xs">{formatDateTime(r.computed_at)}</span> },
              ]}
            />
          </LoadState>
        </Card>
        {selected && (
          <Card
            title="Score breakdown"
            actions={isAdmin && (
              <button className="btn-secondary" disabled={action.busy} onClick={() => action.run(
                () => rpc("admin_enqueue", { p_job_type: "scoring.score", p_payload: { product_id: selected.product_id } }),
                "Re-scoring queued.",
              )}>Re-score</button>
            )}
          >
            <Json value={selected.components} />
          </Card>
        )}
      </div>
    </Page>
  );
}
