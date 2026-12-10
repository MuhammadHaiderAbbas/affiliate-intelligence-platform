// Writes imported products to Supabase with the service role key.
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { canonicalKey, slugify } from "../../../supabase/functions/_shared/core/dedupe.ts";
import type { ImportedProduct, Network, Video } from "./types.ts";

const NETWORKS: Record<Network, { name: string; slug: string; url: string }> = {
  ebay: { name: "eBay Partner Network", slug: "ebay-partner-network", url: "https://partnernetwork.ebay.com" },
  amazon: { name: "Amazon Associates", slug: "amazon-associates", url: "https://affiliate-program.amazon.com" },
  awin: { name: "Awin", slug: "awin", url: "https://www.awin.com" },
  cj: { name: "CJ Affiliate", slug: "cj-affiliate", url: "https://www.cj.com" },
};

const hash = (text: string, length = 8) => createHash("sha256").update(text).digest("hex").slice(0, length);

/** First one or two sentences, for cards and meta descriptions. */
export function summarise(p: Pick<ImportedProduct, "description" | "features">): string {
  const text = (p.description || p.features.join(". ")).replace(/\s+/g, " ").replace(/^•\s*/, "").trim();
  const sentences = text.match(/[^.!?]+[.!?]+/g) ?? [text];
  let out = "";
  for (const s of sentences) {
    if ((out + s).length > 240) break;
    out += s;
  }
  return (out || text.slice(0, 237) + (text.length > 237 ? "…" : "")).trim();
}

/** "Sony WH-1000XM5" with brand "Sony" → "WH-1000XM5": the site shows the brand in front of the name. */
export function nameWithoutBrand(title: string, brand: string | null): string {
  if (!brand) return title;
  const rest = title.slice(brand.length).replace(/^[\s\-–—:|,]+/, "");
  const next = title.charAt(brand.length);
  const wholeWord = next === "" || !/[a-z0-9]/i.test(next);
  return title.toLowerCase().startsWith(brand.toLowerCase()) && wholeWord && rest.length >= 3 ? rest : title;
}

export function productSlug(p: Pick<ImportedProduct, "network" | "sourceId" | "brand" | "title">): string {
  const base = slugify(`${p.brand && !p.title.toLowerCase().startsWith(p.brand.toLowerCase()) ? `${p.brand} ` : ""}${p.title}`, 70);
  return `${base}-${hash(`${p.network}:${p.sourceId}`, 6)}`;
}

export interface Existing {
  id: string;
  status: string;
  hasVideo: boolean;
}

export class Store {
  private readonly sb: SupabaseClient;
  private readonly merchantIds = new Map<string, string>();
  private readonly programmeIds = new Map<Network, string | null>();

  constructor(sb: SupabaseClient) {
    this.sb = sb;
  }

  private async must<T>(query: PromiseLike<{ data: T; error: { message: string } | null }>, what: string): Promise<T> {
    const { data, error } = await query;
    if (error) throw new Error(`${what}: ${error.message}`);
    return data;
  }

  async findBySource(network: Network, sourceId: string): Promise<Existing | null> {
    const rows = await this.must(
      this.sb.from("products").select("id, status, product_media(kind)").eq("source_network", network).eq("source_product_id", sourceId).limit(1),
      "read product",
    );
    const row = (rows as Array<{ id: string; status: string; product_media: Array<{ kind: string }> }>)[0];
    return row ? { id: row.id, status: row.status, hasVideo: row.product_media.some((m) => m.kind === "video") } : null;
  }

  /** A product already listed under the same brand and name (from another network or added by hand). */
  async findByCanonical(p: ImportedProduct): Promise<string | null> {
    const key = canonicalKey(p.brand, p.title);
    const rows = await this.must(this.sb.from("products").select("id, status").eq("canonical_key", key).limit(1), "read product");
    const row = (rows as Array<{ id: string; status: string }>)[0];
    return row && row.status === "published" ? row.id : null;
  }

  async recentlySkipped(network: Network, sourceIds: string[], days = 7): Promise<Set<string>> {
    if (!sourceIds.length) return new Set();
    const since = new Date(Date.now() - days * 86_400_000).toISOString();
    const rows = await this.must(
      this.sb.from("import_skips").select("source_product_id").eq("network", network).in("source_product_id", sourceIds).gte("checked_at", since),
      "read skips",
    );
    return new Set((rows as Array<{ source_product_id: string }>).map((r) => r.source_product_id));
  }

