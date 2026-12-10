import { useState, type FormEvent } from "react";
import { formatDateTime } from "@aip/shared";
import { ActionStatus, Card, Field, Json, LoadState, Page, StatusBadge, Table } from "../components/ui";
import { useAuth } from "../lib/auth";
import { useAction, useLoad } from "../lib/hooks";
import { q, rpc, supabase } from "../lib/supabase";

interface SiteSettings { site_id: string; brand_name: string; tagline: string | null; autopublish_enabled: boolean; min_publish_score: number; require_affiliate_offer: boolean }
interface SystemSetting { key: string; value: unknown; description: string | null; updated_at: string }
interface QueueRow { queue: string; priority: number; paused: boolean; queued: number; running: number; dead: number; succeeded_24h: number }
interface Scheduled { name: string; queue: string; job_type: string; interval_minutes: number; enabled: boolean; next_run_at: string; last_enqueued_at: string | null }
interface Job { id: string; queue: string; job_type: string; status: string; attempt_count: number; max_attempts: number; payload: unknown; error: string | null; created_at: string; available_at: string; completed_at: string | null }
interface Category { id: string; name: string; slug: string; description: string | null; risk_class: string; status: string }

const slugify = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);

export function Settings() {
  const { isAdmin } = useAuth();
  return (
    <Page title="Settings" description="Site behaviour, limits that keep free tiers within quota, the job queues and categories. API keys are never stored here: they live in Supabase function secrets.">
      <SiteSettingsCard canEdit={isAdmin} />
      <SystemSettingsCard canEdit={isAdmin} />
      <QueuesCard canEdit={isAdmin} />
      <JobsCard canEdit={isAdmin} />
      <CategoriesCard canEdit={isAdmin} />
    </Page>
  );
}

function SiteSettingsCard({ canEdit }: { canEdit: boolean }) {
  const site = useLoad("site", () => q<SiteSettings[]>(supabase.from("site_settings").select("site_id, brand_name, tagline, autopublish_enabled, min_publish_score, require_affiliate_offer").limit(1)));
  const action = useAction();
  const s = site.data?.[0];

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!s) return;
    const form = new FormData(event.currentTarget);
    const patch = {
      brand_name: String(form.get("brand_name") ?? "").trim(),
      tagline: String(form.get("tagline") ?? "").trim() || null,
      autopublish_enabled: form.get("autopublish_enabled") === "on",
      min_publish_score: Number(form.get("min_publish_score")),
      require_affiliate_offer: form.get("require_affiliate_offer") === "on",
    };
    if (patch.autopublish_enabled && !s.autopublish_enabled && !confirm("With auto-publishing on, articles that pass every check are published without a person reviewing them (restricted categories excepted). Continue?")) return;
    void action.run(() => q(supabase.from("site_settings").update(patch).eq("site_id", s.site_id)), "Site settings saved. Brand changes appear after the next site rebuild.", site.reload);
  }

  return (
    <Card title="Site">
      <ActionStatus action={action} />
      <LoadState loading={site.loading} error={site.error}>
        {s && (
          <form key={JSON.stringify(s)} className="grid gap-3 sm:grid-cols-2" onSubmit={save}>
            <Field label="Brand name"><input name="brand_name" className="input" defaultValue={s.brand_name} required disabled={!canEdit} /></Field>
            <Field label="Tagline"><input name="tagline" className="input" defaultValue={s.tagline ?? ""} disabled={!canEdit} /></Field>
            <Field label="Minimum score to draft an article" hint="0–100. Products below this are researched but not written about.">
              <input name="min_publish_score" type="number" min="0" max="100" step="1" className="input" defaultValue={s.min_publish_score} disabled={!canEdit} />
            </Field>
            <div className="space-y-2 pt-6 text-sm">
              <label className="flex items-center gap-2"><input type="checkbox" name="require_affiliate_offer" defaultChecked={s.require_affiliate_offer} disabled={!canEdit} /> Only write about products with an approved affiliate offer</label>
              <label className="flex items-center gap-2"><input type="checkbox" name="autopublish_enabled" defaultChecked={s.autopublish_enabled} disabled={!canEdit} /> Auto-publish articles that pass every check</label>
            </div>
            {canEdit && <div><button className="btn-primary" disabled={action.busy}>Save</button></div>}
          </form>
        )}
      </LoadState>
    </Card>
  );
}

