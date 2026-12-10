import type { APIRoute } from "astro";
import { articlePath, markdownToText } from "@aip/shared";
import { getContent } from "../lib/content";

const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** RSS feed of the 50 newest articles, for readers and search engines. */
export const GET: APIRoute = async ({ site }) => {
  const content = await getContent();
  const base = site?.toString().replace(/\/$/, "") ?? "";
  const items = content.articles.slice(0, 50).map((a) => {
    const link = `${base}${articlePath(a.type, a.slug)}`;
    const summary = a.excerpt ?? markdownToText(a.bodyMd).slice(0, 280);
    return [
      "    <item>",
      `      <title>${escape(a.title)}</title>`,
      `      <link>${escape(link)}</link>`,
      `      <guid isPermaLink="true">${escape(link)}</guid>`,
      a.publishedAt ? `      <pubDate>${new Date(a.publishedAt).toUTCString()}</pubDate>` : "",
      `      <description>${escape(summary)}</description>`,
      ...(a.tags ?? []).map((t) => `      <category>${escape(t)}</category>`),
      "    </item>",
    ].filter(Boolean).join("\n");
  });
  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    "  <channel>",
    `    <title>${escape(content.site.brandName)}</title>`,
    `    <link>${escape(base)}/</link>`,
    `    <description>${escape(content.site.tagline ?? "Guides, ideas and tips")}</description>`,
    "    <language>en-gb</language>",
    `    <atom:link href="${escape(base)}/rss.xml" rel="self" type="application/rss+xml" />`,
    ...items,
    "  </channel>",
    "</rss>",
    "",
  ].join("\n");
  return new Response(xml, { headers: { "Content-Type": "application/rss+xml; charset=utf-8" } });
};