  async recordSkip(p: ImportedProduct, reasons: string[]): Promise<void> {
    await this.must(
      this.sb.from("import_skips").upsert(
        { network: p.network, source_product_id: p.sourceId, title: p.title.slice(0, 200), reasons, checked_at: new Date().toISOString() },
        { onConflict: "network,source_product_id" },
      ),
      "record skip",
    );
  }

  async clearSkip(p: ImportedProduct): Promise<void> {
    await this.sb.from("import_skips").delete().eq("network", p.network).eq("source_product_id", p.sourceId);
  }

  private async merchantId(p: ImportedProduct): Promise<string> {
    const slug = slugify(p.merchantName, 60);
    const cached = this.merchantIds.get(slug);
    if (cached) return cached;
    const rows = await this.must(
      this.sb.from("merchants").upsert({ name: p.merchantName, slug, website_url: p.merchantUrl, status: "active" }, { onConflict: "slug" }).select("id"),
      "save merchant",
    );
    const id = (rows as Array<{ id: string }>)[0]!.id;
    this.merchantIds.set(slug, id);
    return id;
  }

  /** Records the network as active, and returns its programme for this merchant if one exists. */
  private async programmeId(p: ImportedProduct, merchantId: string): Promise<string | null> {
    if (!this.programmeIds.has(p.network)) {
      const n = NETWORKS[p.network];
      await this.must(
        this.sb.from("affiliate_networks").upsert({ name: n.name, slug: n.slug, website_url: n.url, status: "active" }, { onConflict: "slug" }),
        "save network",
      );
      this.programmeIds.set(p.network, null);
    }
    const rows = await this.must(
      this.sb.from("affiliate_programmes").select("id").eq("merchant_id", merchantId).eq("status", "approved").limit(1),
      "read programme",
    );
    return (rows as Array<{ id: string }>)[0]?.id ?? null;
  }

  /** Price, stock and the tracked link for one retailer. */
  async saveOffer(productId: string, p: ImportedProduct): Promise<void> {
    const merchantId = await this.merchantId(p);
    const programmeId = await this.programmeId(p, merchantId);
    const now = new Date().toISOString();
    const offers = await this.must(
      this.sb.from("product_offers").upsert(
        {
          product_id: productId, merchant_id: merchantId, programme_id: programmeId, url: p.affiliateUrl,
          price: p.price, currency: p.currency, availability: p.availability, status: "active", last_checked_at: now,
        },
        { onConflict: "product_id,merchant_id" },
      ).select("id"),
      "save offer",
    );
    const offerId = (offers as Array<{ id: string }>)[0]!.id;
    await this.must(
      this.sb.from("affiliate_links").upsert(
        {
          slug: `${p.network}-${hash(`${p.network}:${p.sourceId}:${merchantId}`, 10)}`,
          offer_id: offerId, programme_id: programmeId, destination_url: p.affiliateUrl,
          status: "active", last_checked_at: now,
        },
        { onConflict: "slug" },
      ),
      "save link",
    );
  }

  private async saveMedia(productId: string, p: ImportedProduct, videos: Video[]): Promise<void> {
    // Photos are replaced on every run, so the site shows the network's current set.
    await this.must(this.sb.from("product_media").delete().eq("product_id", productId).eq("kind", "image"), "clear images");
    const alt = [p.brand, p.title].filter(Boolean).join(" ");
    const rows: Array<Record<string, unknown>> = p.images.slice(0, 12).map((url, i) => ({
      product_id: productId, kind: "image", url, alt: i === 0 ? alt : `${alt}, photo ${i + 1}`, position: i,
      provider: p.network, attribution: `Image: ${p.merchantName}`,
    }));
    rows.push(...videos.slice(0, 3).map((v, i) => ({
      product_id: productId, kind: "video", url: v.url, embed_url: v.embedUrl, thumbnail_url: v.thumbnailUrl,
      alt: v.title.slice(0, 200), position: i, provider: v.provider, attribution: v.attribution,
    })));
    await this.must(this.sb.from("product_media").upsert(rows, { onConflict: "product_id,kind,url", ignoreDuplicates: true }), "save media");
  }

  private async saveIdentifiers(productId: string, p: ImportedProduct): Promise<void> {
    const rows = Object.entries(p.identifiers)
      .filter(([, v]) => v)
      .map(([kind, value]) => ({ product_id: productId, kind, value: String(value).trim() }));
    if (rows.length) await this.sb.from("product_identifiers").upsert(rows, { onConflict: "kind,value", ignoreDuplicates: true });
  }

