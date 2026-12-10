import { agentRole, finishRun, logTask, requireEnabled, requireTool, startRun } from "../agents/registry.ts";
import { getSetting } from "../settings.ts";
import { isProbeAllowed, redirectTarget } from "../core/url-safety.ts";
import type { JobHandler } from "./common.ts";

const MAX_REDIRECTS = 5;

/**
 * Status code of a public https URL, or null when it cannot be reached.
 * Redirects are followed by hand so that every hop is checked: a public link
 * must not be able to bounce the checker to an internal address.
 */
async function probe(url: string): Promise<number | null> {
  const attempt = (target: string, method: "HEAD" | "GET") =>
    fetch(target, {
      method,
      redirect: "manual",
      headers: { "User-Agent": "AffiliateIntelligenceLinkChecker/1.0" },
      signal: AbortSignal.timeout(10_000),
    });
  try {
    let target = url;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      let response = await attempt(target, "HEAD");
      if ([403, 405, 501].includes(response.status)) {
        await response.body?.cancel();
        response = await attempt(target, "GET");
      }
      await response.body?.cancel();
      if (response.status < 300 || response.status >= 400) return response.status;
      const next = redirectTarget(response.headers.get("location"), target);
      if (!next || !isProbeAllowed(next)) return response.status;
      target = next;
    }
    return null;
  } catch {
    return null;
  }
}

/** monitoring.check_links: check tracked affiliate destinations, oldest first. */
export const monitoringCheckLinks: JobHandler = async ({ sql, job }) => {
  const role = await agentRole(sql, "monitoring");
  requireEnabled(role);
  requireTool(role, "links.check");
  const limit = await getSetting<number>(sql, "monitoring.links_per_run", 20);
  const runId = await startRun(sql, role, "monitoring.check_links", job.id, { limit });

  const links = await sql<{ id: string; slug: string; destination_url: string; status: string }[]>`
    select id, slug, destination_url, status from public.affiliate_links
    where status <> 'disabled' order by last_checked_at nulls first limit ${limit}`;
  let broken = 0;
  for (const link of links) {
    if (!isProbeAllowed(link.destination_url)) {
      await sql`update public.affiliate_links set status = 'broken', last_checked_at = now(), last_status_code = null
                where id = ${link.id}`;
      await logTask(sql, runId, "link.refused", { slug: link.slug }, "failed");
      broken++;
      continue;
    }
    const code = await probe(link.destination_url);
    // 404/410 are definitive. Other failures (timeouts, 5xx, bot blocks) keep the
    // current status so a flaky merchant does not hide links.
    const status = code === 404 || code === 410 ? "broken" : code !== null && code < 400 ? "active" : link.status;
    if (status === "broken") broken++;
    await sql`update public.affiliate_links set status = ${status}, last_checked_at = now(), last_status_code = ${code}
              where id = ${link.id}`;
    if (status !== link.status) await logTask(sql, runId, "link.status_changed", { slug: link.slug, from: link.status, to: status, code });
  }
  await finishRun(sql, runId, { ok: true, output: { checked: links.length, broken } });
  return { checked: links.length, broken };
};
