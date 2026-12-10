// Text and URL helpers for network data.
import type { Availability } from "./types.ts";

const ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—",
  hellip: "…", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", trade: "™", reg: "®", copy: "©", deg: "°",
};

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
    if (code[0] === "#") {
      const n = code[1]?.toLowerCase() === "x" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : "";
    }
    return ENTITIES[code.toLowerCase()] ?? whole;
  });
}

/**
 * Seller descriptions are HTML, sometimes with scripts and styles. Keep the
 * words only: block elements become paragraph breaks, list items bullets.
 */
export function htmlToText(html: string): string {
  const text = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|iframe|object|svg|head)\b[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<li\b[^>]*>/gi, "\n• ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/?(p|div|section|article|h[1-6]|ul|ol|table|tr|blockquote)\b[^>]*>/gi, "\n\n")
    .replace(/<\/t[dh]>/gi, " ")
    .replace(/<[^>]+>/g, " ");
  return tidy(decodeEntities(text));
}

/** Collapse whitespace, keep paragraph breaks, drop empty lines. */
export function tidy(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .split(/\n{2,}/)
    .map((para) =>
      para
        .split("\n")
        .map((line) => line.replace(/[ \t\u00a0]+/g, " ").trim())
        .filter(Boolean)
        .join("\n"),
    )
    .filter(Boolean)
    .join("\n\n")
    .trim();
}

export function cleanLine(text: string | null | undefined, max = 300): string {
  if (!text) return "";
  return decodeEntities(text).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

/** https URL or null. http is upgraded; other schemes are refused. */
export function httpsUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const value = raw.trim();
  if (!value) return null;
  try {
    const url = new URL(value.startsWith("//") ? `https:${value}` : value);
    if (url.protocol === "http:") url.protocol = "https:";
    if (url.protocol !== "https:") return null;
    return url.toString();
  } catch {
    return null;
  }
}

/** Distinct https image URLs, in order. Placeholder and 1-pixel images are dropped. */
export function uniqueImages(urls: Array<string | null | undefined>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of urls) {
    const url = httpsUrl(raw);
    if (!url) continue;
    if (/(spacer|pixel|placeholder|no[-_]?image|blank)\.(gif|png|jpe?g)/i.test(url)) continue;
    // The same picture in two sizes often differs only by a size suffix.
    const key = url.toLowerCase().replace(/[?#].*$/, "").replace(/(_sl\d+_|_ac_[a-z0-9_]+_|s-l\d+)/g, "");
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(url);
  }
  return out;
}

export function parsePrice(value: unknown): number | null {
  if (value == null || value === "") return null;
  if (typeof value === "number") return Number.isFinite(value) && value >= 0 ? Math.round(value * 100) / 100 : null;
  const n = Number(String(value).replace(/[^0-9.]/g, ""));
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
}

export function toAvailability(value: unknown): Availability {
  const v = String(value ?? "").toLowerCase().replace(/[\s_-]+/g, "");
  if (!v) return "unknown";
  if (["0", "no", "false", "soldout", "unavailable"].includes(v) || v.includes("outofstock")) return "out_of_stock";
  if (v.includes("preorder") || v.includes("backorder")) return "preorder";
  if (["1", "yes", "true", "available"].includes(v) || v.includes("instock")) return "in_stock";
  return "unknown";
}

/** Keep specs readable: short labels, short single-line values, no duplicates. */
export function cleanSpecs(entries: Array<[string, unknown]>): Record<string, string> {
  const specs: Record<string, string> = {};
  for (const [rawKey, rawValue] of entries) {
    const key = cleanLine(rawKey, 60);
    const value = Array.isArray(rawValue) ? rawValue.map((v) => cleanLine(String(v), 200)).filter(Boolean).join(", ") : cleanLine(String(rawValue ?? ""), 300);
    if (!key || !value || key.toLowerCase() === value.toLowerCase()) continue;
    if (/^(n\/?a|none|null|undefined|-|does not apply|unbranded)$/i.test(value)) continue;
    if (Object.keys(specs).some((k) => k.toLowerCase() === key.toLowerCase())) continue;
    specs[key] = value;
    if (Object.keys(specs).length >= 60) break;
  }
  return specs;
}