function SystemSettingsCard({ canEdit }: { canEdit: boolean }) {
  const settings = useLoad("system", () => q<SystemSetting[]>(supabase.from("system_settings").select("key, value, description, updated_at").order("key")));
  const [values, setValues] = useState<Record<string, string>>({});
  const action = useAction();

  const save = (key: string) => {
    const raw = values[key];
    if (raw === undefined) return;
    let value: unknown;
    try {
      value = JSON.parse(raw);
    } catch {
      void action.run(() => Promise.reject(new Error(`${key}: value must be JSON (a number, true/false, "text" or an object).`)));
      return;
    }
    void action.run(() => q(supabase.from("system_settings").update({ value }).eq("key", key)), `${key} saved.`, () => {
      setValues(({ [key]: _, ...rest }) => rest);
      settings.reload();
    });
  };

  return (
    <Card title="Limits and agent settings">
      <ActionStatus action={action} />
      <LoadState loading={settings.loading} error={settings.error}>
        <Table rows={settings.data?.filter((r) => r.key !== "emergency.stop")} rowKey={(r) => r.key} columns={[
          { header: "Setting", render: (r) => <div><code className="text-xs font-semibold">{r.key}</code><p className="text-xs text-slate-600">{r.description}</p></div> },
          { header: "Value", render: (r) => (
            <div className="flex gap-2">
              <input className="input w-40 font-mono text-xs" value={values[r.key] ?? JSON.stringify(r.value)} disabled={!canEdit}
                onChange={(e) => setValues((v) => ({ ...v, [r.key]: e.target.value }))} aria-label={r.key} />
              {canEdit && values[r.key] !== undefined && <button className="btn-primary" disabled={action.busy} onClick={() => save(r.key)}>Save</button>}
            </div>
          ) },
          { header: "Updated", render: (r) => <span className="text-xs">{formatDateTime(r.updated_at)}</span> },
        ]} />
        <p className="mt-2 text-xs text-slate-500">The emergency stop is on the Security page.</p>
      </LoadState>
    </Card>
  );
}

function QueuesCard({ canEdit }: { canEdit: boolean }) {
  const queues = useLoad("queues", () => rpc<QueueRow[]>("admin_job_queue_summary"));
  const scheduled = useLoad("scheduled", () => rpc<Scheduled[]>("admin_scheduled_jobs"));
  const action = useAction();
  const reload = () => { queues.reload(); scheduled.reload(); };

  return (
    <div className="grid gap-6 xl:grid-cols-2">
      <Card title="Queues">
        <ActionStatus action={action} />
        <LoadState loading={queues.loading} error={queues.error}>
          <Table rows={queues.data} rowKey={(r) => r.queue} columns={[
            { header: "Queue", render: (r) => <>{r.queue} <span className="text-xs text-slate-500">p{r.priority}</span></> },
            { header: "Queued", render: (r) => r.queued },
            { header: "Running", render: (r) => r.running },
            { header: "Dead", render: (r) => r.dead },
            { header: "Done 24h", render: (r) => r.succeeded_24h },
            { header: "", render: (r) => canEdit && r.queue !== "emergency" && (
              <button className="btn-secondary py-1 text-xs" disabled={action.busy} onClick={() => action.run(() => rpc("admin_set_queue_paused", { p_queue: r.queue, p_paused: !r.paused }), r.paused ? `${r.queue} resumed.` : `${r.queue} paused.`, reload)}>
                {r.paused ? "Resume" : "Pause"}
              </button>
            ) },
          ]} />
        </LoadState>
      </Card>
      <Card title="Schedules">
        <LoadState loading={scheduled.loading} error={scheduled.error}>
          <Table rows={scheduled.data} rowKey={(r) => r.name} columns={[
            { header: "Schedule", render: (r) => <div><span className="font-medium">{r.name}</span><p className="text-xs text-slate-500">{r.job_type} → {r.queue}</p></div> },
            { header: "Every (min)", render: (r) => canEdit ? (
              <input type="number" min="5" className="input w-24 py-1" defaultValue={r.interval_minutes} aria-label={`Interval for ${r.name}`}
                onBlur={(e) => {
                  const minutes = Number(e.target.value);
                  if (minutes !== r.interval_minutes && minutes >= 5) void action.run(() => rpc("admin_update_scheduled_job", { p_name: r.name, p_enabled: r.enabled, p_interval_minutes: minutes }), `${r.name} now runs every ${minutes} minutes.`, scheduled.reload);
                }} />
            ) : r.interval_minutes },
            { header: "Next", render: (r) => <span className="text-xs">{formatDateTime(r.next_run_at)}</span> },
            { header: "On", render: (r) => (
              <input type="checkbox" checked={r.enabled} disabled={!canEdit || action.busy} aria-label={`Enable ${r.name}`}
                onChange={(e) => void action.run(() => rpc("admin_update_scheduled_job", { p_name: r.name, p_enabled: e.target.checked, p_interval_minutes: r.interval_minutes }), undefined, scheduled.reload)} />
            ) },
          ]} />
        </LoadState>
      </Card>
    </div>
  );
}

