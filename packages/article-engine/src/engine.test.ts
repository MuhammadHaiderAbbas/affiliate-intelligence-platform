import { describe, expect, it } from "vitest";
import { checkDraft, blocking, reviewChecks } from "./checks.ts";
import { filterTopics, internalLinks } from "./run.ts";
import { findSensitiveTerms, isTopicAllowed } from "./safety.ts";
import { resolveSlot } from "./slot.ts";
import { findDuplicate, slugify, topicKey, wordCount } from "./text.ts";
import type { ArticleDraft, ProductFacts, Review, SiteContext, TopicCandidate } from "./types.ts";

const product = (slug: string, extra: Partial<ProductFacts> = {}): ProductFacts => ({
  id: `id-${slug}`, slug, name: slug, brand: "Acme", category: "Kitchen", categorySlug: "kitchen", summary: null,
  description: null, features: [], specs: {}, imageUrl: `https://img.example/${slug}.jpg`, priceFrom: null,
  merchants: [], hasAffiliateLink: true, ...extra,
});

const ctx: SiteContext = {
  products: [product("air-fryer-xl"), product("chef-knife")],
  categories: [{ name: "Kitchen", slug: "kitchen" }],
  articles: [
    { id: "a1", type: "insight", title: "How to clean an air fryer properly", slug: "how-to-clean-an-air-fryer-properly", topicKey: topicKey("How to clean an air fryer properly"), status: "published", publishedAt: "2026-12-01" },
  ],
};

const topic = (title: string, extra: Partial<TopicCandidate> = {}): TopicCandidate => ({
  title, primary_keyword: title.toLowerCase(), search_intent: "informational", type: "insight", angle: "Useful.",
  product_slugs: ["air-fryer-xl"], ...extra,
});

const paragraph = "This sentence is here to give the article a realistic length for the checks to measure properly. ";
const draft = (over: Partial<ArticleDraft> = {}): ArticleDraft => ({
  title: "Air fryer recipes for busy weeknights at home",
  seo_title: "Air fryer recipes for busy weeknights",
  seo_description: "Quick, simple air fryer recipes for busy weeknights, with tips on timings, prep and the kit that makes midweek cooking easier for everyone.",
  excerpt: "Fast dinners from your air fryer, with timings and prep tips.",
  body_md: [
    "Intro paragraph. " + paragraph.repeat(20),
    "## Getting started", paragraph.repeat(20), "[[product:air-fryer-xl]]",
    "## Timings", paragraph.repeat(20), "See [our cleaning guide](/articles/how-to-clean-an-air-fryer-properly/).",
    "## Prep tips", paragraph.repeat(20), "Browse [the air fryer](/products/air-fryer-xl/).",
    "## The bottom line", paragraph.repeat(10),
  ].join("\n\n"),
  faq: [
    { question: "Q1?", answer: "A1." }, { question: "Q2?", answer: "A2." }, { question: "Q3?", answer: "A3." },
  ],
  tags: ["air fryer", "recipes", "weeknight"],
  featured_product_slugs: ["air-fryer-xl"],
  cover_product_slug: "air-fryer-xl",
  cover_image_alt: "An air fryer on a kitchen counter",
  ...over,
});
const checkCtx = {
  productSlugs: new Set(["air-fryer-xl"]),
  allowedPaths: new Set(["/articles/how-to-clean-an-air-fryer-properly/", "/products/air-fryer-xl/"]),
};

describe("content policy", () => {
  it("blocks politics, religion and ethnicity", () => {
    expect(isTopicAllowed("Best gifts for the general election night")).toBe(false);
    expect(isTopicAllowed("Christmas gift ideas for her")).toBe(false);
    expect(isTopicAllowed("Ramadan cooking essentials")).toBe(false);
    expect(isTopicAllowed("Skincare for every ethnicity")).toBe(false);
    expect(findSensitiveTerms("A parliament debate")[0]?.category).toBe("politics");
  });
  it("allows ordinary product topics", () => {
    for (const t of ["How to choose a massage gun", "Bath bombs for a relaxing evening", "Glue gun craft ideas",
      "Running shoes for your first race", "12 MP camera phones explained", "Winter gift ideas under £50"]) {
      expect(isTopicAllowed(t), t).toBe(true);
    }
  });
});

