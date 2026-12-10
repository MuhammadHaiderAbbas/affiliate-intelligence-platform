// Amazon Associates, through the Creators API (the successor of PA-API 5.0,
// which Amazon retired in 2026).
// Docs: https://affiliate-program.amazon.com/creatorsapi/docs/en-us/get-started/using-curl
//
// Amazon's licence lets you show its product data only while it is fresh, so
// the importer refreshes Amazon products every run and takes them off the
// site when they have not been refreshed for 24 hours.
import { postJson } from "../http.ts";
import { cleanLine, cleanSpecs, httpsUrl, parsePrice, toAvailability, uniqueImages } from "../text.ts";
import type { Connector, Env, ImportSource, ImportedProduct } from "../types.ts";

const API = "https://creatorsapi.amazon/catalog/v1";

// Credential version → Login with Amazon token endpoint.
const TOKEN_URL: Record<string, string> = {
  "3.1": "https://api.amazon.com/auth/o2/token",
  "3.2": "https://api.amazon.co.uk/auth/o2/token",
  "3.3": "https://api.amazon.co.jp/auth/o2/token",
};

const MARKET_CURRENCY: Record<string, string> = {
  "www.amazon.co.uk": "GBP", "www.amazon.com": "USD", "www.amazon.de": "EUR", "www.amazon.fr": "EUR",
  "www.amazon.it": "EUR", "www.amazon.es": "EUR", "www.amazon.ca": "CAD", "www.amazon.com.au": "AUD",
};

const RESOURCES = [
  "images.primary.large",
  "images.variants.large",
  "itemInfo.title",
  "itemInfo.byLineInfo",
  "itemInfo.features",
  "itemInfo.productInfo",
  "itemInfo.technicalInfo",
  "itemInfo.manufactureInfo",
  "itemInfo.externalIds",
  "itemInfo.classifications",
  "itemInfo.contentInfo",
  "offersV2.listings.price",
  "offersV2.listings.availability",
  "offersV2.listings.merchantInfo",
];

type Json = Record<string, unknown>;

let cachedToken: { value: string; expires: number } | null = null;

async function token(env: Env): Promise<string> {
  if (cachedToken && cachedToken.expires > Date.now() + 60_000) return cachedToken.value;
  const url = env.AMAZON_TOKEN_URL || TOKEN_URL[env.AMAZON_CREDENTIAL_VERSION ?? "3.2"] || TOKEN_URL["3.2"]!;
  const data = await postJson<{ access_token: string; expires_in: number }>(url, {
    grant_type: "client_credentials",
    client_id: env.AMAZON_CREDENTIAL_ID,
    client_secret: env.AMAZON_CREDENTIAL_SECRET,
    scope: "creatorsapi::default",
  });
  cachedToken = { value: data.access_token, expires: Date.now() + data.expires_in * 1000 };
  return data.access_token;
}

const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const get = (v: unknown, ...path: string[]): unknown => path.reduce<unknown>((o, k) => (isObj(o) ? o[k] : undefined), v);

/** Amazon wraps values as {displayValue, label} or {displayValues: [...], label}. */
function flattenInfo(node: unknown, out: Array<[string, unknown]>, fallbackLabel = "") {
  if (!isObj(node)) return;
  if ("displayValue" in node || "displayValues" in node) {
    const value = node.displayValues ?? node.displayValue;
    const unit = typeof node.unit === "string" ? ` ${node.unit}` : "";
    const label = typeof node.label === "string" ? node.label : fallbackLabel;
    if (value != null && label) out.push([label, Array.isArray(value) ? value : `${value}${unit}`]);
    return;
  }
  for (const [key, child] of Object.entries(node)) {
    flattenInfo(child, out, key.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, (c) => c.toUpperCase()));
  }
}

function strings(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((s): s is string => typeof s === "string") : [];
}

