import { agentRole, requireEnabled, requireTool } from "../agents/registry.ts";
import { runAi } from "../agents/run-ai.ts";
import { registrableDomain } from "../core/domains.ts";
import { wrapUntrusted } from "../core/sanitize.ts";
import { parseVerificationOutput } from "../core/validate.ts";
import { PermanentError } from "../core/types.ts";
import { enqueue } from "../queue.ts";
import { fullName, type JobHandler, loadProduct, payloadString } from "./common.ts";

interface EvidenceRow {
  id: string;
  claim: string;
  excerpt: string | null;
  source_url: string;
  source_title: string | null;
}

/** Minimum share of claims that must be supported before a product counts as verified. */
const MIN_CONFIDENCE = 0.5;

/** verification.verify: check identity and claims against the collected evidence. */
export const verificationVerify: JobHandler = async ({ sql, job }) => {
  const product = await loadProduct(sql, payloadString(job, "product_id"));
  const reportId = payloadString(job, "research_report_id");
  const [report] = await sql<{ id: string; status: string }[]>`
    select id, status from public.research_reports where id = ${reportId} and product_id = ${product.id}`;
  if (!report) throw new PermanentError(`Research report ${reportId} not found for product ${product.id}.`);
  if (report.status !== "draft") return { skipped: `report is ${report.status}` };

  const role = await agentRole(sql, "verification");
  requireEnabled(role);
  requireTool(role, "evidence.read");

  const evidence = await sql<EvidenceRow[]>`
    select id, claim, excerpt, source_url, source_title from public.evidence
    where research_report_id = ${report.id} order by created_at`;
  if (evidence.length === 0) throw new PermanentError("Report has no evidence to verify.");

  const prompt = [
    `Product under review: ${fullName(product)}`,
    "Evidence items (cite their ids exactly):",
    ...evidence.map((e) =>
      wrapUntrusted(e.id, { claim: e.claim, excerpt: e.excerpt, source: e.source_url, title: e.source_title })
    ),
  ].join("\n\n");

  const { value: result } = await runAi(sql, {
    task: "verification.verify_claims",
    prompt,
    context: {
      product: { brand: product.brand, name: product.name },
      evidence: evidence.map((e) => ({ id: e.id, claim: e.claim })),
    },
    jobId: job.id,
    parse: (raw) => parseVerificationOutput(raw, new Set(evidence.map((e) => e.id))),
  });

  // Deterministic decisions from here on: the model's output is only an input.
  const supportedIds = new Set(result.verified_claims.flatMap((c) => c.evidence_ids));
  const totalClaims = result.verified_claims.length + result.unsupported_claims.length;
  const confidence = totalClaims === 0 ? 0 : Math.round((result.verified_claims.length / totalClaims) * 1000) / 1000;
  const supportedDomains = new Set(
    evidence.filter((e) => supportedIds.has(e.id)).map((e) => registrableDomain(e.source_url)).filter(Boolean),
  ).size;
  const verified = result.product_identity.confirmed && result.verified_claims.length > 0 && confidence >= MIN_CONFIDENCE;
  const reason = !result.product_identity.confirmed
    ? "Product identity could not be confirmed from the evidence."
    : result.verified_claims.length === 0
    ? "No claims were supported by evidence."
    : confidence < MIN_CONFIDENCE
    ? `Too few claims supported (confidence ${confidence}).`
    : null;

  const sourceNumber = new Map(evidence.map((e, i) => [e.id, i + 1]));
  const bodyMd = [
    `# ${fullName(product)}: research report`,
    `Confidence: ${Math.round(confidence * 100)}% of claims supported by ${supportedDomains} independent source domain(s).`,
    "## Verified claims",
    ...(result.verified_claims.length
      ? result.verified_claims.map((c) =>
        `- ${c.claim} (source ${c.evidence_ids.map((id) => sourceNumber.get(id)).join(", source ")})`
      )
      : ["- None."]),
    "## Claims we could not verify",
    ...(result.unsupported_claims.length ? result.unsupported_claims.map((c) => `- ${c.claim}: ${c.reason}`) : ["- None."]),
    "## Sources",
    ...evidence.map((e, i) => `${i + 1}. ${e.source_title ?? e.source_url} (${e.source_url})`),
  ].join("\n\n");

  await sql.begin(async (tx) => {
    for (const e of evidence) {
      await tx`update public.evidence set status = ${supportedIds.has(e.id) ? "supported" : "unsupported"}
               where id = ${e.id}`;
    }
    await tx`
      update public.research_reports
         set status = 'complete', confidence = ${confidence},
             verification = ${tx.json(result as never)},
             summary = ${`${result.verified_claims.length} verified and ${result.unsupported_claims.length} unverified claim(s).`},
             body_md = ${bodyMd}
       where id = ${report.id}`;
    if (verified) {
      await tx`
        update public.products
           set verification_status = 'verified', last_verified_at = now(), status_reason = null,
               status = case when status in ('candidate', 'researching') then 'verified' else status end
         where id = ${product.id}`;
    } else {
      await tx`
        update public.products
           set verification_status = 'disputed', status_reason = ${reason},
               status = case when status = 'published' then status else 'rejected' end
         where id = ${product.id}`;
    }
  });

  if (verified) {
    await enqueue(sql, "affiliate", "scoring.score", { product_id: product.id }, `score:${report.id}`);
  }
  return { verified, confidence, supported_domains: supportedDomains, reason };
};
