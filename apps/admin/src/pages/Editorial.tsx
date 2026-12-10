import { useState, type FormEvent } from "react";
import { articlePath, formatDateTime, renderMarkdown, SECTIONS } from "@aip/shared";
import { ActionStatus, Badge, Card, Field, LoadState, Page, StatusBadge, Table } from "../components/ui";
import { useAuth } from "../lib/auth";
import { useAction, useLoad } from "../lib/hooks";
import { publicSiteUrl, q, rpc, supabase } from "../lib/supabase";

interface Article {
  id: string; type: string; title: string; slug: string; excerpt: string | null; body_md: string; status: string;
  quality_status: string; quality_checked_version: number | null; current_version: number; revision_count: number; updated_at: string;
}
interface Check { id: string; check_key: string; passed: boolean; severity: string; message: string }
interface Source { id: string; position: number; url: string; title: string | null; evidence: { status: string; source_provider: string } | null }

const DISCLOSURE = "> This page contains affiliate links; we may earn a commission if you buy through them.";
const slugify = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80);

export function Editorial() {
  const { isEditor } = useAuth();
  const [status, setStatus] = useState("in_review");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const articles = useLoad(`articles:${status}`, () => {
    let query = supabase.from("articles")
      .select("id, type, title, slug, excerpt, body_md, status, quality_status, quality_checked_version, current_version, revision_count, updated_at")
      .order("updated_at", { ascending: false }).limit(200);
    if (status) query = query.eq("status", status);
    return q<Article[]>(query);
  });
  const selected = articles.data?.find((a) => a.id === selectedId) ?? null;
  const action = useAction();

  function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const v = Object.fromEntries(new FormData(form)) as Record<string, string>;
    void action.run(async () => {
      const [row] = await q<Array<{ id: string }>>(supabase.from("articles").insert({
        type: v.type, title: v.title, slug: slugify(v.title ?? ""), body_md: `${DISCLOSURE}\n\n`, status: "draft",
      }).select("id"));
      form.reset();
      setStatus("draft");
      if (row) setSelectedId(row.id);
    }, "Draft created.", articles.reload);
  }

  return (
    <Page title="Editorial" description="Review agent drafts, edit them, run the quality check and request publication. Publishing itself is done by the publication controller after it re-checks every rule.">
      <div className="flex flex-wrap items-center gap-2">
        <select className="input w-48" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">
          {["in_review", "approved", "draft", "rejected", "published", "archived", ""].map((s) => <option key={s} value={s}>{s ? s.replace("_", " ") : "All"}</option>)}
        </select>
        <button className="btn-secondary" onClick={articles.reload}>Refresh</button>
      </div>
      <ActionStatus action={action} />
      <div className="grid gap-6 xl:grid-cols-[2fr_3fr]">
        <div className="space-y-6">
          <Card>
            <LoadState loading={articles.loading} error={articles.error}>
              <Table rows={articles.data} rowKey={(r) => r.id} selectedKey={selectedId} onRowClick={(r) => setSelectedId(r.id)} columns={[
                { header: "Title", render: (r) => <span className="font-medium">{r.title}</span> },
                { header: "Type", render: (r) => r.type },
                { header: "Status", render: (r) => <StatusBadge status={r.status} /> },
                { header: "Quality", render: (r) => <StatusBadge status={r.quality_status} /> },
                { header: "Version", render: (r) => `v${r.current_version}` },
              ]} />
            </LoadState>
          </Card>
          {isEditor && (
            <Card title="New article">
              <form className="space-y-3" onSubmit={create}>
                <Field label="Title"><input name="title" className="input" required minLength={5} /></Field>
                <Field label="Type">
                  <select name="type" className="input">{SECTIONS.map((s) => <option key={s.type} value={s.type}>{s.label.replace(/s$/, "")}</option>)}</select>
                </Field>
                <button className="btn-primary">Create draft</button>
                <p className="text-xs text-slate-500">Articles must cite verified evidence to pass the quality check. Link products and sources in the database before requesting publication.</p>
              </form>
            </Card>
          )}
        </div>
        {selected && <ArticleEditor key={`${selected.id}:${selected.current_version}`} article={selected} canEdit={isEditor} onChanged={articles.reload} />}
      </div>
    </Page>
  );
}

