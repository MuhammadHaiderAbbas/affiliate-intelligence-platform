import { formatDateTime, formatGbp, formatPence } from "@aip/shared";
import { ActionStatus, Card, LoadState, Page, Stat, StatusBadge, Table } from "../components/ui";
import { useAuth } from "../lib/auth";
import { useAction, useLoad } from "../lib/hooks";
import { invoke, q, rpc, supabase } from "../lib/supabase";

interface Overview {
  products_by_status: Record<string, number>;
  articles_by_status: Record<string, number>;
  jobs_by_status: Record<string, number>;
  clicks_7d: number;
  unique_visitors_7d: number;
  affiliate_commission_30d: number;
  stripe_revenue_30d_pence: number;
  active_subscriptions: number;
  ai_calls_today: number;
  search_queries_today: number;
  emergency_stop: boolean;
}
interface WorkerStatus { project_url: string | null; cron_installed: boolean; due_jobs: number; last_job_finished_at: string | null }
interface Health { provider: string; kind: string; status: string; consecutive_failures: number; last_success_at: string | null; last_error: string | null }

const sum = (o: Record<string, number> | undefined) => Object.values(o ?? {}).reduce((a, b) => a + b, 0);

export function Overview() {
  const { isAdmin } = useAuth();
  const overview = useLoad("overview", () => rpc<Overview>("admin_overview"));
  const worker = useLoad("worker", () => rpc<WorkerStatus>("admin_worker_status"));
  const health = useLoad("health", () => q<Health[]>(supabase.from("provider_health").select("*").order("provider")));
  const action = useAction();
  const o = overview.data;

  const setEmergency = (value: boolean) =>
    action.run(
      () => q(supabase.from("system_settings").update({ value }).eq("key", "emergency.stop")),
      value ? "Emergency stop is ON: only emergency jobs (such as unpublishing) will run." : "Emergency stop is off.",
      overview.reload,
    );

  return (
    <Page
      title="Overview"
      description="Health of the research pipeline, content and revenue."
      actions={isAdmin && (
        <>
          <button className="btn-secondary" disabled={action.busy} onClick={() => action.run(() => invoke("job-worker"), "Worker run finished.", () => { overview.reload(); worker.reload(); })}>
            Run worker now
          </button>
          {o && (o.emergency_stop
            ? <button className="btn-primary" disabled={action.busy} onClick={() => setEmergency(false)}>Release emergency stop</button>
            : <button className="btn-danger" disabled={action.busy} onClick={() => confirm("Stop all agent work except emergency jobs?") && setEmergency(true)}>Emergency stop</button>)}
        </>
      )}
    >
      <ActionStatus action={action} />
      {o?.emergency_stop && <p className="rounded-md border border-red-300 bg-red-50 px-4 py-3 text-sm font-semibold text-red-800">Emergency stop is active. Agents are paused; only emergency jobs run.</p>}
      <LoadState loading={overview.loading} error={overview.error}>
        {o && (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Stat label="Published articles" value={o.articles_by_status.published ?? 0} hint={`${sum(o.articles_by_status)} in total`} />
            <Stat label="Products" value={sum(o.products_by_status)} hint={`${o.products_by_status.published ?? 0} published, ${o.products_by_status.verified ?? 0} verified`} />
            <Stat label="Clicks (7 days)" value={o.clicks_7d} hint={`${o.unique_visitors_7d} unique visitors`} />
            <Stat label="Commission (30 days)" value={formatGbp(o.affiliate_commission_30d)} />
            <Stat label="Stripe revenue (30 days)" value={formatPence(o.stripe_revenue_30d_pence)} hint={`${o.active_subscriptions} active subscriptions`} />
            <Stat label="AI calls today" value={o.ai_calls_today} hint="Real providers only; mock calls are free" />
            <Stat label="Search queries today" value={o.search_queries_today} />
            <Stat label="Jobs" value={`${o.jobs_by_status.queued ?? 0} queued`} hint={`${o.jobs_by_status.running ?? 0} running, ${o.jobs_by_status.dead ?? 0} dead`} />
          </div>
        )}
      </LoadState>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Job worker">
          <LoadState loading={worker.loading} error={worker.error}>
            {worker.data && (
              <dl className="grid grid-cols-2 gap-y-2 text-sm">
                <dt className="text-slate-500">Scheduler (pg_cron)</dt><dd>{worker.data.cron_installed ? "Installed" : "Not installed"}</dd>
                <dt className="text-slate-500">Worker URL</dt><dd className="break-all">{worker.data.project_url ?? "Not set yet (set on first function call)"}</dd>
                <dt className="text-slate-500">Jobs due now</dt><dd>{worker.data.due_jobs}</dd>
                <dt className="text-slate-500">Last job finished</dt><dd>{formatDateTime(worker.data.last_job_finished_at)}</dd>
              </dl>
            )}
          </LoadState>
        </Card>
        <Card title="Providers">
          <LoadState loading={health.loading} error={health.error}>
            <Table
              rows={health.data}
              rowKey={(r) => r.provider}
              empty="No provider calls recorded yet (mock providers are not tracked)."
              columns={[
                { header: "Provider", render: (r) => r.provider },
                { header: "Status", render: (r) => <StatusBadge status={r.status} /> },
                { header: "Last success", render: (r) => formatDateTime(r.last_success_at) },
                { header: "Last error", render: (r) => <span className="text-xs text-slate-500">{r.last_error ?? "–"}</span> },
              ]}
            />
          </LoadState>
        </Card>
      </div>
    </Page>
  );
}
