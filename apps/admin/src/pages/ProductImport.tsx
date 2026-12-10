import { type FormEvent } from "react";
import { formatDateTime } from "@aip/shared";
import { ActionStatus, Card, Field, LoadState, Notice, Page, StatusBadge, Table } from "../components/ui";
import { useAuth } from "../lib/auth";
import { useAction, useLoad } from "../lib/hooks";
import { q, supabase } from "../lib/supabase";

interface Source {
  id: string; network: string; label: string; query: string; options: Record<string, unknown>;
  category_id: string | null; max_products: number; min_price: number | null; max_price: number | null;
  enabled: boolean; last_run_at: string | null; last_run_status: string | null; categories: { name: string } | null;
}
interface Run {
  id: string; trigger: string; status: string; started_at: string; finished_at: string | null;
  fetched: number; published: number; updated: number; skipped: number; archived: number;
  details: { sources?: Array<{ source: string; network: string; reasons: Record<string, number>; error?: string }> };
  errors: string[];
}
interface Skip { network: string; source_product_id: string; title: string | null; reasons: string[]; checked_at: string }

const NETWORKS: Record<string, { name: string; query: string; options: string }> = {
  ebay: { name: "eBay Partner Network", query: "Search words, e.g. noise cancelling headphones", options: '{"marketplace": "EBAY_GB"}' },
  amazon: { name: "Amazon Associates", query: "Search words (or leave empty and list ASINs)", options: '{"marketplace": "www.amazon.co.uk", "asins": ""}' },
  awin: { name: "Awin", query: "Optional words the product must contain", options: '{"feedIds": "12345"}' },
  cj: { name: "CJ Affiliate", query: "Search words", options: '{"advertiserIds": ""}' },
};

