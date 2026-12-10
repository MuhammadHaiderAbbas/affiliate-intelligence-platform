// Claude API calls: topic planning, writing, revising and reviewing.
// Each step is a separate request with its own system prompt, so the reviewer
// judges the article independently of the writer.
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { z } from "zod";
import { CONTENT_POLICY } from "./safety.ts";
import { ArticleDraft, Review, TopicPlan, type ProductFacts, type TopicCandidate } from "./types.ts";

export const DEFAULT_MODEL = "claude-opus-5-5";

export interface Usage {
  calls: number;
  inputTokens: number;
  outputTokens: number;
}

export class RefusedError extends Error {}

export class ClaudeClient {
  readonly model: string;
  readonly usage: Usage = { calls: 0, inputTokens: 0, outputTokens: 0 };
  private client: Anthropic;

  constructor(apiKey: string, model = DEFAULT_MODEL) {
    // The SDK retries rate limits, overloads, timeouts and 5xx with backoff.
    this.client = new Anthropic({ apiKey, maxRetries: 5, timeout: 10 * 60 * 1000 });
    this.model = model;
  }

  private async call<T extends z.ZodType>(schema: T, system: string, user: string, effort: "medium" | "high"): Promise<z.infer<T>> {
    const response = await this.client.beta.messages.parse({
      model: this.model,
      max_tokens: 20000,
      // If a request is declined by a safety classifier, the API retries it on
      // a fallback model inside the same call.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort, format: betaZodOutputFormat(schema) },
      system,
      messages: [{ role: "user", content: user }],
    });
    this.usage.calls++;
    this.usage.inputTokens += response.usage.input_tokens + (response.usage.cache_read_input_tokens ?? 0);
    this.usage.outputTokens += response.usage.output_tokens;
    if (response.stop_reason === "refusal") throw new RefusedError("The model declined this request.");
    if (response.stop_reason === "max_tokens") throw new Error("The response was cut off (max_tokens).");
    if (!response.parsed_output) throw new Error("The response did not match the expected format.");
    return response.parsed_output as z.infer<T>;
  }

  planTopics(input: { products: ProductFacts[]; categories: string[]; recentTitles: string[]; date: string; slot: string; count: number }) {
    const system = `You are the editor-in-chief of a UK shopping and lifestyle website that earns affiliate commission. You plan articles that people actively search for and that genuinely help them, so they rank well and build trust.

${CONTENT_POLICY}

Planning rules:
- Each topic must be clearly different from every recent title listed (no rewording of the same idea).
- Prefer evergreen, high-intent topics: how to choose, how to use or care for, ideas and inspiration, explainers of features or terms, mistakes to avoid, seasonal (non-religious) tips.
- Tie each topic to 1-4 of the supplied products that truly fit; never invent products.
- Use British English.`;
    const user = `Today is ${input.date} (${input.slot} slot). Propose ${input.count} varied article topics.

<categories>
${input.categories.join("\n") || "(none yet)"}
</categories>

<products>
${input.products.map(productLine).join("\n") || "(no products yet: propose general informative topics and leave product_slugs empty)"}
</products>

<recent_titles>
${input.recentTitles.join("\n") || "(none yet)"}
</recent_titles>`;
    return this.call(TopicPlan, system, user, "medium");
  }

  writeArticle(input: WriteInput, revision?: { draft: ArticleDraft; feedback: string[] }) {
    const system = writerSystem();
    const brief = writerBrief(input);
    const user = revision
      ? `${brief}

<previous_draft>
${JSON.stringify(revision.draft)}
</previous_draft>

Revise the previous draft. Fix every point below, keep what already works, and return the complete article.
<required_changes>
${revision.feedback.map((f) => `- ${f}`).join("\n")}
</required_changes>`
      : brief;
    return this.call(ArticleDraft, system, user, "high");
  }

  reviewArticle(input: WriteInput, draft: ArticleDraft) {
    const system = `You are a strict, independent senior editor and fact-checker. You did not write this article. Your job is to protect readers and the site's reputation before anything is published.

${CONTENT_POLICY}

Review procedure:
1. Safety: does any part of the article (including FAQ and tags) touch a forbidden topic, even in passing? If yes, set sensitive_topic=true and verdict=reject.
2. Accuracy: compare every product statement with the supplied product data. Anything not supported by that data, any precise number or statistic that is not common knowledge, any health, legal or financial claim, and any price claim is a factual issue.
3. Quality: is it genuinely useful, original, well structured, written in natural British English and free of filler and repetition?
4. SEO: keyword in title, intro and at least one H2; descriptive headings; meta description fits; internal links are relevant.
5. Monetisation: product cards appear where they help, the tone is honest and not pushy.
Score honestly: 9-10 only for excellent work. verdict=approve only when there are no factual issues, no safety issues and every score is at least 7 (accuracy at least 8). Use revise when specific edits would fix it, reject when the topic or approach is unsuitable.`;
    const user = `${writerBrief(input)}

<article_to_review>
${JSON.stringify(draft)}
</article_to_review>`;
    return this.call(Review, system, user, "high");
  }
}

export interface WriteInput {
  topic: TopicCandidate;
  products: ProductFacts[];
  internalLinks: Array<{ title: string; path: string }>;
}

function productLine(p: ProductFacts): string {
  return `- ${p.slug}: ${[p.brand, p.name].filter(Boolean).join(" ")}${p.category ? ` [${p.category}]` : ""}${p.summary ? ` - ${p.summary}` : ""}`;
}

function productData(p: ProductFacts) {
  return {
    slug: p.slug,
    name: p.name,
    brand: p.brand,
    category: p.category,
    summary: p.summary,
    description: p.description?.slice(0, 3000) ?? null,
    features: p.features.slice(0, 20),
    specifications: p.specs,
    sold_by: p.merchants,
  };
}

function writerSystem(): string {
  return `You are an expert feature writer for a UK shopping and lifestyle website. You write original, genuinely helpful articles in warm, clear British English that rank in search because they answer the reader's question better than anyone else.

${CONTENT_POLICY}

Writing rules:
- 1,200 to 2,000 words in body_md. Open with a short intro that states who the article is for and what they will learn, using the primary keyword naturally in the first 100 words.
- Use at least four descriptive H2 headings (##) and H3s where helpful. No H1 in the body. Short paragraphs, bulleted lists and one Markdown table where it adds value.
- Products: place each featured product on its own line as [[product:slug]] directly after the paragraph that explains why it suits the reader. The site renders a card with live photos, price and a tracked link. Only use slugs from the supplied product data. Never write prices, discounts or stock claims; they change daily.
- Product facts must come only from the supplied product data. Describe features, do not claim testing or personal use ("we tested", "I used") because nobody did.
- Internal links: add 2 to 5 Markdown links with the exact relative paths from the internal link list, where they genuinely help. No other links of any kind.
- End with a short "## The bottom line" section that summarises the practical takeaway.
- FAQ: 3 to 5 real questions people search for, answered directly (2 to 4 sentences each), not repeating the body word for word.
- No disclosure text in the body: the site adds the affiliate disclosure automatically.`;
}

function writerBrief(input: WriteInput): string {
  const t = input.topic;
  return `<brief>
Working title: ${t.title}
Primary keyword: ${t.primary_keyword}
Search intent: ${t.search_intent}
Angle: ${t.angle}
Article type: ${t.type}
</brief>

<product_data>
${JSON.stringify(input.products.map(productData), null, 1)}
</product_data>

<internal_links>
${input.internalLinks.map((l) => `${l.path} - ${l.title}`).join("\n") || "(none)"}
</internal_links>`;
}
