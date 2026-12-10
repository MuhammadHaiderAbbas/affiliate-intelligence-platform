// Catalogue helpers shared by the product, category and retailer pages.
// canonicalKey and slugify match supabase/functions/_shared/core/dedupe.ts,
// so products added here de-duplicate against imported and discovered ones.

const STOP_WORDS = new Set([
  "the", "a", "an", "and", "with", "for", "by", "new", "latest", "edition", "version",
  "uk", "gb", "official", "genuine", "review", "reviews", "best", "buy",
]);

function normalise(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Normalised brand + name, the unique `products.canonical_key`. */
export function canonicalKey(brand: string | null | undefined, name: string): string {
  const brandTokens = brand ? normalise(brand).split(" ").filter(Boolean) : [];
  let nameTokens = normalise(name).split(" ").filter(Boolean);
  if (brandTokens.length && nameTokens.slice(0, brandTokens.length).join(" ") === brandTokens.join(" ")) {
    nameTokens = nameTokens.slice(brandTokens.length);
  }
  const tokens = [...brandTokens, ...nameTokens].filter((t) => !STOP_WORDS.has(t));
  return tokens.join(" ") || normalise(name) || "item";
}

export function slugify(text: string, maxLength = 80): string {
  const slug = normalise(text).replace(/\s+/g, "-").replace(/-+/g, "-");
  return slug.slice(0, maxLength).replace(/-+$/g, "") || "item";
}

/** The GitHub Actions workflow that rebuilds the public site. */
export const SITE_REBUILD_URL =
  "https://github.com/MuhammadHaiderAbbas/affiliate-intelligence-platform/actions/workflows/deploy-github-pages.yml";