  private fields(p: ImportedProduct, categoryId: string | null) {
    const now = new Date().toISOString();
    return {
      brand: p.brand,
      name: nameWithoutBrand(p.title, p.brand),
      summary: summarise(p),
      description: p.description || p.features.join("\n\n"),
      features: p.features,
      specs: p.specs,
      image_url: p.images[0] ?? null,
      image_licence: `Supplied by ${p.merchantName} through ${NETWORKS[p.network].name}`,
      source_url: p.sourceUrl,
      last_imported_at: now,
      last_verified_at: now,
      verification_status: "verified",
      ...(categoryId ? { category_id: categoryId } : {}),
    };
  }

  /** Refresh a product that is already listed. Returns false if it should come down. */
  async refresh(existing: Existing, p: ImportedProduct, categoryId: string | null, videos: Video[]): Promise<void> {
    await this.must(this.sb.from("products").update(this.fields(p, categoryId)).eq("id", existing.id), "update product");
    await this.saveMedia(existing.id, p, videos);
    await this.saveOffer(existing.id, p);
    if (existing.status !== "published") {
      await this.must(
        this.sb.from("products").update({ status: "published", status_reason: null, published_at: new Date().toISOString() }).eq("id", existing.id),
        "republish product",
      );
    }
  }

  /** Create and publish a new product. The database refuses it without 3 photos and a video. */
  async create(p: ImportedProduct, categoryId: string | null, videos: Video[]): Promise<string> {
    const rows = await this.must(
      this.sb.from("products").insert({
        ...this.fields(p, categoryId),
        slug: productSlug(p),
        canonical_key: canonicalKey(p.brand, p.title) || `${p.network} ${p.sourceId}`,
        source_network: p.network,
        source_product_id: p.sourceId,
        status: "candidate",
      }).select("id"),
      "create product",
    );
    const id = (rows as Array<{ id: string }>)[0]!.id;
    try {
      await this.saveMedia(id, p, videos);
      await this.saveIdentifiers(id, p);
      await this.saveOffer(id, p);
      await this.must(
        this.sb.from("products").update({ status: "published", published_at: new Date().toISOString() }).eq("id", id),
        "publish product",
      );
    } catch (error) {
      await this.sb.from("products").delete().eq("id", id);
      throw error;
    }
    return id;
  }

  async archive(id: string, reason: string): Promise<void> {
    await this.must(this.sb.from("products").update({ status: "archived", status_reason: reason }).eq("id", id), "archive product");
  }

  /**
   * Take down imported products that were not refreshed recently: Amazon after
   * 24 hours (its licence), others after 3 days. Their offers stop showing too.
   */
  async archiveStale(): Promise<number> {
    let archived = 0;
    for (const [network, hours] of [["amazon", 24], ["ebay", 72], ["awin", 72], ["cj", 72]] as const) {
      const before = new Date(Date.now() - hours * 3_600_000).toISOString();
      const rows = await this.must(
        this.sb.from("products")
          .update({ status: "archived", status_reason: `Not refreshed from ${NETWORKS[network].name} for ${hours} hours` })
          .eq("source_network", network).eq("status", "published").lt("last_imported_at", before)
          .select("id"),
        "archive stale",
      );
      archived += (rows as unknown[]).length;
    }
    return archived;
  }

  async loadSources(onlyId?: string) {
    let query = this.sb.from("import_sources").select("id, network, label, query, options, category_id, max_products, min_price, max_price").eq("enabled", true);
    if (onlyId) query = query.eq("id", onlyId);
    return this.must(query.order("created_at"), "read import sources");
  }

  async categoryIsRestricted(categoryId: string | null): Promise<boolean> {
    if (!categoryId) return false;
    const rows = await this.must(this.sb.from("categories").select("risk_class").eq("id", categoryId).limit(1), "read category");
    return (rows as Array<{ risk_class: string }>)[0]?.risk_class === "restricted";
  }

  async startRun(trigger: "schedule" | "manual"): Promise<string> {
    const rows = await this.must(this.sb.from("import_runs").insert({ trigger }).select("id"), "start run");
    return (rows as Array<{ id: string }>)[0]!.id;
  }

  async finishRun(id: string, result: Record<string, unknown>): Promise<void> {
    await this.must(this.sb.from("import_runs").update({ ...result, finished_at: new Date().toISOString() }).eq("id", id), "finish run");
  }

  async markSource(id: string, status: string): Promise<void> {
    await this.sb.from("import_sources").update({ last_run_at: new Date().toISOString(), last_run_status: status }).eq("id", id);
  }
}
