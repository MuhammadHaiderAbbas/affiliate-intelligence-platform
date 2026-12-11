// eBay Partner Network, through eBay's official Browse API.
//
// Search returns summaries; each candidate is then read in full with getItem,
// which has the seller's description, every photo and the item specifics.
// itemAffiliateWebUrl is the EPN-tracked link (it needs the campaign id).
// Docs: https://developer.ebay.com/api-docs/buy/browse/resources/item/methods/getItem
import { getJson, request } from "../http.ts";
import { cleanLine, cleanSpecs, htmlToText, httpsUrl, parsePrice, uniqueImages } from "../text.ts";
import type { Availability, Connector, Env, ImportSource, ImportedProduct } from "../types.ts";

const API = "https://api.ebay.com";

const MARKET_CURRENCY: Record<string, string> = {
  EBAY_GB: "GBP", EBAY_US: "USD", EBAY_DE: "EUR", EBAY_FR: "EUR", EBAY_IT: "EUR", EBAY_ES: "EUR",
  EBAY_AU: "AUD", EBAY_CA: "CAD", EBAY_IE: "EUR",
};

interface EbayImage { imageUrl?: string }
interface EbayItem {
  itemId: string;
  title?: string;
  shortDescription?: string;
  description?: string;
  brand?: string;
  mpn?: string;
  gtin?: string;
  epid?: string;
  image?: EbayImage;
  additionalImages?: EbayImage[];
  price?: { value?: string; currency?: string };
  itemWebUrl?: string;
  itemAffiliateWebUrl?: string;
  localizedAspects?: Array<{ name?: string; value?: string }>;
  estimatedAvailabilities?: Array<{ estimatedAvailabilityStatus?: string }>;
  condition?: string;
  categoryPath?: string;
  seller?: { username?: string; feedbackPercentage?: string };
}

let cachedToken: { value: string; expires: number } | null = null;

