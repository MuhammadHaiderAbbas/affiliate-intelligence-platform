import { z } from "zod";

/** A published product the writer may feature, with facts from the catalogue only. */
export interface ProductFacts {
  id: string;
  slug: string;
  name: string;
  brand: string | null;
  category: string | null;
  categorySlug: string | null;
  summary: string | null;
  description: string | null;
  features: string[];
  specs: Record<string, string>;
  imageUrl: string | null;
  priceFrom: { amount: number; currency: string } | null;
  merchants: string[];
  hasAffiliateLink: boolean;
}

export interface ExistingArticle {
  id: string;
  type: string;
  title: string;
  slug: string;
  topicKey: string | null;
  status: string;
  publishedAt: string | null;
}

export interface SiteContext {
  products: ProductFacts[];
  categories: Array<{ name: string; slug: string }>;
  articles: ExistingArticle[];
}

export const ARTICLE_TYPES = ["insight", "guide"] as const;
export type AiArticleType = (typeof ARTICLE_TYPES)[number];
export const SECTION_PATHS: Record<string, string> = {
  insight: "articles",
  guide: "guides",
  review: "reviews",
  comparison: "comparisons",
  alternatives: "alternatives",
  deal: "deals",
};
export const articlePath = (type: string, slug: string) => `/${SECTION_PATHS[type] ?? "articles"}/${slug}/`;

// --- Model output schemas (structured outputs) ---------------------------------

export const TopicPlan = z.object({
  candidates: z.array(
    z.object({
      title: z.string().describe("Working headline, natural and specific, under 65 characters."),
      primary_keyword: z.string().describe("The search phrase a reader would type, 2 to 6 words."),
      search_intent: z.enum(["informational", "commercial", "how-to", "inspiration"]),
      type: z.enum(ARTICLE_TYPES).describe("insight = informative or creative article; guide = how to choose or how to use."),
      angle: z.string().describe("One sentence on what makes this piece useful and original."),
      product_slugs: z.array(z.string()).describe("Slugs of 1 to 4 supplied products that genuinely fit the topic. Empty only if no product fits."),
    }),
  ),
});
export type TopicPlan = z.infer<typeof TopicPlan>;
export type TopicCandidate = TopicPlan["candidates"][number];

export const ArticleDraft = z.object({
  title: z.string().describe("H1 headline, 40 to 70 characters, includes the primary keyword naturally."),
  seo_title: z.string().describe("Title tag, 30 to 60 characters."),
  seo_description: z.string().describe("Meta description, 120 to 160 characters, a clear benefit and no clickbait."),
  excerpt: z.string().describe("One or two sentence standfirst, under 220 characters."),
  body_md: z.string().describe("The article body in Markdown, starting with an intro paragraph (no H1)."),
  faq: z.array(z.object({ question: z.string(), answer: z.string() })).describe("3 to 5 questions readers search for, each answered in 2 to 4 sentences."),
  tags: z.array(z.string()).describe("3 to 6 short lowercase topic tags."),
  featured_product_slugs: z.array(z.string()).describe("Products placed with [[product:slug]] markers, in order."),
  cover_product_slug: z.string().describe("Slug of the featured product whose photo best suits the article, or an empty string."),
  cover_image_alt: z.string().describe("Alt text describing the cover image, under 120 characters."),
});
export type ArticleDraft = z.infer<typeof ArticleDraft>;

const score = z.number().int().describe("1 (poor) to 10 (excellent).");
export const Review = z.object({
  verdict: z.enum(["approve", "revise", "reject"]),
  sensitive_topic: z.boolean().describe("True if the article touches any topic the content policy forbids."),
  sensitive_details: z.string().describe("What forbidden topic was found and where, or an empty string."),
  scores: z.object({
    accuracy: score,
    helpfulness: score,
    originality: score,
    readability: score,
    seo: score,
    monetisation: score.describe("Are products placed where they genuinely help the reader, without pressure?"),
  }),
  factual_issues: z.array(z.string()).describe("Each claim that is wrong, unsupported by the product data, or not common knowledge."),
  required_changes: z.array(z.string()).describe("Concrete edits needed before publication. Empty if none."),
  summary: z.string().describe("Two sentences for the editor's log."),
});
export type Review = z.infer<typeof Review>;

export interface CheckResult {
  key: string;
  passed: boolean;
  severity: "block" | "warn";
  message: string;
}
