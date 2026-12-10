// What an imported product needs before it is listed on the storefront.
import type { ImportedProduct, Video } from "./types.ts";

export const MIN_IMAGES = 3;
export const MIN_VIDEOS = 1;
export const MIN_DESCRIPTION_CHARS = 120;
export const MIN_SPECS = 3;

/**
 * Products the site never lists: adult, weapons, tobacco and vaping, drugs,
 * gambling, and political, religious or ethnic merchandise. Matching is on
 * whole words in the title, brand and category-like specs.
 */
const BLOCKED = [
  // adult
  "adult toy", "sex toy", "erotic", "lingerie", "fetish", "xxx", "porn",
  // weapons
  "firearm", "handgun", "rifle", "shotgun", "ammunition", "ammo", "crossbow", "knuckle duster", "stun gun", "taser", "pepper spray", "combat knife", "machete",
  // tobacco, vaping, drugs
  "cigarette", "cigar", "tobacco", "vape", "vaping", "e-liquid", "nicotine", "cannabis", "cbd", "thc", "kratom", "grinder for herbs",
  // gambling
  "casino", "betting", "slot machine", "poker chips",
  // politics, religion, ethnicity
  "election", "campaign merch", "political", "maga", "trump", "biden", "party flag", "propaganda",
  "religious", "bible", "quran", "koran", "torah", "rosary", "prayer mat", "crucifix", "hijab", "kippah",
  "nazi", "confederate", "racist", "white power",
  // regulated health claims
  "weight loss pill", "diet pill", "fat burner", "testosterone booster", "prescription",
];

const BLOCKED_RE = new RegExp(`\\b(${BLOCKED.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "\\s+")).join("|")})\\b`, "i");

export function blockedTerm(product: Pick<ImportedProduct, "title" | "brand" | "specs">): string | null {
  const haystack = [
    product.title,
    product.brand ?? "",
    ...Object.entries(product.specs)
      .filter(([k]) => /type|category|department|genre|theme/i.test(k))
      .map(([, v]) => v),
  ].join(" \n ");
  return haystack.match(BLOCKED_RE)?.[1]?.toLowerCase() ?? null;
}

export interface Verdict {
  ok: boolean;
  reasons: string[];
}

/**
 * Everything a listing needs, apart from the video, which is looked up after
 * this check passes (so the YouTube quota is only spent on good products).
 */
export function checkListing(p: ImportedProduct): Verdict {
  const reasons: string[] = [];
  const blocked = blockedTerm(p);
  if (blocked) reasons.push(`blocked topic: ${blocked}`);
  if (!p.title || p.title.length < 6) reasons.push("no title");
  if (!p.brand) reasons.push("no brand");
  if (p.images.length < MIN_IMAGES) reasons.push(`only ${p.images.length} images`);
  if (p.description.length < MIN_DESCRIPTION_CHARS && p.features.length < 3) reasons.push("description too short");
  if (Object.keys(p.specs).length < MIN_SPECS) reasons.push(`only ${Object.keys(p.specs).length} specs`);
  if (p.price == null || p.price <= 0) reasons.push("no price");
  if (!/^https:\/\//.test(p.affiliateUrl)) reasons.push("no affiliate link");
  if (p.availability === "out_of_stock") reasons.push("out of stock");
  return { ok: reasons.length === 0, reasons };
}

export function hasEnoughVideos(videos: Video[]): boolean {
  return videos.length >= MIN_VIDEOS;
}

/** Short reason code for the run summary ("only 2 images" → "too few images"). */
export function reasonCode(reason: string): string {
  if (reason.startsWith("only") && reason.endsWith("images")) return "too few images";
  if (reason.startsWith("only") && reason.endsWith("specs")) return "too few specs";
  if (reason.startsWith("blocked topic")) return "blocked topic";
  return reason;
}
