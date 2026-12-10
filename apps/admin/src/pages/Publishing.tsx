import { formatDateTime } from "@aip/shared";
import { Card, LoadState, Page, StatusBadge, Table } from "../components/ui";
import { useLoad } from "../lib/hooks";
import { publicSiteUrl, q, rpc, supabase } from "../lib/supabase";

interface PubJob { id: string; status: string; reason: string | null; requested_by: string; created_at: string; completed_at: string | null; articles: { title: string } | null }
interface PubEvent { id: number; event: string; detail: Record<string, unknown>; created_at: string; articles: { title: string } | null }
interface Page_ { id: string; path: string; published_version: number; published_at: string; unpublished_at: string | null; articles: { title: string } | null }
interface QueueRow { queue: string; priority: number; paused: boolean; queued: number; running: number; dead: number; succeeded_24h: number }

const who = (s: string) => (s.startsWith("user:") ? "staff" : s);

export function Publishing() {
  const jobs = useLoad("pubjobs", () => q<PubJob[]>(supabase.from("publishing_jobs").select("id, status, reason, requested_by, created_at, completed_at, articles(title)").order("created_at", { ascending: false }).limit(50)));
  const events = useLoad("pubevents", () => q<PubEvent[]>(supabase.from("publication_events").select("id, event, detail, created_at, articles(title)").order("created_at", { ascending: false }).limit(50)));
  const pages = useLoad("pages", () => q<Page_[]>(supabase.from("published_pages").select("id, path, published_version, published_at, unpublished_at, articles(title)").order("published_at", { ascending: false }).limit(200)));
  const queues = useLoad("queues", () => rpc<QueueRow[]>("admin_job_queue_summary"));
  const reload = () => { jobs.reload(); events.reload(); pages.reload(); queues.reload(); };

  return (
    <Page title="Publishing" description="Publication requests, the controller's decisions and live pages. After each change the static site is rebuilt by GitHub Actions." actions={<button className="btn-secondary" onClick={reload}>Refresh</button>}>
      <Card title="Queues">
        <LoadState loading={queues.loading} error={queues.error}>
          <Table rows={queues.data?.filter((r) => ["publishing", "emergency", "editorial"].includes(r.queue))} rowKey={(r) => r.queue} columns={[
            { header: "Queue", render: (r) => r.queue },
            { header: "Queued", render: (r) => r.queued },
            { header: "Running", render: (r) => r.running },
            { header: "Dead", render: (r) => r.dead },
            { header: "Done (24h)", render: (r) => r.succeeded_24h },
            { header: "Paused", render: (r) => (r.paused ? <StatusBadge status="paused" /> : "no") },
          ]} />
        </LoadState>
      </Card>
      <div className="grid gap-6 xl:grid-cols-2">
        <Card title="Publication requests">
          <LoadState loading={jobs.loading} error={jobs.error}>
            <Table rows={jobs.data} rowKey={(r) => r.id} columns={[
              { header: "Article", render: (r) => r.articles?.title ?? "–" },
              { header: "Status", render: (r) => <StatusBadge status={r.status} /> },
              { header: "Reason", render: (r) => <span className="text-xs">{r.reason ?? ""}</span> },
              { header: "By", render: (r) => who(r.requested_by) },
              { header: "When", render: (r) => <span className="text-xs">{formatDateTime(r.created_at)}</span> },
            ]} />
          </LoadState>
        </Card>
        <Card title="Controller events">
          <LoadState loading={events.loading} error={events.error}>
            <Table rows={events.data} rowKey={(r) => String(r.id)} columns={[
              { header: "Event", render: (r) => <StatusBadge status={r.event === "blocked" ? "blocked" : r.event === "unpublished" ? "archived" : "published"} /> },
              { header: "Article", render: (r) => r.articles?.title ?? "–" },
              { header: "Detail", render: (r) => <span className="text-xs">{String(r.detail.reason ?? r.detail.path ?? "")}</span> },
              { header: "When", render: (r) => <span className="text-xs">{formatDateTime(r.created_at)}</span> },
            ]} />
          </LoadState>
        </Card>
      </div>
      <Card title="Pages">
        <LoadState loading={pages.loading} error={pages.error}>
          <Table rows={pages.data} rowKey={(r) => r.id} columns={[
            { header: "Path", render: (r) => publicSiteUrl && !r.unpublished_at ? <a className="text-brand-700 hover:underline" href={`${publicSiteUrl}${r.path}`} target="_blank" rel="noopener">{r.path}</a> : r.path },
            { header: "Article", render: (r) => r.articles?.title ?? "–" },
            { header: "Version", render: (r) => `v${r.published_version}` },
            { header: "State", render: (r) => <StatusBadge status={r.unpublished_at ? "archived" : "published"} /> },
            { header: "Published", render: (r) => <span className="text-xs">{formatDateTime(r.published_at)}</span> },
          ]} />
        </LoadState>
      </Card>
    </Page>
  );
}
