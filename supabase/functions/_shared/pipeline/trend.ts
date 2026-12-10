import { agentRole, requireEnabled, requireTool } from "../agents/registry.ts";
import { runAi } from "../agents/run-ai.ts";
import { wrapUntrusted } from "../core/sanitize.ts";
import { parseTrendOutput } from "../core/validate.ts";
import { PermanentError } from "../core/types.ts";
import { getSearchProvider } from "../search/providers.ts";
import { type JobHandler, searchAndRecord } from "./common.ts";

/** trend.scan: record rising product types for a category as demand signals. */
export const trendScan: JobHandler = async ({ sql, job }) => {
  const categoryId = typeof job.payload.category_id === "string" ? job.payload.category_id : null;
  const [category] = categoryId
    ? await sql<{ id: string; name: string }[]>`select id, name from public.categories where id = ${categoryId}`
    : [];
  const topic = category?.name ?? (typeof job.payload.query === "string" ? job.payload.query.slice(0, 120) : null);
  if (!topic) throw new PermanentError("trend.scan needs a category_id or a query.");

  const role = await agentRole(sql, "trend");
  requireEnabled(role);
  requireTool(role, "search.web");
  const search = getSearchProvider();
  const query = `${topic} trends ${new Date().getUTCFullYear()} uk`;
  const { results } = await searchAndRecord(sql, search, query, 8, { purpose: "trend" });
  const { value: keywords } = await runAi(sql, {
    task: "trend.extract_keywords",
    prompt: [
      `Topic: ${topic}`,
      "Search results:",
      ...results.map((r) => wrapUntrusted(`r${r.rank}`, { title: r.title, snippet: r.snippet })),
    ].join("\n\n"),
    context: { query: topic, results },
    jobId: job.id,
    parse: parseTrendOutput,
  });
  for (const k of keywords) {
    await sql`insert into public.demand_signals (category_id, keyword, source, strength)
              values (${category?.id ?? null}, ${k.keyword}, ${`trend:${search.name}`}, ${k.strength})`;
  }
  return { keywords: keywords.length };
};
