// Supabase access with the service role key (GitHub Actions secret only; never
// shipped to a browser). Reads the catalogue and writes articles and runs.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Slot } from "./slot.ts";
import type { ArticleDraft, CheckResult, ExistingArticle, ProductFacts, Review, SiteContext } from "./types.ts";

type Row = Record<string, unknown>;
const one = <T>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? (v[0] ?? null) : (v ?? null));
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v : null);

export function connect(url: string, serviceRoleKey: string): SupabaseClient {
  return createClient(url, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
}

async function must<T>(p: PromiseLike<{ data: T | null; error: { message: string } | null }>, what: string): Promise<T> {
  const { data, error } = await p;
  if (error) throw new Error(`${what}: ${error.message}`);
  return data as T;
}

export async function getSetting<T>(sb: SupabaseClient, key: string, fallback: T): Promise<T> {
  const { data } = await sb.from("system_settings").select("value").eq("key", key).maybeSingle();
  return data ? (data.value as T) : fallback;
}

const PRODUCT_BASE = "id, slug, name, brand, summary, description, image_url, categories(name, slug), product_offers(price, currency, status, merchants(name), affiliate_links(slug, status))";
// Columns added by the product import; used when present.
const PRODUCT_EXTRA = ", specs, features";

export async function loadContext(sb: SupabaseClient): Promise<SiteContext> {
  const select = (columns: string) =>
    sb.from("products").select(columns).eq("status", "published").limit(500) as unknown as PromiseLike<{ data: Row[] | null; error: { message: string } | null }>;
  let res = await select(PRODUCT_BASE + PRODUCT_EXTRA);
  if (res.error) res = await select(PRODUCT_BASE);
  if (res.error) throw new Error(`Loading products: ${res.error.message}`);
  const products: ProductFacts[] = (res.data ?? []).map((p) => {
    const offers = ((p.product_offers as Row[] | null) ?? []).filter((o) => o.status !== "inactive");
    const priced = offers.filter((o) => o.price != null).sort((a, b) => Number(a.price) - Number(b.price));
    const category = one(p.categories as Row | Row[] | null);
    const specs = p.specs && typeof p.specs === "object" && !Array.isArray(p.specs)
      ? Object.fromEntries(Object.entries(p.specs as Row).map(([k, v]) => [k, String(v)]))
      : {};
    return {
      id: String(p.id),
      slug: String(p.slug),
      name: String(p.name),
      brand: str(p.brand),
      category: str(category?.name),
      categorySlug: str(category?.slug),
      summary: str(p.summary),
      description: str(p.description),
      features: Array.isArray(p.features) ? (p.features as unknown[]).map(String) : [],
      specs,
      imageUrl: str(p.image_url),
      priceFrom: priced[0] ? { amount: Number(priced[0].price), currency: String(priced[0].currency ?? "GBP") } : null,
      merchants: [...new Set(offers.map((o) => str(one(o.merchants as Row | Row[] | null)?.name)).filter((m): m is string => !!m))],
      hasAffiliateLink: offers.some((o) => ((o.affiliate_links as Row[] | null) ?? []).some((l) => l.status === "active")),
    };
  });
  const categories = (await must(sb.from("categories").select("name, slug, status"), "Loading categories") as Row[])
    .filter((c) => c.status === undefined || c.status === "published")
    .map((c) => ({ name: String(c.name), slug: String(c.slug) }));
  const articles = (await must(
    sb.from("articles").select("id, type, title, slug, topic_key, status, published_at").order("created_at", { ascending: false }).limit(2000),
    "Loading articles",
  ) as Row[]).map((a): ExistingArticle => ({
    id: String(a.id),
    type: String(a.type),
    title: String(a.title),
    slug: String(a.slug),
    topicKey: str(a.topic_key),
    status: String(a.status),
    publishedAt: str(a.published_at),
  }));
  return { products, categories, articles };
}

// --- Generation runs (idempotency per UK date and slot) -------------------------

export interface RunRow {
  id: string;
  status: string;
  attempts: number;
  started_at: string;
}

export const MAX_ATTEMPTS = 4;
const STALE_MINUTES = 50;

/**
 * Claims the slot for this run. Returns null (with a reason) when the slot is
 * already done, still running elsewhere or out of attempts.
 */
export async function claimRun(
  sb: SupabaseClient, date: string, slot: Slot, meta: { model: string; trigger: string; runUrl: string | null },
): Promise<{ run: RunRow } | { skip: string }> {
  if (slot !== "manual") {
    const existing = await must(
      sb.from("article_generation_runs").select("id, status, attempts, started_at").eq("slot_date", date).eq("slot", slot).maybeSingle(),
      "Reading run",
    ) as RunRow | null;
    if (existing) {
      if (existing.status === "published" || existing.status === "held") return { skip: `The ${slot} article for ${date} is already done.` };
      if (existing.status === "running" && Date.now() - Date.parse(existing.started_at) < STALE_MINUTES * 60_000) {
        return { skip: `The ${slot} run for ${date} is still in progress.` };
      }
      if (existing.attempts >= MAX_ATTEMPTS) return { skip: `The ${slot} run for ${date} has used all ${MAX_ATTEMPTS} attempts.` };
      // Compare-and-set on attempts, so two runners cannot both take over.
      const { data, error } = await sb.from("article_generation_runs")
        .update({ status: "running", attempts: existing.attempts + 1, started_at: new Date().toISOString(), finished_at: null, error: null,
          model: meta.model, trigger: meta.trigger, run_url: meta.runUrl })
        .eq("id", existing.id).eq("attempts", existing.attempts).select("id, status, attempts, started_at").maybeSingle();
      if (error) throw new Error(`Claiming run: ${error.message}`);
      return data ? { run: data as RunRow } : { skip: "Another runner claimed this slot." };
    }
  }
  const { data, error } = await sb.from("article_generation_runs")
    .insert({ slot_date: date, slot, status: "running", attempts: 1, model: meta.model, trigger: meta.trigger, run_url: meta.runUrl })
    .select("id, status, attempts, started_at").single();
  if (error) {
    if (error.code === "23505") return { skip: "Another runner claimed this slot." };
    throw new Error(`Creating run: ${error.message}`);
  }
  return { run: data as RunRow };
}

export async function updateRun(sb: SupabaseClient, id: string, patch: Row): Promise<void> {
  const { error } = await sb.from("article_generation_runs").update(patch).eq("id", id);
  if (error) console.error(`Could not update run ${id}: ${error.message}`);
}

// --- Saving the article ----------------------------------------------------------

export interface SaveInput {
  draft: ArticleDraft;
  type: string;
  slug: string;
  path: string;
  topicKey: string;
  primaryKeyword: string;
  products: ProductFacts[];
  coverImageUrl: string | null;
  review: Review;
  checks: CheckResult[];
  publish: boolean;
  model: string;
  readingMinutes: number;
  runId: string;
}

export async function slugTaken(sb: SupabaseClient, type: string, slug: string): Promise<boolean> {
  const { data } = await sb.from("articles").select("id").eq("type", type).eq("slug", slug).maybeSingle();
  return !!data;
}

/** Inserts the article and its related rows; removes it again if any step fails. */
export async function saveArticle(sb: SupabaseClient, input: SaveInput): Promise<string> {
  const { draft } = input;
  const now = new Date().toISOString();
  const article = await must(sb.from("articles").insert({
    type: input.type,
    title: draft.title,
    slug: input.slug,
    excerpt: draft.excerpt,
    body_md: draft.body_md,
    seo_title: draft.seo_title,
    seo_description: draft.seo_description,
    status: input.publish ? "published" : "approved",
    quality_status: "passed",
    quality_checked_version: 1,
    current_version: 1,
    author_label: "Editorial team",
    published_at: input.publish ? now : null,
    origin: "ai",
    topic_key: input.topicKey,
    primary_keyword: input.primaryKeyword,
    tags: draft.tags.map((t) => t.toLowerCase().trim()).filter(Boolean),
    faq: draft.faq,
    cover_image_url: input.coverImageUrl,
    cover_image_alt: draft.cover_image_alt || null,
    reading_minutes: input.readingMinutes,
    ai_model: input.model,
    ai_review: input.review,
  }).select("id").single(), "Saving article") as { id: string };

  try {
    await must(sb.from("article_versions").insert({
      article_id: article.id, version: 1, title: draft.title, body_md: draft.body_md, created_by: `agent:article-engine:${input.model}`,
    }), "Saving version");
    if (input.products.length) {
      await must(sb.from("article_products").insert(input.products.map((p, i) => ({ article_id: article.id, product_id: p.id, position: i + 1 }))), "Linking products");
    }
    await must(sb.from("article_checks").insert(input.checks.map((c) => ({
      article_id: article.id, article_version: 1, check_key: c.key, passed: c.passed, severity: c.severity, message: c.message.slice(0, 2000),
    }))), "Saving checks");
    if (input.publish) {
      await must(sb.from("published_pages").insert({ article_id: article.id, path: input.path, published_version: 1, published_at: now }), "Saving page");
      await must(sb.from("publication_events").insert({
        article_id: article.id, event: "published", detail: { version: 1, path: input.path, requested_by: "agent:article-engine", run_id: input.runId },
      }), "Saving event");
    }
  } catch (e) {
    await sb.from("articles").delete().eq("id", article.id);
    throw e;
  }
  return article.id;
}