describe("text helpers", () => {
  it("slugifies", () => {
    expect(slugify("Café & Kitchen: 10 Tips!")).toBe("cafe-and-kitchen-10-tips");
  });
  it("keys topics independent of word order and filler", () => {
    expect(topicKey("How to clean an air fryer")).toBe(topicKey("Air fryer: clean it"));
  });
  it("finds near-duplicate titles", () => {
    expect(findDuplicate("How to properly clean your air fryer", "clean air fryer", ["How to clean an air fryer properly"])).not.toBeNull();
    expect(findDuplicate("Choosing a chef's knife", "chef knife", ["How to clean an air fryer properly"])).toBeNull();
  });
  it("counts words without markers", () => {
    expect(wordCount("## Hello world\n\n[[product:a-b]] one two")).toBe(4);
  });
});

describe("slots", () => {
  it("maps UK hours to slots across daylight saving", () => {
    expect(resolveSlot("auto", new Date("2026-12-10T08:05:00Z"))?.slot).toBe("morning"); // GMT
    expect(resolveSlot("auto", new Date("2026-12-10T07:05:00Z"))).toBeNull();
    expect(resolveSlot("auto", new Date("2026-07-10T07:05:00Z"))?.slot).toBe("morning"); // BST
    expect(resolveSlot("auto", new Date("2026-07-10T11:05:00Z"))?.slot).toBe("noon");
    expect(resolveSlot("auto", new Date("2026-12-10T12:05:00Z"))?.slot).toBe("noon");
    expect(resolveSlot("auto", new Date("2026-12-10T18:00:00Z"))).toBeNull();
    expect(resolveSlot("noon", new Date("2026-12-10T18:00:00Z"))).toEqual({ slot: "noon", date: "2026-12-10" });
  });
  it("uses the UK date", () => {
    expect(resolveSlot("manual", new Date("2026-07-10T23:30:00Z"))?.date).toBe("2026-07-11");
  });
});

describe("topic filter", () => {
  it("drops blocked, duplicate and product-less topics", () => {
    const { accepted, rejected } = filterTopics([
      topic("Air fryer recipes for busy weeknights"),
      topic("How to clean an air fryer properly"),
      topic("Election night snacks in the air fryer"),
      topic("Sharpening a kitchen knife", { product_slugs: ["unknown"] }),
      topic("Knife skills for beginners", { product_slugs: ["chef-knife", "made-up"] }),
    ], ctx);
    expect(accepted.map((a) => a.title)).toEqual(["Air fryer recipes for busy weeknights", "Knife skills for beginners"]);
    expect(accepted[1]!.product_slugs).toEqual(["chef-knife"]);
    expect(rejected).toHaveLength(3);
  });
  it("offers related articles, products and categories as links", () => {
    const links = internalLinks(ctx, topic("Air fryer recipes")).map((l) => l.path);
    expect(links).toContain("/articles/how-to-clean-an-air-fryer-properly/");
    expect(links).toContain("/products/air-fryer-xl/");
    expect(links).toContain("/categories/kitchen/");
  });
});

describe("draft checks", () => {
  it("passes a well-formed draft", () => {
    expect(blocking(checkDraft(draft(), checkCtx))).toEqual([]);
  });
  it("blocks policy terms, external links, unknown products and bad SEO lengths", () => {
    const failed = blocking(checkDraft(draft({
      body_md: draft().body_md + "\n\nA church bake sale. [Buy](https://amazon.co.uk/x) and [old](/articles/missing/)\n\n[[product:other]]",
      seo_title: "x",
    }), checkCtx)).map((c) => c.key);
    expect(failed).toEqual(expect.arrayContaining(["content_policy", "no_external_links", "internal_links_valid", "product_markers", "seo_title"]));
  });
  it("matches banned phrases as words only", () => {
    const keys = (body: string) => blocking(checkDraft(draft({ body_md: draft().body_md + body }), checkCtx)).map((c) => c.key);
    expect(keys(" It secures the lid.")).not.toContain("banned_phrases");
    expect(keys(" Results guaranteed.")).toContain("banned_phrases");
  });
});

describe("review gate", () => {
  const review = (over: Partial<Review> = {}): Review => ({
    verdict: "approve", sensitive_topic: false, sensitive_details: "",
    scores: { accuracy: 9, helpfulness: 8, originality: 8, readability: 9, seo: 8, monetisation: 8 },
    factual_issues: [], required_changes: [], summary: "Good.", ...over,
  });
  it("approves only clean, high-scoring reviews", () => {
    expect(reviewChecks(review()).approved).toBe(true);
    expect(reviewChecks(review({ factual_issues: ["Wrong wattage"] })).approved).toBe(false);
    expect(reviewChecks(review({ sensitive_topic: true })).approved).toBe(false);
    expect(reviewChecks(review({ scores: { ...review().scores, originality: 6 } })).approved).toBe(false);
    expect(reviewChecks(review({ verdict: "revise" })).approved).toBe(false);
  });
});
