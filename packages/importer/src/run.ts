// One import run: every enabled source, then stale products come down.
import { amazon } from "./networks/amazon.ts";
import { awin } from "./networks/awin.ts";
import { cj } from "./networks/cj.ts";
import { ebay } from "./networks/ebay.ts";
import { checkListing, hasEnoughVideos, reasonCode } from "./rules.ts";
import type { Store } from "./store.ts";
import type { Connector, Env, ImportSource, ImportedProduct, Network, Video } from "./types.ts";
import { YouTubeFinder } from "./video.ts";

export const CONNECTORS: Record<Network, Connector> = { ebay, amazon, awin, cj };

export interface SourceResult {
  source: string;
  network: Network;
  fetched: number;
  published: number;
  updated: number;
  skipped: number;
  reasons: Record<string, number>;
  error?: string;
}

export interface RunResult {
  status: "succeeded" | "partial" | "failed";
  fetched: number;
  published: number;
  updated: number;
  skipped: number;
  archived: number;
  details: { sources: SourceResult[]; youtubeEnabled: boolean };
  errors: string[];
}

export function missingEnv(connector: Connector, env: Env): string[] {
  return connector.requiredEnv.filter((name) => !env[name]);
}

export async function importSource(store: Store, source: ImportSource, env: Env, youtube: YouTubeFinder): Promise<SourceResult> {
  const result: SourceResult = { source: source.label, network: source.network, fetched: 0, published: 0, updated: 0, skipped: 0, reasons: {} };
  const skip = (reason: string) => {
    result.skipped++;
    const code = reasonCode(reason);
    result.reasons[code] = (result.reasons[code] ?? 0) + 1;
  };

  const connector = CONNECTORS[source.network];
  const missing = missingEnv(connector, env);
  if (missing.length) throw new Error(`missing secrets: ${missing.join(", ")}`);
  if (await store.categoryIsRestricted(source.category_id)) throw new Error("its category is restricted; restricted products are never listed automatically");

  const seen = new Set<string>();
  const products = (await connector.fetch(source, env)).filter((p) => p.sourceId && !seen.has(p.sourceId) && seen.add(p.sourceId));
  result.fetched = products.length;
  const skippedRecently = await store.recentlySkipped(source.network, products.map((p) => p.sourceId));

  for (const product of products) {
    if (result.published + result.updated >= source.max_products) break;
    try {
      await importOne(store, product, source, youtube, skippedRecently, result, skip);
    } catch (error) {
      skip(`error: ${error instanceof Error ? error.message.slice(0, 120) : String(error)}`);
    }
  }
  return result;
}

async function importOne(
  store: Store,
  product: ImportedProduct,
  source: ImportSource,
  youtube: YouTubeFinder,
  skippedRecently: Set<string>,
  result: SourceResult,
  skip: (reason: string) => void,
): Promise<void> {
  const existing = await store.findBySource(product.network, product.sourceId);
  const verdict = checkListing(product);
  if (!verdict.ok) {
    if (existing?.status === "published") await store.archive(existing.id, `No longer qualifies: ${verdict.reasons.join(", ")}`);
    await store.recordSkip(product, verdict.reasons);
    verdict.reasons.forEach(skip);
    return;
  }

  // Already listed: refresh price, stock, photos and description in place.
  if (existing && (existing.hasVideo || product.videos.length)) {
    await store.refresh(existing, product, source.category_id, product.videos);
    result.updated++;
    return;
  }

  // The same product from another retailer: add this retailer's price to it.
  if (!existing) {
    const sameProduct = await store.findByCanonical(product);
    if (sameProduct) {
      await store.saveOffer(sameProduct, product);
      result.updated++;
      return;
    }
  }

  if (!product.videos.length && skippedRecently.has(product.sourceId)) {
    skip("checked recently");
    return;
  }
  let videos: Video[] = product.videos;
  if (!hasEnoughVideos(videos)) {
    if (!youtube.enabled) return skip("no video (set YOUTUBE_API_KEY)");
    if (youtube.exhausted) return skip("video search budget used up for this run");
    const found = await youtube.find(product);
    videos = found ? [found] : [];
  }
  if (!hasEnoughVideos(videos)) {
    await store.recordSkip(product, ["no official video"]);
    return skip("no official video");
  }

  if (existing) {
    await store.refresh(existing, product, source.category_id, videos);
    result.updated++;
  } else {
    await store.create(product, source.category_id, videos);
    result.published++;
  }
  await store.clearSkip(product);
}

export async function runImport(store: Store, env: Env, options: { trigger: "schedule" | "manual"; sourceId?: string }): Promise<RunResult> {
  const runId = await store.startRun(options.trigger);
  const youtube = new YouTubeFinder(env);
  const sources = (await store.loadSources(options.sourceId)) as ImportSource[];
  const results: SourceResult[] = [];
  const errors: string[] = [];

  for (const source of sources) {
    try {
      const r = await importSource(store, source, env, youtube);
      results.push(r);
      await store.markSource(source.id, `ok: ${r.published} new, ${r.updated} refreshed, ${r.skipped} skipped`);
      console.log(`${source.network} "${source.label}": ${r.fetched} fetched, ${r.published} new, ${r.updated} refreshed, ${r.skipped} skipped`, r.reasons);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      errors.push(`${source.label}: ${message}`);
      results.push({ source: source.label, network: source.network, fetched: 0, published: 0, updated: 0, skipped: 0, reasons: {}, error: message });
      await store.markSource(source.id, `error: ${message.slice(0, 200)}`);
      console.error(`${source.network} "${source.label}" failed: ${message}`);
    }
  }

  const archived = await store.archiveStale();
  const sum = (k: "fetched" | "published" | "updated" | "skipped") => results.reduce((n, r) => n + r[k], 0);
  const result: RunResult = {
    status: errors.length === 0 ? "succeeded" : errors.length < sources.length ? "partial" : "failed",
    fetched: sum("fetched"),
    published: sum("published"),
    updated: sum("updated"),
    skipped: sum("skipped"),
    archived,
    details: { sources: results, youtubeEnabled: youtube.enabled },
    errors,
  };
  if (sources.length === 0) result.status = "succeeded";
  await store.finishRun(runId, { ...result });
  return result;
}
