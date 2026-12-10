import type { APIRoute } from "astro";
import { articlePath, categoryPath, productPath, SECTIONS } from "@aip/shared";
import { getContent } from "../lib/content";

const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");

export const GET: APIRoute = async ({ site }) => {
  const content = await getContent();
  const base = site?.toString().replace(/\/$/, "") ?? "";
  const entries: Array<{ path: string; lastmod?: string | null }> = [
    { path: "/" },
    ...["/categories/", "/products/", "/search/", "/about/", "/methodology/", "/affiliate-disclosure/", "/pricing/", "/privacy/", "/cookies/", "/terms/"].map((path) => ({ path })),
    ...SECTIONS.map((s) => ({ path: `/${s.path}/` })),
    ...content.categories.map((c) => ({ path: categoryPath(c.slug) })),
    ...content.products.map((p) => ({ path: productPath(p.slug), lastmod: p.lastVerifiedAt })),
    ...content.articles.map((a) => ({ path: articlePath(a.type, a.slug), lastmod: a.updatedAt })),
  ];
  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...entries.map((e) => `  <url><loc>${escape(base + e.path)}</loc>${e.lastmod ? `<lastmod>${e.lastmod.slice(0, 10)}</lastmod>` : ""}</url>`),
    "</urlset>",
    "",
  ].join("\n");
  return new Response(xml, { headers: { "Content-Type": "application/xml; charset=utf-8" } });
};