function JobsCard({ canEdit }: { canEdit: boolean }) {
  const [status, setStatus] = useState("dead");
  const [open, setOpen] = useState<string | null>(null);
  const jobs = useLoad(`jobs:${status}`, () => rpc<Job[]>("admin_recent_jobs", { p_status: status || null, p_limit: 100 }));
  const action = useAction();
  const selected = jobs.data?.find((j) => j.id === open);

  return (
    <Card title="Jobs" actions={
      <select className="input w-40 py-1" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Job status">
        {["dead", "queued", "running", "succeeded", "cancelled", ""].map((s) => <option key={s} value={s}>{s || "All"}</option>)}
      </select>
    }>
      <ActionStatus action={action} />
      <LoadState loading={jobs.loading} error={jobs.error}>
        <Table rows={jobs.data} rowKey={(r) => r.id} onRowClick={(r) => setOpen(open === r.id ? null : r.id)} selectedKey={open} columns={[
          { header: "Type", render: (r) => <code className="text-xs">{r.job_type}</code> },
          { header: "Queue", render: (r) => r.queue },
          { header: "Status", render: (r) => <StatusBadge status={r.status} /> },
          { header: "Attempts", render: (r) => `${r.attempt_count}/${r.max_attempts}` },
          { header: "Error", render: (r) => <span className="line-clamp-2 text-xs text-red-700">{r.error ?? ""}</span> },
          { header: "Created", render: (r) => <span className="text-xs">{formatDateTime(r.created_at)}</span> },
          { header: "", render: (r) => canEdit && (
            <span className="flex gap-1" onClick={(e) => e.stopPropagation()}>
              {["dead", "cancelled"].includes(r.status) && <button className="btn-secondary py-1 text-xs" disabled={action.busy} onClick={() => action.run(() => rpc("admin_retry_job", { p_job_id: r.id }), "Job re-queued.", jobs.reload)}>Retry</button>}
              {r.status === "queued" && <button className="btn-secondary py-1 text-xs" disabled={action.busy} onClick={() => action.run(() => rpc("admin_cancel_job", { p_job_id: r.id }), "Job cancelled.", jobs.reload)}>Cancel</button>}
            </span>
          ) },
        ]} />
        {selected && <div className="mt-3 space-y-2"><Json value={selected.payload} />{selected.error && <pre className="whitespace-pre-wrap text-xs text-red-700">{selected.error}</pre>}</div>}
      </LoadState>
    </Card>
  );
}

function CategoriesCard({ canEdit }: { canEdit: boolean }) {
  const categories = useLoad("categories", () => q<Category[]>(supabase.from("categories").select("id, name, slug, description, risk_class, status").order("sort_order").order("name")));
  const action = useAction();

  function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const v = Object.fromEntries(new FormData(form)) as Record<string, string>;
    void action.run(async () => {
      await q(supabase.from("categories").insert({ name: v.name, slug: v.slug || slugify(v.name ?? ""), description: v.description || null, risk_class: v.risk_class }));
      form.reset();
    }, "Category created as a draft. It is published with its first article.", categories.reload);
  }

  const update = (id: string, patch: Partial<Category>) => action.run(() => q(supabase.from("categories").update(patch).eq("id", id)), "Category updated.", categories.reload);

  return (
    <Card title="Categories">
      <ActionStatus action={action} />
      <LoadState loading={categories.loading} error={categories.error}>
        <Table rows={categories.data} rowKey={(r) => r.id} columns={[
          { header: "Name", render: (r) => <div><span className="font-medium">{r.name}</span><p className="text-xs text-slate-500">/{r.slug}/</p></div> },
          { header: "Risk", render: (r) => canEdit ? (
            <select className="input w-32 py-1" value={r.risk_class} onChange={(e) => void update(r.id, { risk_class: e.target.value })} aria-label={`Risk class of ${r.name}`}>
              {["standard", "sensitive", "regulated", "restricted"].map((c) => <option key={c}>{c}</option>)}
            </select>
          ) : r.risk_class },
          { header: "Status", render: (r) => <StatusBadge status={r.status} /> },
          { header: "", render: (r) => canEdit && (
            <button className="btn-secondary py-1 text-xs" disabled={action.busy} onClick={() => void update(r.id, { status: r.status === "published" ? "draft" : "published" })}>
              {r.status === "published" ? "Hide" : "Publish"}
            </button>
          ) },
        ]} />
      </LoadState>
      {canEdit && (
        <form className="mt-4 grid gap-3 border-t border-slate-100 pt-4 sm:grid-cols-4" onSubmit={create}>
          <Field label="Name"><input name="name" className="input" required minLength={2} /></Field>
          <Field label="Slug" hint="Optional"><input name="slug" className="input" pattern="[a-z0-9]+(-[a-z0-9]+)*" /></Field>
          <Field label="Risk class">
            <select name="risk_class" className="input">{["standard", "sensitive", "regulated", "restricted"].map((c) => <option key={c}>{c}</option>)}</select>
          </Field>
          <Field label="Description"><input name="description" className="input" /></Field>
          <div><button className="btn-primary" disabled={action.busy}>Add category</button></div>
        </form>
      )}
      <p className="mt-3 text-xs text-slate-500">Regulated categories need higher research confidence; restricted categories are never auto-published.</p>
    </Card>
  );
}
