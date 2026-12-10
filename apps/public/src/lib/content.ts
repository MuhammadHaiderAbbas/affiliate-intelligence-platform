// Build-time content loading. Pages are generated from published rows only:
// the anon key can read nothing else (row level security).
import { createClient } from "@supabase/supabase-js";
import type { Article, Category, Disclosure, Offer, Product, ProductVideo, SiteContent } from "@aip/shared";
import { config, supabaseConfigured } from "./config";
import { demoContent } from "./demo";

type Row = Record<string, unknown>;

let cache: Promise<SiteContent> | null = null;

const ARTICLE_COLUMNS = "id, type, title, slug, excerpt, body_md, seo_title, seo_description, author_label, published_at, updated_at, article_products(product_id, position, verdict), article_sources(position, url, title)";
const AI_ARTICLE_COLUMNS = "origin, tags, faq, cover_image_url, cover_image_alt, reading_minutes";

export function getContent(): Promise<SiteContent> {
  cache ??= load();
  return cache;
}

const one = <T>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? (v[0] ?? null) : (v ?? null));
const str = (v: unknown): string | null => (typeof v === "string" ? v : null);
const num = (v: unknown): number | null => (v == null || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null);

function stringRecord(v: unknown): Record<string, string> {
  if (!v || typeof v !== "object" || Array.isArray(v)) return {};
  return Object.fromEntries(Object.entries(v as Row).filter(([, value]) => typeof value === "string")) as Record<string, string>;
}

