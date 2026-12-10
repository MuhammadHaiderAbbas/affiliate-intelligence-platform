import { useState } from "react";
import { formatDateTime } from "@aip/shared";
import { ActionStatus, Badge, Card, LoadState, Page, Stat, StatusBadge, Table } from "../components/ui";
import { useAction, useLoad } from "../lib/hooks";
import { publicSiteUrl, q, rpc, supabase } from "../lib/supabase";

interface Scores { accuracy: number; helpfulness: number; originality: number; readability: number; seo: number; monetisation: number }
interface Run {
  id: string; slot_date: string; slot: string; status: string; attempts: number; topic: string | null; error: string | null;
  review_scores: Scores | null; rejected_topics: Array<{ title: string; reason: string }>; calls: number | null;
  tokens_in: number | null; tokens_out: number | null; run_url: string | null; model: string | null; started_at: string;
  articles: { title: string } | null;
}
interface AiArticle {
  id: string; type: string; title: string; slug: string; status: string; primary_keyword: string | null; tags: string[];
  created_at: string; published_at: string | null; ai_model: string | null;
  ai_review: { summary?: string; scores?: Scores; verdict?: string } | null;
  faq: Array<{ question: string; answer: string }>;
}
interface Check { check_key: string; passed: boolean; severity: string; message: string }

const SECTION: Record<string, string> = { insight: "articles", guide: "guides" };
const pathOf = (a: AiArticle) => `/${SECTION[a.type] ?? "articles"}/${a.slug}/`;
const scoreText = (s: Scores | null | undefined) =>
  s ? `Acc ${s.accuracy} · Help ${s.helpfulness} · Orig ${s.originality} · Read ${s.readability} · SEO ${s.seo} · Money ${s.monetisation}` : "–";

