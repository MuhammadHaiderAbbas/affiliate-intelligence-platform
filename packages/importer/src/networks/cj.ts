// CJ Affiliate, through the Product Feed GraphQL API (ads.api.cj.com/query).
// Needs a personal access token (developers.cj.com), your publisher company id,
// and the website id (PID) that the tracked links are made for. Only
// advertisers you have joined are searched.
import { postJson } from "../http.ts";
import { cleanLine, cleanSpecs, htmlToText, httpsUrl, parsePrice, toAvailability, uniqueImages } from "../text.ts";
import type { Connector, Env, ImportSource, ImportedProduct } from "../types.ts";
import { videosFromValues } from "../video.ts";

const QUERY = `query Products($companyId: ID!, $keywords: [String!], $limit: Int, $offset: Int, $partnerIds: [ID!], $pid: ID!) {
  shoppingProducts(companyId: $companyId, keywords: $keywords, limit: $limit, offset: $offset, partnerIds: $partnerIds, partnerStatus: JOINED) {
    totalCount
    resultList {
      id title description brand gtin mpn link imageLink additionalImageLink
      advertiserName availability condition productType color size material
      price { amount currency }
      linkCode(pid: $pid) { clickUrl }
    }
  }
}`;

interface CjProduct {
  id: string;
  title?: string;
  description?: string;
  brand?: string;
  gtin?: string;
  mpn?: string;
  link?: string;
  imageLink?: string;
  additionalImageLink?: string[] | string;
  advertiserName?: string;
  availability?: string;
  condition?: string;
  productType?: string[] | string;
  color?: string;
  size?: string;
  material?: string;
  price?: { amount?: string; currency?: string };
  linkCode?: { clickUrl?: string };
}

const list = (v: string[] | string | undefined) => (Array.isArray(v) ? v : v ? v.split(",") : []);

export function mapCjProduct(p: CjProduct): ImportedProduct {
  const title = cleanLine(p.title, 200);
  return {
    network: "cj",
    sourceId: p.id,
    title,
    brand: cleanLine(p.brand, 80) || null,
    description: htmlToText(p.description ?? "").slice(0, 8000),
    features: [],
    specs: cleanSpecs([
      ["Colour", p.color], ["Size", p.size], ["Material", p.material], ["Condition", p.condition],
      ["Product type", list(p.productType).join(" › ")], ["MPN", p.mpn], ["GTIN", p.gtin],
    ]),
    images: uniqueImages([p.imageLink, ...list(p.additionalImageLink)]),
    videos: videosFromValues([p.description ?? ""], title, "cj-feed"),
    price: parsePrice(p.price?.amount),
    currency: (p.price?.currency ?? "USD").toUpperCase(),
    availability: toAvailability(p.availability),
    affiliateUrl: httpsUrl(p.linkCode?.clickUrl) ?? "",
    sourceUrl: httpsUrl(p.link),
    merchantName: cleanLine(p.advertiserName, 80) || "Retailer",
    merchantUrl: null,
    identifiers: { ...(p.gtin ? { gtin: p.gtin } : {}), ...(p.mpn ? { mpn: p.mpn } : {}) },
  };
}

export const cj: Connector = {
  network: "cj",
  requiredEnv: ["CJ_ACCESS_TOKEN", "CJ_COMPANY_ID", "CJ_WEBSITE_ID"],
  async fetch(source: ImportSource, env: Env): Promise<ImportedProduct[]> {
    const partnerIds = String(source.options.advertiserIds ?? "").split(/[\s,]+/).filter(Boolean);
    const data = await postJson<{ data?: { shoppingProducts?: { resultList?: CjProduct[] } }; errors?: Array<{ message: string }> }>(
      "https://ads.api.cj.com/query",
      {
        query: QUERY,
        variables: {
          companyId: env.CJ_COMPANY_ID,
          pid: env.CJ_WEBSITE_ID,
          keywords: source.query ? source.query.split(/\s+/).filter(Boolean) : null,
          limit: Math.min(1000, source.max_products * 5),
          offset: 0,
          partnerIds: partnerIds.length ? partnerIds : null,
        },
      },
      { authorization: `Bearer ${env.CJ_ACCESS_TOKEN}` },
    );
    if (data.errors?.length) throw new Error(`CJ: ${data.errors.map((e) => e.message).join("; ")}`);
    return (data.data?.shoppingProducts?.resultList ?? [])
      .map(mapCjProduct)
      .filter((p) => (source.min_price == null || (p.price ?? 0) >= source.min_price) && (source.max_price == null || (p.price ?? Infinity) <= source.max_price));
  },
};