async function load(): Promise<SiteContent> {
  if (!supabaseConfigured) {
    if (config.requireLiveData) {
      throw new Error("PUBLIC_SUPABASE_URL and PUBLIC_SUPABASE_ANON_KEY must be set (PUBLIC_REQUIRE_LIVE_DATA=true).");
    }
    return demoContent();
  }
  const sb = createClient(config.supabaseUrl, config.supabaseAnonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // PostgREST returns at most 1000 rows per request; page through larger tables.
  async function all(table: string, columns: string, order?: string): Promise<Row[]> {
    const rows: Row[] = [];
    for (let from = 0; ; from += 1000) {
      let query = sb.from(table).select(columns).range(from, from + 999);
      if (order) query = query.order(order, { ascending: true });
      const { data, error } = await query;
      if (error) throw new Error(`Loading ${table} failed: ${error.message}`);
      rows.push(...((data ?? []) as unknown as Row[]));
      if (!data || data.length < 1000) return rows;
    }
  }

  const [siteRows, categoryRows, productRows, offerRows, articleRows, disclosureRows, mediaRows] = await Promise.all([
    all("sites", "slug, site_settings(brand_name, tagline)"),
    all("categories", "id, name, slug, description, risk_class, sort_order", "sort_order"),
    all("products", "id, category_id, brand, name, slug, summary, description, image_url, image_licence, specs, features, last_verified_at, published_at", "name"),
    all("product_offers", "id, product_id, price, currency, availability, last_checked_at, url, merchants(name), affiliate_links(slug, status)"),
    // AI article columns arrive with migration 20261210001300; fall back if it is not applied yet.
    all("articles", `${ARTICLE_COLUMNS}, ${AI_ARTICLE_COLUMNS}`).catch(() => all("articles", ARTICLE_COLUMNS)),
    all("disclosures", "key, title, body_md"),
    all("product_media", "product_id, kind, url, embed_url, thumbnail_url, alt, position, attribution", "position"),
  ]);

  const imagesByProduct = new Map<string, string[]>();
  const videosByProduct = new Map<string, ProductVideo[]>();
  for (const m of mediaRows) {
    const productId = String(m.product_id);
    if (m.kind === "image") {
      imagesByProduct.set(productId, [...(imagesByProduct.get(productId) ?? []), String(m.url)]);
    } else if (m.kind === "video") {
      const video: ProductVideo = {
        url: String(m.url),
        embedUrl: str(m.embed_url) ?? String(m.url),
        thumbnailUrl: str(m.thumbnail_url),
        title: str(m.alt),
        attribution: str(m.attribution),
      };
      videosByProduct.set(productId, [...(videosByProduct.get(productId) ?? []), video]);
    }
  }

  const settings = one((siteRows.find((s) => s.slug === "main")?.site_settings ?? null) as Row | Row[] | null);
  const offersByProduct = new Map<string, Offer[]>();
  for (const o of offerRows) {
    const link = ((Array.isArray(o.affiliate_links) ? o.affiliate_links : [o.affiliate_links]) as Row[])
      .find((l) => l && l.status === "active");
    const offer: Offer = {
      id: String(o.id),
      merchantName: str(one(o.merchants as Row | Row[] | null)?.name) ?? "Retailer",
      price: num(o.price),
      currency: str(o.currency) ?? "GBP",
      availability: str(o.availability) ?? "unknown",
      lastCheckedAt: str(o.last_checked_at),
      linkSlug: str(link?.slug),
      url: String(o.url),
    };
    const list = offersByProduct.get(String(o.product_id)) ?? [];
    list.push(offer);
    offersByProduct.set(String(o.product_id), list);
  }

  const categories: Category[] = categoryRows.map((c) => ({
    id: String(c.id),
    name: String(c.name),
    slug: String(c.slug),
    description: str(c.description),
    riskClass: String(c.risk_class),
    sortOrder: Number(c.sort_order ?? 0),
  }));
  const products: Product[] = productRows.map((p) => ({
    id: String(p.id),
    categoryId: str(p.category_id),
    brand: str(p.brand),
    name: String(p.name),
    slug: String(p.slug),
    summary: str(p.summary),
    description: str(p.description),
    imageUrl: str(p.image_url) ?? imagesByProduct.get(String(p.id))?.[0] ?? null,
    images: imagesByProduct.get(String(p.id)) ?? (str(p.image_url) ? [String(p.image_url)] : []),
    videos: videosByProduct.get(String(p.id)) ?? [],
    specs: stringRecord(p.specs),
    features: Array.isArray(p.features) ? p.features.filter((f): f is string => typeof f === "string") : [],
    imageCredit: str(p.image_licence),
    lastVerifiedAt: str(p.last_verified_at),
    publishedAt: str(p.published_at),
    offers: (offersByProduct.get(String(p.id)) ?? []).sort((a, b) => (a.price ?? Infinity) - (b.price ?? Infinity)),
  }));
  const articles: Article[] = articleRows
    .map((a) => ({
      id: String(a.id),
      type: a.type as Article["type"],
      title: String(a.title),
      slug: String(a.slug),
      excerpt: str(a.excerpt),
      bodyMd: String(a.body_md ?? ""),
      seoTitle: str(a.seo_title),
      seoDescription: str(a.seo_description),
      authorLabel: str(a.author_label) ?? "Editorial team",
      publishedAt: str(a.published_at),
      updatedAt: String(a.updated_at),
      products: ((a.article_products as Row[]) ?? [])
        .map((p) => ({ productId: String(p.product_id), position: Number(p.position), verdict: str(p.verdict) }))
        .sort((x, y) => x.position - y.position),
      sources: ((a.article_sources as Row[]) ?? [])
        .map((s) => ({ position: Number(s.position), url: String(s.url), title: str(s.title) }))
        .sort((x, y) => x.position - y.position),
      origin: (str(a.origin) ?? "staff") as Article["origin"],
      tags: Array.isArray(a.tags) ? (a.tags as unknown[]).map(String) : [],
      faq: Array.isArray(a.faq)
        ? (a.faq as Row[]).filter((f) => str(f?.question) && str(f?.answer)).map((f) => ({ question: String(f.question), answer: String(f.answer) }))
        : [],
      coverImageUrl: str(a.cover_image_url),
      coverImageAlt: str(a.cover_image_alt),
      readingMinutes: num(a.reading_minutes),
    }))
    .sort((x, y) => (y.publishedAt ?? "").localeCompare(x.publishedAt ?? ""));
  const disclosures: Disclosure[] = disclosureRows.map((d) => ({
    key: String(d.key),
    title: String(d.title),
    bodyMd: String(d.body_md),
  }));

  return {
    site: { brandName: brandName(str(settings?.brand_name)), tagline: str(settings?.tagline) },
    categories,
    products,
    articles,
    disclosures,
    demo: false,
    builtAt: new Date().toISOString(),
  };
}

// The store is FamilyHaven. The database still holds the original placeholder
// name until it is changed in the admin; any other name set there is used as is.
const DEFAULT_BRAND = "FamilyHaven";
function brandName(saved: string | null): string {
  return !saved || saved === "Affiliate Intelligence" ? DEFAULT_BRAND : saved;
}

/** Lookups shared by pages. */
export function indexContent(content: SiteContent) {
  const productById = new Map(content.products.map((p) => [p.id, p]));
  const categoryById = new Map(content.categories.map((c) => [c.id, c]));
  const articlesForProduct = (productId: string) =>
    content.articles.filter((a) => a.products.some((p) => p.productId === productId));
  return { productById, categoryById, articlesForProduct };
}
