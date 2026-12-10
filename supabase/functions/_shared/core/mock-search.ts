// Deterministic, offline search provider for development and tests. Every URL
// is on example.com/.org/.net and every product is fictional. Evidence from
// this provider is tagged "mock" and the quality gate refuses to publish it.

import { slugify } from "./dedupe.ts";
import type { SearchResult } from "./types.ts";

const CATALOGUE: Array<{ match: RegExp; items: Array<[string, string]> }> = [
  { match: /chair|desk|office|ergonomic/i, items: [["Acme", "ErgoChair Pro"], ["Northwind", "PostureSeat 2"], ["Fabrikam", "TaskChair Lite"]] },
  { match: /headphone|earbud|audio|speaker/i, items: [["Sonora", "Quiet ANC Headphones"], ["Contoso", "BudsAir 3"], ["Northwind", "BassBox Mini"]] },
  { match: /purifier|air quality|humidifier/i, items: [["Fabrikam", "PureAir 300"], ["Acme", "CleanBreeze 2"], ["Contoso", "AirGuard Max"]] },
  { match: /kitchen|coffee|blender|kettle/i, items: [["Contoso", "BrewMaster 5"], ["Acme", "BlendPro 900"], ["Fabrikam", "QuickBoil 2"]] },
  { match: /./, items: [["Acme", "Gadget One"], ["Northwind", "Gadget Two"], ["Contoso", "Gadget Three"]] },
];

const FEATURES = [
  "comes with a two-year manufacturer warranty",
  "weighs 2.1 kg",
  "offers up to 30 hours of battery life",
  "includes adjustable lumbar support",
  "charges over USB-C",
  "is rated for rooms up to 40 square metres",
  "uses a washable pre-filter",
  "has five height memory presets",
  "supports Bluetooth 5.3",
  "is made with 40% recycled plastic",
];

export function hash32(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

export function mockFeatures(productKey: string, count = 3): string[] {
  const start = hash32(productKey) % FEATURES.length;
  return Array.from({ length: count }, (_, i) => FEATURES[(start + i * 3) % FEATURES.length]!);
}

function findProduct(query: string): [string, string] | null {
  const q = query.toLowerCase();
  for (const group of CATALOGUE) {
    for (const item of group.items) {
      if (q.includes(`${item[0]} ${item[1]}`.toLowerCase()) || q.includes(item[1].toLowerCase())) return item;
    }
  }
  return null;
}

export function mockSearch(query: string, maxResults = 5): SearchResult[] {
  const product = findProduct(query);
  if (product) {
    const [brand, name] = product;
    const slug = slugify(`${brand} ${name}`);
    const [f1, f2, f3] = mockFeatures(slug);
    return [
      { url: `https://specs.example.com/${slug}`, title: `${brand} ${name} specifications`, snippet: `The ${brand} ${name} ${f1}.`, rank: 1 },
      { url: `https://reviews.example.org/${slug}`, title: `${brand} ${name} review`, snippet: `In our testing, the ${brand} ${name} ${f2}.`, rank: 2 },
      { url: `https://forum.example.net/${slug}`, title: `${brand} ${name} owners discuss`, snippet: `Owners report that the ${brand} ${name} ${f3}.`, rank: 3 },
    ].slice(0, maxResults);
  }
  const group = CATALOGUE.find((g) => g.match.test(query)) ?? CATALOGUE[CATALOGUE.length - 1]!;
  return group.items.slice(0, maxResults).map(([brand, name], i) => {
    const slug = slugify(`${brand} ${name}`);
    return {
      url: `https://reviews.example.org/${slug}`,
      title: `${brand} ${name} review: tested and rated`,
      snippet: `Hands-on review of the ${brand} ${name}, which ${mockFeatures(slug, 1)[0]}.`,
      rank: i + 1,
    };
  });
}
