// Shapes of published content as the public site uses it.
import type { ArticleType } from "./routes.ts";

export interface SiteInfo {
  brandName: string;
  tagline: string | null;
}

export interface Category {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  riskClass: string;
  sortOrder: number;
}

export interface Offer {
  id: string;
  merchantName: string;
  price: number | null;
  currency: string;
  availability: string;
  lastCheckedAt: string | null;
  /** Tracked /go/ link slug when an approved programme exists. */
  linkSlug: string | null;
  url: string;
}

export interface Product {
  id: string;
  categoryId: string | null;
  brand: string | null;
  name: string;
  slug: string;
  summary: string | null;
  description: string | null;
  imageUrl: string | null;
  lastVerifiedAt: string | null;
  publishedAt: string | null;
  offers: Offer[];
}

export interface ArticleSource {
  position: number;
  url: string;
  title: string | null;
}

export interface Article {
  id: string;
  type: ArticleType;
  title: string;
  slug: string;
  excerpt: string | null;
  bodyMd: string;
  seoTitle: string | null;
  seoDescription: string | null;
  authorLabel: string;
  publishedAt: string | null;
  updatedAt: string;
  products: Array<{ productId: string; position: number; verdict: string | null }>;
  sources: ArticleSource[];
  /** Fields below are set on AI articles; older rows and demo content may omit them. */
  origin?: "staff" | "pipeline" | "ai";
  tags?: string[];
  faq?: ArticleFaq[];
  coverImageUrl?: string | null;
  coverImageAlt?: string | null;
  readingMinutes?: number | null;
}

export interface ArticleFaq {
  question: string;
  answer: string;
}

export interface Disclosure {
  key: string;
  title: string;
  bodyMd: string;
}

export interface SiteContent {
  site: SiteInfo;
  categories: Category[];
  products: Product[];
  articles: Article[];
  disclosures: Disclosure[];
  /** True when the build used built-in demo content instead of Supabase. */
  demo: boolean;
  builtAt: string;
}

export const productFullName = (p: Pick<Product, "brand" | "name">) => [p.brand, p.name].filter(Boolean).join(" ");
