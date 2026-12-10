// Text helpers: slugs, topic keys and similarity for duplicate detection.

const STOP_WORDS = new Set([
  "a", "an", "and", "the", "of", "for", "to", "in", "on", "with", "your", "you", "how", "what", "why", "when",
  "which", "best", "guide", "tips", "ways", "is", "are", "do", "does", "can", "at", "by", "from", "it", "its",
  "this", "that", "every", "ultimate", "complete", "simple", "easy", "really", "need", "know", "2025", "2026", "2027",
]);

export function slugify(text: string, max = 80): string {
  const slug = text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (slug.length <= max) return slug;
  return slug.slice(0, max).replace(/-[^-]*$/, "") || slug.slice(0, max);
}

const stem = (w: string) => (w.length > 4 ? w.replace(/(ing|es|s)$/, "") : w);

/** Significant, stemmed words of a title, used to compare topics. */
export function topicTokens(text: string): string[] {
  return [...new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9 ]+/g, " ")
      .split(/\s+/)
      .filter((w) => w.length > 1 && !STOP_WORDS.has(w))
      .map(stem),
  )].sort();
}

/** Stable key for a topic: its sorted significant words. Unique in the database. */
export const topicKey = (text: string) => topicTokens(text).join("-").slice(0, 200);

/** Jaccard similarity of two titles' significant words (0 to 1). */
export function similarity(a: string, b: string): number {
  const x = new Set(topicTokens(a));
  const y = new Set(topicTokens(b));
  if (x.size === 0 || y.size === 0) return 0;
  let shared = 0;
  for (const w of x) if (y.has(w)) shared++;
  return shared / (x.size + y.size - shared);
}

export const DUPLICATE_THRESHOLD = 0.6;

/** The most similar earlier title, if it is close enough to count as a duplicate. */
export function findDuplicate(title: string, keyword: string, existing: string[]): string | null {
  let best: { title: string; score: number } | null = null;
  for (const other of existing) {
    const score = Math.max(similarity(title, other), similarity(keyword, other));
    if (!best || score > best.score) best = { title: other, score };
  }
  return best && best.score >= DUPLICATE_THRESHOLD ? best.title : null;
}

export const wordCount = (markdown: string) =>
  markdown.replace(/\[\[product:[a-z0-9-]+\]\]/g, " ").replace(/[#>*_`[\]()|-]/g, " ").split(/\s+/).filter(Boolean).length;