// Pasted secrets often carry a stray space, newline or quotes; eBay then
// answers "invalid_client". Strip those before use.
function cleanKey(value: string | undefined): string {
  return String(value ?? "").trim().replace(/^["']|["']$/g, "").trim();
}

// eBay App IDs look like "Name-App-PRD-1a2b3c-4d5e6f" and Cert IDs (the
// secret) like "PRD-1a2b3c4d5e6f-7a8b-...". Returns the pair in the right
// order, and notes anything that would make eBay refuse it, without ever
// printing the keys themselves.
export function ebayCredentials(env: Env): { id: string; secret: string; notes: string[] } {
  let id = cleanKey(env.EBAY_CLIENT_ID);
  let secret = cleanKey(env.EBAY_CLIENT_SECRET);
  const notes: string[] = [];
  if (id !== String(env.EBAY_CLIENT_ID ?? "") || secret !== String(env.EBAY_CLIENT_SECRET ?? "")) {
    notes.push("removed spaces, line breaks or quotes around the eBay keys");
  }
  const looksLikeSecret = (v: string) => /^(PRD|SBX)-/i.test(v);
  if (looksLikeSecret(id) && !looksLikeSecret(secret)) {
    [id, secret] = [secret, id];
    notes.push("EBAY_CLIENT_ID and EBAY_CLIENT_SECRET looked swapped, so they were used the other way round");
  }
  if (/-SBX-/i.test(id) || /^SBX-/i.test(secret)) {
    notes.push("these are eBay Sandbox keys; the importer needs the Production keyset (App ID with -PRD- in it)");
  }
  return { id, secret, notes };
}

async function token(env: Env): Promise<string> {
  if (cachedToken && cachedToken.expires > Date.now() + 60_000) return cachedToken.value;
  const { id, secret, notes } = ebayCredentials(env);
  if (notes.length && !cachedToken) for (const note of notes) console.log(`eBay keys: ${note}.`);
  const basic = Buffer.from(`${id}:${secret}`).toString("base64");
  let response: Response;
  try {
    response = await request(`${API}/identity/v1/oauth2/token`, {
      method: "POST",
      headers: { authorization: `Basic ${basic}`, "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "client_credentials", scope: "https://api.ebay.com/oauth/api_scope" }),
    });
  } catch (error) {
    if (/invalid_client/.test(String(error))) {
      const shape = `App ID ${id.length} chars${/-PRD-/i.test(id) ? ", Production" : /-SBX-/i.test(id) ? ", Sandbox" : ", no -PRD- marker"}; ` +
        `Cert ID ${secret.length} chars${/^PRD-/i.test(secret) ? ", Production" : /^SBX-/i.test(secret) ? ", Sandbox" : ", no PRD- prefix"}`;
      throw new Error(
        `eBay refused the keys (invalid_client). ${shape}. EBAY_CLIENT_ID must be the Production "App ID (Client ID)" ` +
          `and EBAY_CLIENT_SECRET the Production "Cert ID (Client Secret)" from developer.ebay.com > Application Keys.`,
        { cause: error },
      );
    }
    throw error;
  }
  const data = (await response.json()) as { access_token: string; expires_in: number };
  cachedToken = { value: data.access_token, expires: Date.now() + data.expires_in * 1000 };
  return data.access_token;
}

function availability(item: EbayItem): Availability {
  const status = item.estimatedAvailabilities?.[0]?.estimatedAvailabilityStatus;
  if (status === "IN_STOCK" || status === "LIMITED_STOCK") return "in_stock";
  if (status === "OUT_OF_STOCK") return "out_of_stock";
  return "unknown";
}

export function mapEbayItem(item: EbayItem): ImportedProduct {
  const aspects = (item.localizedAspects ?? []).map((a) => [a.name ?? "", a.value ?? ""] as [string, string]);
  const brand = cleanLine(item.brand ?? aspects.find(([k]) => /^brand$/i.test(k))?.[1] ?? "", 80) || null;
  const extra: Array<[string, string]> = [];
  if (item.condition) extra.push(["Condition", item.condition]);
  if (item.mpn) extra.push(["MPN", item.mpn]);
  const description = htmlToText(item.description ?? "") || cleanLine(item.shortDescription, 2000);
  return {
    network: "ebay",
    sourceId: item.itemId,
    title: cleanLine(item.title, 200),
    brand,
    description: description.slice(0, 8000),
    features: [],
    specs: cleanSpecs([...aspects.filter(([k]) => !/^brand$/i.test(k)), ...extra]),
    images: uniqueImages([item.image?.imageUrl, ...(item.additionalImages ?? []).map((i) => i.imageUrl)]),
    videos: [],
    price: parsePrice(item.price?.value),
    currency: item.price?.currency ?? "GBP",
    availability: availability(item),
    affiliateUrl: httpsUrl(item.itemAffiliateWebUrl) ?? "",
    sourceUrl: httpsUrl(item.itemWebUrl),
    merchantName: "eBay",
    merchantUrl: "https://www.ebay.com",
    identifiers: {
      ...(item.gtin ? { gtin: item.gtin } : {}),
      ...(item.mpn ? { mpn: item.mpn } : {}),
    },
  };
}

export const ebay: Connector = {
  network: "ebay",
  requiredEnv: ["EBAY_CLIENT_ID", "EBAY_CLIENT_SECRET", "EBAY_CAMPAIGN_ID"],
  async fetch(source: ImportSource, env: Env): Promise<ImportedProduct[]> {
    const marketplace = String(source.options.marketplace ?? env.EBAY_MARKETPLACE ?? "EBAY_GB");
    const currency = MARKET_CURRENCY[marketplace] ?? "GBP";
    const headers = {
      authorization: `Bearer ${await token(env)}`,
      "x-ebay-c-marketplace-id": marketplace,
      // Makes eBay return itemAffiliateWebUrl, the commission-tracked link.
      "x-ebay-c-enduserctx": `affiliateCampaignId=${env.EBAY_CAMPAIGN_ID},affiliateReferenceId=aip-import`,
    };
    // New items, fixed price, from sellers with a strong record.
    const filters = ["conditionIds:{1000}", "buyingOptions:{FIXED_PRICE}"];
    if (source.min_price != null || source.max_price != null) {
      filters.push(`price:[${source.min_price ?? ""}..${source.max_price ?? ""}]`, `priceCurrency:${currency}`);
    }
    const params = new URLSearchParams({
      q: source.query,
      limit: String(Math.min(200, source.max_products * 3)),
      filter: filters.join(","),
    });
    if (source.options.categoryIds) params.set("category_ids", String(source.options.categoryIds));
    const search = await getJson<{ itemSummaries?: Array<{ itemId: string; seller?: { feedbackPercentage?: string } }> }>(
      `${API}/buy/browse/v1/item_summary/search?${params}`,
      { headers },
    );
    const ids = (search.itemSummaries ?? [])
      .filter((s) => Number(s.seller?.feedbackPercentage ?? 100) >= 98)
      .map((s) => s.itemId);

    const products: ImportedProduct[] = [];
    for (const id of ids) {
      try {
        const item = await getJson<EbayItem>(`${API}/buy/browse/v1/item/${encodeURIComponent(id)}`, { headers });
        products.push(mapEbayItem(item));
      } catch (error) {
        // Items with variations (sizes, colours) must be read as a group; skip them.
        console.warn(`eBay item ${id} skipped: ${error instanceof Error ? error.message : error}`);
      }
    }
    return products;
  },
};