export function AiArticles() {
  const runs = useLoad("ai-runs", () => q<Run[]>(supabase.from("article_generation_runs")
    .select("id, slot_date, slot, status, attempts, topic, error, review_scores, rejected_topics, calls, tokens_in, tokens_out, run_url, model, started_at, articles(title)")
    .order("started_at", { ascending: false }).limit(60)));
  const articles = useLoad("ai-articles", () => q<AiArticle[]>(supabase.from("articles")
    .select("id, type, title, slug, status, primary_keyword, tags, created_at, published_at, ai_model, ai_review, faq")
    .eq("origin", "ai").order("created_at", { ascending: false }).limit(200)));
  const [selected, setSelected] = useState<AiArticle | null>(null);
  const checks = useLoad(`ai-checks-${selected?.id ?? "none"}`, () => selected
    ? q<Check[]>(supabase.from("article_checks").select("check_key, passed, severity, message").eq("article_id", selected.id).order("created_at"))
    : Promise.resolve([] as Check[]));
  const action = useAction();
  const reload = () => { runs.reload(); articles.reload(); };

  const [now] = useState(() => Date.now());
  const weekAgo = now - 7 * 86400_000;
  const published7d = articles.data?.filter((a) => a.published_at && Date.parse(a.published_at) > weekAgo).length ?? 0;
  const waiting = articles.data?.filter((a) => a.status === "approved").length ?? 0;
  const month = runs.data?.filter((r) => Date.parse(r.started_at) > now - 30 * 86400_000) ?? [];
  const tokensIn = month.reduce((n, r) => n + (r.tokens_in ?? 0), 0);
  const tokensOut = month.reduce((n, r) => n + (r.tokens_out ?? 0), 0);
  const failed = month.filter((r) => r.status === "failed").length;

  const publish = (a: AiArticle) => void action.run(() => rpc("admin_publish_ai_article", { p_article_id: a.id }),
    `Published "${a.title}". It appears on the site after the next rebuild (within 6 hours, or run the deploy workflow).`, reload);
  const unpublish = (a: AiArticle) => {
    const reason = window.prompt(`Why take "${a.title}" offline?`);
    if (reason) void action.run(() => rpc("admin_unpublish_ai_article", { p_article_id: a.id, p_reason: reason }),
      `Taken offline. The page disappears after the next site rebuild.`, reload);
  };

  return (
    <Page
      title="AI articles"
      description="Two articles a day, written with the Claude API, checked by code and reviewed by a separate AI editor before publishing: morning (from 08:00) and noon (from 12:00) UK time. Switch runs or auto-publishing off with articles.enabled and articles.autopublish on the Settings page."
      actions={<button className="btn-secondary" onClick={reload}>Refresh</button>}
    >
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Published, last 7 days" value={published7d} hint="Target: 14" />
        <Stat label="Waiting for approval" value={waiting} hint="Only when auto-publish is off" />
        <Stat label="Failed runs, 30 days" value={failed} hint="Each slot retries up to 4 times" />
        <Stat label="Claude tokens, 30 days" value={`${Math.round(tokensIn / 1000)}k in / ${Math.round(tokensOut / 1000)}k out`} />
      </div>
      <ActionStatus action={action} />

      <Card title="Articles">
        <LoadState loading={articles.loading} error={articles.error}>
          <Table rows={articles.data} rowKey={(a) => a.id} selectedKey={selected?.id ?? null} onRowClick={setSelected}
            empty="No AI articles yet. The first one is written at the next morning or noon slot." columns={[
              { header: "Title", render: (a) => publicSiteUrl && a.status === "published"
                ? <a className="text-brand-700 hover:underline" href={`${publicSiteUrl}${pathOf(a)}`} target="_blank" rel="noopener" onClick={(e) => e.stopPropagation()}>{a.title}</a>
                : a.title },
              { header: "Status", render: (a) => <StatusBadge status={a.status} /> },
              { header: "Keyword", render: (a) => <span className="text-xs">{a.primary_keyword ?? ""}</span> },
              { header: "Review", render: (a) => <span className="text-xs">{scoreText(a.ai_review?.scores)}</span> },
              { header: "Created", render: (a) => <span className="text-xs">{formatDateTime(a.created_at)}</span> },
              { header: "", render: (a) => (
                <div className="flex gap-2" onClick={(e) => e.stopPropagation()}>
                  {a.status === "approved" && <button className="btn-primary" disabled={action.busy} onClick={() => publish(a)}>Publish</button>}
                  {["published", "approved"].includes(a.status) && <button className="btn-secondary" disabled={action.busy} onClick={() => unpublish(a)}>Take offline</button>}
                </div>
              ) },
            ]} />
        </LoadState>
      </Card>

      {selected && (
        <Card title={`Review: ${selected.title}`} actions={<button className="btn-secondary" onClick={() => setSelected(null)}>Close</button>}>
          <div className="space-y-4 text-sm">
            <p><span className="font-medium">AI editor:</span> {selected.ai_review?.summary ?? "–"}</p>
            <p className="text-xs text-slate-500">Model {selected.ai_model ?? "–"} · Tags: {selected.tags.join(", ") || "–"}</p>
            <LoadState loading={checks.loading} error={checks.error}>
              <Table rows={checks.data} rowKey={(c) => c.check_key} columns={[
                { header: "Check", render: (c) => c.check_key },
                { header: "Result", render: (c) => <Badge tone={c.passed ? "green" : c.severity === "warn" ? "amber" : "red"}>{c.passed ? "passed" : c.severity === "warn" ? "warning" : "failed"}</Badge> },
                { header: "Detail", render: (c) => <span className="text-xs">{c.message}</span> },
              ]} />
            </LoadState>
            {selected.faq.length > 0 && (
              <div>
                <p className="font-medium">FAQ</p>
                <ul className="mt-1 list-disc pl-5 text-xs text-slate-600">{selected.faq.map((f) => <li key={f.question}>{f.question}</li>)}</ul>
              </div>
            )}
          </div>
        </Card>
      )}

      <Card title="Scheduled runs">
        <LoadState loading={runs.loading} error={runs.error}>
          <Table rows={runs.data} rowKey={(r) => r.id} empty="No runs yet." columns={[
            { header: "Slot", render: (r) => `${r.slot_date} ${r.slot}` },
            { header: "Status", render: (r) => <StatusBadge status={r.status === "held" ? "approved" : r.status} /> },
            { header: "Tries", render: (r) => r.attempts },
            { header: "Article / topic", render: (r) => <span className="text-xs">{r.articles?.title ?? r.topic ?? "–"}</span> },
            { header: "Detail", render: (r) => (
              <span className="text-xs">
                {r.error ?? ""}
                {r.rejected_topics.length > 0 && <span className="block text-slate-500">Skipped topics: {r.rejected_topics.map((t) => `${t.title} (${t.reason})`).join("; ")}</span>}
              </span>
            ) },
            { header: "Tokens", render: (r) => <span className="text-xs">{r.tokens_in != null ? `${Math.round(r.tokens_in / 1000)}k / ${Math.round((r.tokens_out ?? 0) / 1000)}k` : "–"}</span> },
            { header: "Log", render: (r) => r.run_url ? <a className="text-xs text-brand-700 hover:underline" href={r.run_url} target="_blank" rel="noopener">GitHub run</a> : "" },
          ]} />
        </LoadState>
      </Card>
    </Page>
  );
}
