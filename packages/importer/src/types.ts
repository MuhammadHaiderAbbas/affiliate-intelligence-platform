// Shapes shared by the network connectors and the importer.

export type Network = "ebay" | "amazon" | "awin" | "cj";

export type Availability = "in_stock" | "out_of_stock" | "preorder" | "unknown";

export interface Video {
  /** Watch page. */
  url: string;
  /** Player address for an iframe. */
  embedUrl: string;
  thumbnailUrl: string | null;
  title: string;
  provider: string;
  attribution: string | null;
}

/** A product as a network's official API or feed describes it. */
export interface ImportedProduct {
  network: Network;
  /** The network's own id for the item (eBay item id, ASIN, Awin/CJ product id). */
  sourceId: string;
  title: string;
  brand: string | null;
  /** Plain text, paragraphs separated by blank lines. */
  description: string;
  features: string[];
  specs: Record<string, string>;
  /** Full-size image URLs, best first, all https. */
  images: string[];
  /** Videos supplied by the network feed itself, if any. */
  videos: Video[];
  price: number | null;
  currency: string;
  availability: Availability;
  /** Tracked affiliate link that pays commission. */
  affiliateUrl: string;
  /** The merchant's own product page. */
  sourceUrl: string | null;
  merchantName: string;
  merchantUrl: string | null;
  identifiers: Partial<Record<"gtin" | "ean" | "upc" | "asin" | "mpn" | "sku", string>>;
}

/** One row of public.import_sources. */
export interface ImportSource {
  id: string;
  network: Network;
  label: string;
  query: string;
  options: Record<string, unknown>;
  category_id: string | null;
  max_products: number;
  min_price: number | null;
  max_price: number | null;
}

export interface Connector {
  network: Network;
  /** Names of the environment variables the connector needs. */
  requiredEnv: string[];
  fetch(source: ImportSource, env: Env): Promise<ImportedProduct[]>;
}

export type Env = Record<string, string | undefined>;