function ArticleEditor({ article, canEdit, onChanged }: { article: Article; canEdit: boolean; onChanged: () => void }) {
  const { isAdmin, session } = useAuth();
  const [title, setTitle] = useState(article.title);
  const [excerpt, setExcerpt] = useState(article.excerpt ?? "");
  const [body, setBody] = useState(article.body_md);
  const [preview, setPreview] = useState(false);
  const checks = useLoad(`checks:${article.id}:${article.current_version}`, () =>
    q<Check[]>(supabase.from("article_checks").select("id, check_key, passed, severity, message").eq("article_id", article.id).eq("article_version", article.current_version).order("passed")));
  const sources = useLoad(`sources:${article.id}`, () =>
    q<Source[]>(supabase.from("article_sources").select("id, position, url, title, evidence(status, source_provider)").eq("article_id", article.id).order("position")));
  const action = useAction();
  const live = article.status === "published";
  const dirty = title !== article.title || body !== article.body_md || excerpt !== (article.excerpt ?? "");

  const save = () => action.run(async () => {
    const version = article.current_version + 1;
    await q(supabase.from("articles").update({ title, excerpt: excerpt || null, body_md: body, current_version: version }).eq("id", article.id));
    await q(supabase.from("article_versions").insert({ article_id: article.id, version, title, body_md: body, created_by: `user:${session?.user.id ?? "unknown"}` }));
  }, "Saved as a new version. Run the quality check before publishing.", onChanged);

  const check = () => action.run(async () => {
    if (["draft", "rejected"].includes(article.status)) await q(supabase.from("articles").update({ status: "in_review" }).eq("id", article.id));
    await rpc("admin_enqueue", { p_job_type: "quality.check", p_payload: { article_id: article.id } });
  }, "Quality check queued.", onChanged);

  return (
    <Card
      title={<span className="flex items-center gap-2">{article.title} <StatusBadge status={article.status} /></span>}
      actions={live && publicSiteUrl && <a className="btn-secondary" href={`${publicSiteUrl}${articlePath(article.type, article.slug)}`} target="_blank" rel="noopener">View live</a>}
    >
      <div className="space-y-4">
        <ActionStatus action={action} />
        {live && <p className="text-sm text-slate-600">Live articles cannot be edited in place. Unpublish first (admins), then edit and republish.</p>}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Title"><input className="input" value={title} onChange={(e) => setTitle(e.target.value)} disabled={!canEdit || live} /></Field>
          <Field label="Excerpt"><input className="input" value={excerpt} onChange={(e) => setExcerpt(e.target.value)} disabled={!canEdit || live} /></Field>
        </div>
        <div className="flex gap-2 text-sm">
          <button className={preview ? "btn-secondary" : "btn-primary"} onClick={() => setPreview(false)}>Markdown</button>
          <button className={preview ? "btn-primary" : "btn-secondary"} onClick={() => setPreview(true)}>Preview</button>
        </div>
        {preview
          ? <div className="prose prose-sm prose-slate max-w-none rounded-md border border-slate-200 p-4" dangerouslySetInnerHTML={{ __html: renderMarkdown(body) }} />
          : <textarea className="input min-h-96 font-mono text-xs" value={body} onChange={(e) => setBody(e.target.value)} disabled={!canEdit || live} aria-label="Article body (Markdown)" />}
        {canEdit && (
          <div className="flex flex-wrap gap-2">
            {!live && <button className="btn-primary" disabled={!dirty || action.busy} onClick={() => void save()}>Save new version</button>}
            {!live && <button className="btn-secondary" disabled={dirty || action.busy} onClick={() => void check()}>Run quality check</button>}
            {article.status === "approved" && article.quality_status === "passed" && (
              <button className="btn-primary" disabled={action.busy} onClick={() => action.run(() => rpc("admin_request_publish", { p_article_id: article.id }), "Publication requested. The controller re-checks every rule before publishing.", onChanged)}>
                Request publication
              </button>
            )}
            {live && isAdmin && (
              <button className="btn-danger" disabled={action.busy} onClick={() => {
                const reason = prompt("Why is this article being unpublished?");
                if (reason && reason.trim().length > 2) void action.run(() => rpc("admin_request_unpublish", { p_article_id: article.id, p_reason: reason.trim() }), "Unpublish queued on the emergency queue.", onChanged);
              }}>Unpublish</button>
            )}
          </div>
        )}
        <div>
          <h3 className="text-sm font-semibold text-slate-900">Quality checks for v{article.current_version}</h3>
          <LoadState loading={checks.loading} error={checks.error}>
            {checks.data?.length ? (
              <ul className="mt-2 space-y-1 text-sm">
                {checks.data.map((c) => (
                  <li key={c.id} className="flex gap-2">
                    <Badge tone={c.passed ? "green" : c.severity === "block" ? "red" : "amber"}>{c.passed ? "pass" : c.severity}</Badge>
                    <code className="text-xs">{c.check_key}</code>
                    <span className="text-slate-600">{c.message}</span>
                  </li>
                ))}
              </ul>
            ) : <p className="mt-1 text-sm text-slate-500">Not checked yet.</p>}
          </LoadState>
        </div>
        <div>
          <h3 className="text-sm font-semibold text-slate-900">Sources</h3>
          <LoadState loading={sources.loading} error={sources.error}>
            <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm">
              {sources.data?.map((s) => (
                <li key={s.id}>
                  <a href={s.url} target="_blank" rel="noopener noreferrer" className="text-brand-700 hover:underline">{s.title ?? s.url}</a>{" "}
                  <StatusBadge status={s.evidence?.status ?? "not evidence"} />
                  {s.evidence?.source_provider === "mock" && <span className="ml-1 text-xs text-amber-700">mock</span>}
                </li>
              ))}
            </ol>
            {sources.data?.length === 0 && <p className="text-sm text-slate-500">No sources linked.</p>}
          </LoadState>
        </div>
        <p className="text-xs text-slate-500">Updated {formatDateTime(article.updated_at)} · {article.revision_count} automatic revision(s)</p>
      </div>
    </Card>
  );
}