export function ProductImport() {
  const { isAdmin } = useAuth();
  const sources = useLoad("import-sources", () => q<Source[]>(supabase.from("import_sources").select("*, categories(name)").order("created_at")));
  const runs = useLoad("import-runs", () => q<Run[]>(supabase.from("import_runs").select("*").order("started_at", { ascending: false }).limit(20)));
  const skips = useLoad("import-skips", () => q<Skip[]>(supabase.from("import_skips").select("*").order("checked_at", { ascending: false }).limit(50)));
  const categories = useLoad("categories", () => q<Array<{ id: string; name: string; risk_class: string }>>(supabase.from("categories").select("id, name, risk_class").order("name")));
  const action = useAction();
  const reload = () => { sources.reload(); runs.reload(); skips.reload(); };

  function addSource(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const v = Object.fromEntries(new FormData(form)) as Record<string, string>;
    let options: Record<string, unknown>;
    try {
      options = v.options ? JSON.parse(v.options) : {};
    } catch {
      action.run(() => Promise.reject(new Error("Settings must be JSON, like {\"feedIds\": \"12345\"}.")), "");
      return;
    }
    action.run(async () => {
      await q(supabase.from("import_sources").insert({
        network: v.network, label: v.label, query: v.query ?? "", options, category_id: v.category_id || null,
        max_products: Number(v.max_products || 20), min_price: v.min_price ? Number(v.min_price) : null,
        max_price: v.max_price ? Number(v.max_price) : null,
      }));
      form.reset();
    }, "Source added. It is imported on the next scheduled run.", reload);
  }

  return (
    <Page
      title="Product import"
      description="Products are imported from your affiliate networks four times a day. A product is only listed with at least 3 photos, 1 official video, a full description, specs and a live price; products that stop qualifying, or are not refreshed, come off the site."
    >
      <ActionStatus action={action} />
      <Notice tone="slate">
        To import straight away, open GitHub → Actions → <strong>Import affiliate products</strong> → Run workflow. Network keys are
        repository secrets (see docs/PRODUCT_IMPORT.md); they are never stored in the database.
      </Notice>

      <Card title="Sources">
        <LoadState loading={sources.loading} error={sources.error}>
          <Table rows={sources.data} rowKey={(r) => r.id} empty="No sources yet. Add one below." columns={[
            { header: "Source", render: (r) => <><div className="font-medium">{r.label}</div><div className="text-xs text-slate-500">{NETWORKS[r.network]?.name ?? r.network}</div></> },
            { header: "Search", render: (r) => <div className="max-w-xs text-xs"><div>{r.query || "–"}</div><code className="break-all text-slate-500">{JSON.stringify(r.options)}</code></div> },
            { header: "Category", render: (r) => r.categories?.name ?? "–" },
            { header: "Max", render: (r) => r.max_products },
            { header: "Last run", render: (r) => <div className="text-xs"><div>{formatDateTime(r.last_run_at)}</div><div className={r.last_run_status?.startsWith("error") ? "text-red-700" : "text-slate-500"}>{r.last_run_status ?? ""}</div></div> },
            { header: "", render: (r) => isAdmin && (
              <div className="flex gap-2">
                <button className="btn-secondary" onClick={() => action.run(() => q(supabase.from("import_sources").update({ enabled: !r.enabled }).eq("id", r.id)), r.enabled ? "Source paused." : "Source enabled.", sources.reload)}>
                  {r.enabled ? "Pause" : "Enable"}
                </button>
                <button className="btn-secondary" onClick={() => action.run(() => q(supabase.from("import_sources").delete().eq("id", r.id)), "Source removed. Products already listed stay until they go stale.", sources.reload)}>
                  Remove
                </button>
              </div>
            ) },
          ]} />
        </LoadState>
      </Card>

      {isAdmin && (
        <Card title="Add source">
          <form className="grid gap-3 md:grid-cols-3" onSubmit={addSource}>
            <Field label="Network">
              <select name="network" className="input" required>
                {Object.entries(NETWORKS).map(([id, n]) => <option key={id} value={id}>{n.name}</option>)}
              </select>
            </Field>
            <Field label="Name"><input name="label" className="input" required placeholder="Headphones on eBay UK" /></Field>
            <Field label="Category">
              <select name="category_id" className="input">
                <option value="">None</option>
                {(categories.data ?? []).filter((c) => c.risk_class !== "restricted").map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </Field>
            <Field label="Search words" hint={Object.values(NETWORKS).map((n) => n.query).join(" · ")}><input name="query" className="input" /></Field>
            <Field label="Settings (JSON)" hint={`eBay ${NETWORKS.ebay!.options} · Amazon ${NETWORKS.amazon!.options} · Awin ${NETWORKS.awin!.options} · CJ ${NETWORKS.cj!.options}`}>
              <input name="options" className="input font-mono text-xs" placeholder="{}" />
            </Field>
            <div className="grid grid-cols-3 gap-2">
              <Field label="Max products"><input name="max_products" type="number" min="1" max="200" defaultValue={20} className="input" /></Field>
              <Field label="Min price"><input name="min_price" type="number" min="0" step="0.01" className="input" /></Field>
              <Field label="Max price"><input name="max_price" type="number" min="0" step="0.01" className="input" /></Field>
            </div>
            <div className="md:col-span-3"><button className="btn-primary">Add source</button></div>
          </form>
        </Card>
      )}

      <Card title="Recent runs" actions={<button className="btn-secondary" onClick={reload}>Refresh</button>}>
        <LoadState loading={runs.loading} error={runs.error}>
          <Table rows={runs.data} rowKey={(r) => r.id} empty="The importer has not run yet." columns={[
            { header: "Started", render: (r) => <span className="text-xs">{formatDateTime(r.started_at)}</span> },
            { header: "Status", render: (r) => <StatusBadge status={r.status} /> },
            { header: "New", render: (r) => r.published },
            { header: "Refreshed", render: (r) => r.updated },
            { header: "Skipped", render: (r) => r.skipped },
            { header: "Taken down", render: (r) => r.archived },
            { header: "Notes", render: (r) => (
              <div className="max-w-md text-xs">
                {(r.details.sources ?? []).map((s) => (
                  <div key={s.source}>
                    <strong>{s.source}</strong>: {s.error ? <span className="text-red-700">{s.error}</span> : Object.entries(s.reasons).map(([k, n]) => `${k} (${n})`).join(", ") || "ok"}
                  </div>
                ))}
              </div>
            ) },
          ]} />
        </LoadState>
      </Card>

      <Card title="Recently skipped products">
        <LoadState loading={skips.loading} error={skips.error}>
          <Table rows={skips.data} rowKey={(r) => `${r.network}:${r.source_product_id}`} empty="Nothing skipped." columns={[
            { header: "Product", render: (r) => <span className="text-sm">{r.title ?? r.source_product_id}</span> },
            { header: "Network", render: (r) => r.network },
            { header: "Why", render: (r) => <span className="text-xs">{r.reasons.join(", ")}</span> },
            { header: "Checked", render: (r) => <span className="text-xs">{formatDateTime(r.checked_at)}</span> },
          ]} />
        </LoadState>
      </Card>
    </Page>
  );
}
