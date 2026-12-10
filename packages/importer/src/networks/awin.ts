// Awin, through its product feed download (Create-a-Feed).
// Each import source names the feed ids of merchants you are approved for
// (Awin → Toolbox → Create-a-Feed), e.g. options: {"feedIds": "12345,67890"}.
// Columns are read by name, so merchants that leave some out still work.
import { gunzipSync } from "node:zlib";
import { parseCsv } from "../csv.ts";
import { request } from "../http.ts";
import { cleanLine, cleanSpecs, htmlToText, httpsUrl, parsePrice, toAvailability, uniqueImages } from "../text.ts";
import type { Connector, Env, ImportSource, ImportedProduct } from "../types.ts";
import { videosFromValues } from "../video.ts";

const COLUMNS = [
  "aw_deep_link", "product_name", "aw_product_id", "merchant_product_id", "merchant_image_url", "description",
  "merchant_category", "search_price", "merchant_name", "merchant_id", "category_name", "aw_image_url", "currency",
  "store_price", "merchant_deep_link", "data_feed_id", "brand_name", "colour", "product_short_description",
  "specifications", "condition", "product_model", "model_number", "dimensions", "product_type", "rrp_price",
  "in_stock", "stock_status", "is_for_sale", "large_image", "alternate_image", "alternate_image_two",
  "alternate_image_three", "alternate_image_four", "ean", "upc", "mpn", "product_GTIN", "warranty", "keywords",
  "custom_1", "custom_2", "custom_3", "custom_4", "custom_5",
];

/** Labels for feed columns that are product properties. */
const SPEC_COLUMNS: Record<string, string> = {
  colour: "Colour", product_model: "Model", model_number: "Model number", dimensions: "Dimensions",
  condition: "Condition", product_type: "Product type", warranty: "Warranty", merchant_category: "Category",
  mpn: "MPN", ean: "EAN",
};

export function feedUrl(apiKey: string, feedIds: string, language = "en", columns = COLUMNS): string {
  return [
    "https://productdata.awin.com/datafeed/download",
    "apikey", encodeURIComponent(apiKey),
    "language", language,
    "fid", feedIds.split(/[\s,]+/).filter(Boolean).join(","),
    "columns", columns.join(","),
    "format", "csv", "delimiter", "%2C", "compression", "gzip", "adultcontent", "0",
  ].join("/") + "/";
}

/** "Material: Steel; Weight: 2 kg" or "Material=Steel|Weight=2 kg". */
export function parseSpecString(text: string): Array<[string, string]> {
  return text
    .split(/[;|\n]+/)
    .map((part) => part.split(/[:=]/))
    .filter((kv) => kv.length >= 2)
    .map((kv) => [kv[0]!.trim(), kv.slice(1).join(":").trim()] as [string, string]);
}

export function mapAwinRow(row: Record<string, string>): ImportedProduct {
  const title = cleanLine(row.product_name, 200);
  const description = htmlToText(row.description || row.product_short_description || "");
  const specs = cleanSpecs([
    ...parseSpecString(row.specifications ?? ""),
    ...Object.entries(SPEC_COLUMNS).map(([col, label]) => [label, row[col] ?? ""] as [string, string]),
  ]);
  const stock = row.in_stock || row.stock_status || row.is_for_sale;
  const gtin = row.product_GTIN || row.ean || row.upc;
  return {
    network: "awin",
    sourceId: row.aw_product_id ?? "",
    title,
    brand: cleanLine(row.brand_name, 80) || null,
    description: description.slice(0, 8000),
    features: [],
    specs,
    images: uniqueImages([row.large_image, row.merchant_image_url, row.alternate_image, row.alternate_image_two, row.alternate_image_three, row.alternate_image_four, row.aw_image_url]),
    videos: videosFromValues(
      Object.entries(row).filter(([k]) => /video|custom/i.test(k)).map(([, v]) => v),
      title,
      "awin-feed",
    ),
    price: parsePrice(row.search_price || row.store_price),
    currency: (row.currency || "GBP").toUpperCase(),
    availability: toAvailability(stock),
    affiliateUrl: httpsUrl(row.aw_deep_link) ?? "",
    sourceUrl: httpsUrl(row.merchant_deep_link),
    merchantName: cleanLine(row.merchant_name, 80) || "Retailer",
    merchantUrl: null,
    identifiers: {
      ...(gtin ? { gtin } : {}),
      ...(row.mpn ? { mpn: row.mpn } : {}),
      ...(row.merchant_product_id ? { sku: row.merchant_product_id } : {}),
    },
  };
}

export const awin: Connector = {
  network: "awin",
  requiredEnv: ["AWIN_API_KEY"],
  async fetch(source: ImportSource, env: Env): Promise<ImportedProduct[]> {
    const feedIds = String(source.options.feedIds ?? "");
    if (!feedIds) throw new Error(`Awin source "${source.label}" has no feedIds option`);
    const response = await request(feedUrl(env.AWIN_API_KEY!, feedIds, String(source.options.language ?? "en")), {}, 3, 120_000);
    const buffer = Buffer.from(await response.arrayBuffer());
    const text = (buffer[0] === 0x1f && buffer[1] === 0x8b ? gunzipSync(buffer) : buffer).toString("utf8");

    const words = source.query.toLowerCase().split(/\s+/).filter(Boolean);
    const products: ImportedProduct[] = [];
    for (const row of parseCsv(text)) {
      const haystack = `${row.product_name} ${row.brand_name} ${row.merchant_category} ${row.keywords}`.toLowerCase();
      if (words.length && !words.every((w) => haystack.includes(w))) continue;
      const product = mapAwinRow(row);
      if (source.min_price != null && (product.price ?? 0) < source.min_price) continue;
      if (source.max_price != null && (product.price ?? Infinity) > source.max_price) continue;
      products.push(product);
      // Keep memory small on large feeds: enough candidates for the filters.
      if (products.length >= source.max_products * 10) break;
    }
    return products;
  },
};