export function mapAmazonItem(item: Json, marketplace: string): ImportedProduct {
  const info = get(item, "itemInfo");
  const title = cleanLine(String(get(info, "title", "displayValue") ?? ""), 200);
  const brand = cleanLine(String(get(info, "byLineInfo", "brand", "displayValue") ?? get(info, "byLineInfo", "manufacturer", "displayValue") ?? ""), 80) || null;
  const features = strings(get(info, "features", "displayValues")).map((f) => cleanLine(f, 500)).filter(Boolean);

  const specEntries: Array<[string, unknown]> = [];
  for (const section of ["productInfo", "technicalInfo", "manufactureInfo", "contentInfo", "classifications", "externalIds"]) {
    flattenInfo(get(info, section), specEntries);
  }

  const variants = Array.isArray(get(item, "images", "variants")) ? (get(item, "images", "variants") as unknown[]) : [];
  const images = uniqueImages([
    String(get(item, "images", "primary", "large", "url") ?? ""),
    ...variants.map((v) => String(get(v, "large", "url") ?? "")),
  ]);

  const listings = get(item, "offersV2", "listings");
  const listing = Array.isArray(listings) ? listings[0] : undefined;
  const amount = get(listing, "price", "money", "amount") ?? get(listing, "price", "amount");
  const currency = String(get(listing, "price", "money", "currency") ?? get(listing, "price", "currency") ?? MARKET_CURRENCY[marketplace] ?? "GBP");
  const asin = String(item.asin ?? "");
  const eans = strings(get(info, "externalIds", "eaNs", "displayValues"));
  const upcs = strings(get(info, "externalIds", "upCs", "displayValues"));

  return {
    network: "amazon",
    sourceId: asin,
    title,
    brand,
    // The API has no long description; the feature bullets are Amazon's own copy.
    description: features.join("\n\n"),
    features,
    specs: cleanSpecs(specEntries),
    images,
    videos: [],
    price: parsePrice(amount),
    currency,
    availability: toAvailability(get(listing, "availability", "type")),
    affiliateUrl: httpsUrl(String(item.detailPageURL ?? "")) ?? "",
    sourceUrl: httpsUrl(String(item.detailPageURL ?? "")),
    merchantName: cleanLine(String(get(listing, "merchantInfo", "name") ?? ""), 80) || "Amazon",
    merchantUrl: `https://${marketplace}`,
    identifiers: { asin, ...(eans[0] ? { ean: eans[0] } : {}), ...(upcs[0] ? { upc: upcs[0] } : {}) },
  };
}

export const amazon: Connector = {
  network: "amazon",
  requiredEnv: ["AMAZON_CREDENTIAL_ID", "AMAZON_CREDENTIAL_SECRET", "AMAZON_PARTNER_TAG"],
  async fetch(source: ImportSource, env: Env): Promise<ImportedProduct[]> {
    const marketplace = String(source.options.marketplace ?? env.AMAZON_MARKETPLACE ?? "www.amazon.co.uk");
    const headers = { authorization: `Bearer ${await token(env)}`, "x-marketplace": marketplace };
    const base = { marketplace, partnerTag: env.AMAZON_PARTNER_TAG, resources: RESOURCES };
    const items: Json[] = [];

    // A list of ASINs in options.asins imports exactly those products.
    const asins = String(source.options.asins ?? "").split(/[\s,]+/).filter((a) => /^[A-Z0-9]{10}$/.test(a));
    for (let i = 0; i < asins.length; i += 10) {
      const data = await postJson<Json>(`${API}/getItems`, { ...base, itemIds: asins.slice(i, i + 10), itemIdType: "ASIN" }, headers);
      items.push(...((get(data, "itemsResult", "items") as Json[] | undefined) ?? []));
    }
    if (source.query) {
      const pages = Math.min(10, Math.ceil((source.max_products * 2) / 10));
      for (let page = 1; page <= pages; page++) {
        const body: Json = { ...base, keywords: source.query, itemCount: 10, itemPage: page };
        if (source.min_price != null) body.minPrice = Math.round(source.min_price * 100);
        if (source.max_price != null) body.maxPrice = Math.round(source.max_price * 100);
        if (source.options.searchIndex) body.searchIndex = String(source.options.searchIndex);
        const data = await postJson<Json>(`${API}/searchItems`, body, headers);
        const found = ((get(data, "searchResult", "items") ?? get(data, "itemsResult", "items")) as Json[] | undefined) ?? [];
        items.push(...found);
        if (found.length < 10) break;
        await new Promise((r) => setTimeout(r, 1100)); // 1 request per second on new accounts
      }
    }
    return items.map((item) => mapAmazonItem(item, marketplace));
  },
};
