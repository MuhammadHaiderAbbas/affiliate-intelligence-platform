const TWO_LEVEL_SUFFIXES = new Set([
  "co.uk", "org.uk", "ac.uk", "gov.uk", "me.uk", "ltd.uk", "plc.uk", "net.uk",
  "com.au", "net.au", "org.au", "co.nz", "co.jp", "com.br", "co.za", "co.in",
]);

export function hostnameOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
}

/** Approximate registrable domain ("reviews.example.co.uk" -> "example.co.uk"). */
export function registrableDomain(url: string): string | null {
  const host = hostnameOf(url);
  if (!host) return null;
  const parts = host.split(".");
  if (parts.length <= 2) return host;
  const lastTwo = parts.slice(-2).join(".");
  return TWO_LEVEL_SUFFIXES.has(lastTwo) ? parts.slice(-3).join(".") : lastTwo;
}

export function distinctDomains(urls: string[]): number {
  return new Set(urls.map(registrableDomain).filter((d): d is string => d !== null)).size;
}

// Large UK/US review publishers. A topic dominated by them is harder to rank for.
export const BIG_PUBLISHER_DOMAINS = new Set([
  "which.co.uk", "rtings.com", "techradar.com", "trustedreviews.com", "expertreviews.co.uk",
  "tomsguide.com", "cnet.com", "theverge.com", "wired.com", "wired.co.uk", "independent.co.uk",
  "telegraph.co.uk", "theguardian.com", "bbc.co.uk", "t3.com", "whathifi.com", "pcmag.com",
  "nytimes.com", "goodhousekeeping.com", "idealhome.co.uk", "amazon.co.uk", "amazon.com",
]);

/** Share (0..1) of result URLs that belong to large publishers. 0.5 when unknown. */
export function competitionFromUrls(urls: string[]): number {
  const domains = urls.map(registrableDomain).filter((d): d is string => d !== null);
  if (domains.length === 0) return 0.5;
  return domains.filter((d) => BIG_PUBLISHER_DOMAINS.has(d)).length / domains.length;
}
