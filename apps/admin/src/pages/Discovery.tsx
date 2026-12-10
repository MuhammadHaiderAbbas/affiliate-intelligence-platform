import { useState, type FormEvent } from "react";
import { formatDateTime } from "@aip/shared";
import { ActionStatus, Card, Field, LoadState, Page, StatusBadge, Table } from "../components/ui";
import { useAuth } from "../lib/auth";
import { useAction, useLoad } from "../lib/hooks";
import { invoke, q, supabase } from "../lib/supabase";

interface DiscoveryJob { id: string; query: string; status: string; provider: string | null; candidates_found: number; error: string | null; requested_by: string; created_at: string; categories: { name: string } | null }
interface Category { id: string; name: string; risk_class: string }

export function Discovery() {
  const { isAdmin } = useAuth();
  const jobs = useLoad("discovery_jobs", () =>
    q<DiscoveryJob[]>(supabase.from("discovery_jobs").select("id, query, status, provider, candidates_found, error, requested_by, created_at, categories(name)").order("created_at", { ascending: false }).limit(50)));
  const categories = useLoad("categories", () => q<Category[]>(supabase.from("categories").select("id, name, risk_class").order("name")));
  const action = useAction();
  const [query, setQuery] = useState("");
  const [categoryId, setCategoryId] = useState("");

  function start(event: FormEvent) {
    event.preventDefault();
    void action.run(async () => {
      await invoke("discovery-start", { query, category_id: categoryId || null });
      setQuery("");
    }, "Discovery queued. The worker picks it up within a minute, or use Run worker now.", jobs.reload);
  }

  return (
    <Page title="Discovery" description="Find new product candidates from search results. Candidates are researched, verified and scored automatically.">
      {isAdmin && (
        <Card title="Start a discovery run">
          <form onSubmit={start} className="grid gap-4 md:grid-cols-[2fr_1fr_auto] md:items-end">
            <Field label="Search query" hint='For example "best standing desk uk".'>
              <input className="input" value={query} onChange={(e) => setQuery(e.target.value)} minLength={2} maxLength={300} required />
            </Field>
            <Field label="Category">
              <select className="input" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                <option value="">No category</option>
                {categories.data?.map((c) => <option key={c.id} value={c.id}>{c.name}{c.risk_class !== "standard" ? ` (${c.risk_class})` : ""}</option>)}
              </select>
            </Field>
            <div className="flex gap-2">
              <button className="btn-primary" disabled={action.busy}>Start</button>
              <button type="button" className="btn-secondary" disabled={action.busy} onClick={() => action.run(() => invoke("job-worker"), "Worker run finished.", jobs.reload)}>Run worker now</button>
            </div>
          </form>
          <div className="mt-3"><ActionStatus action={action} /></div>
        </Card>
      )}
      <Card title="Recent runs" actions={<button className="btn-secondary" onClick={jobs.reload}>Refresh</button>}>
        <LoadState loading={jobs.loading} error={jobs.error}>
          <Table
            rows={jobs.data}
            rowKey={(r) => r.id}
            columns={[
              { header: "Query", render: (r) => <span className="font-medium">{r.query}</span> },
              { header: "Category", render: (r) => r.categories?.name ?? "–" },
              { header: "Status", render: (r) => <StatusBadge status={r.status} /> },
              { header: "New candidates", render: (r) => r.candidates_found },
              { header: "Provider", render: (r) => r.provider ?? "–" },
              { header: "Requested", render: (r) => <span className="text-xs">{formatDateTime(r.created_at)}<br />{r.requested_by.startsWith("user:") ? "staff" : r.requested_by}</span> },
              { header: "Error", render: (r) => <span className="text-xs text-red-700">{r.error ?? ""}</span> },
            ]}
          />
        </LoadState>
      </Card>
    </Page>
  );
}
