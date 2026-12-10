// Product identity and de-duplication.

const STOP_WORDS = new Set([
  "the", "a", "an", "and", "with", "for", "by", "new", "latest", "edition", "version",
  "uk", "gb", "official", "genuine", "review", "reviews", "best", "buy",
]);

function normalise(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Normalised brand + name, used as the unique `products.canonical_key`. */
export function canonicalKey(brand: string | null | undefined, name: string): string {
  const brandTokens = brand ? normalise(brand).split(" ").filter(Boolean) : [];
  let nameTokens = normalise(name).split(" ").filter(Boolean);
  // "Acme Acme ErgoChair" or brand repeated in the name: keep it once.
  if (brandTokens.length && nameTokens.slice(0, brandTokens.length).join(" ") === brandTokens.join(" ")) {
    nameTokens = nameTokens.slice(brandTokens.length);
  }
  const tokens = [...brandTokens, ...nameTokens].filter((t) => !STOP_WORDS.has(t));
  return tokens.join(" ");
}

export function slugify(text: string, maxLength = 80): string {
  const slug = normalise(text).replace(/\s+/g, "-").replace(/-+/g, "-");
  return slug.slice(0, maxLength).replace(/-+$/g, "") || "item";
}

function trigrams(text: string): Set<string> {
  const padded = `  ${text} `;
  const grams = new Set<string>();
  for (let i = 0; i < padded.length - 2; i++) grams.add(padded.slice(i, i + 3));
  return grams;
}

/** Jaccard similarity of character trigrams (0..1). */
export function similarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const ga = trigrams(a);
  const gb = trigrams(b);
  let shared = 0;
  for (const g of ga) if (gb.has(g)) shared++;
  return shared / (ga.size + gb.size - shared);
}

/** Model numbers ("2", "300", "x5", "2024") present in a canonical key. */
function modelTokens(key: string): Set<string> {
  return new Set(key.split(" ").filter((t) => /\d/.test(t)));
}

export interface ProductIdentity {
  id?: string;
  brand: string | null;
  name: string;
  identifiers?: Array<{ kind: string; value: string }>;
}

export const DUPLICATE_THRESHOLD = 0.8;

export function isDuplicate(a: ProductIdentity, b: ProductIdentity, threshold = DUPLICATE_THRESHOLD): boolean {
  const ids = new Set((a.identifiers ?? []).map((i) => `${i.kind}:${i.value.trim().toUpperCase()}`));
  if ((b.identifiers ?? []).some((i) => ids.has(`${i.kind}:${i.value.trim().toUpperCase()}`))) return true;

  const ka = canonicalKey(a.brand, a.name);
  const kb = canonicalKey(b.brand, b.name);
  if (ka === kb) return true;

  if (a.brand && b.brand && normalise(a.brand) !== normalise(b.brand)) return false;

  // Different model numbers mean different products, however similar the names.
  const ma = modelTokens(ka);
  const mb = modelTokens(kb);
  if (ma.size && mb.size && [...ma].sort().join() !== [...mb].sort().join()) return false;

  return similarity(ka, kb) >= threshold;
}

export function findDuplicate<T extends ProductIdentity>(candidate: ProductIdentity, existing: T[]): T | null {
  return existing.find((e) => isDuplicate(candidate, e)) ?? null;
}

/** Remove duplicates within one batch, keeping the first occurrence. */
export function dedupeBatch<T extends ProductIdentity>(items: T[]): T[] {
  const kept: T[] = [];
  for (const item of items) if (!findDuplicate(item, kept)) kept.push(item);
  return kept;
}
