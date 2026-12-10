import type { APIRoute } from "astro";
import { articlePath, markdownToText, productFullName, productPath, sectionForType } from "@aip/shared";
import { getContent } from "../lib/content";

export interface SearchEntry {
  url: string;
  title: string;
  kind: string;
  text: string;
}

export const GET: APIRoute = async () => {
  const content = await getContent();
  const entries: SearchEntry[] = [
    ...content.articles.map((a) => ({
      url: articlePath(a.type, a.slug),
      title: a.title,
      kind: sectionForType(a.type).label.replace(/s$/, ""),
      text: `${a.excerpt ?? ""} ${markdownToText(a.bodyMd)}`.slice(0, 1500),
    })),
    ...content.products.map((p) => ({
      url: productPath(p.slug),
      title: productFullName(p),
      kind: "Product",
      text: `${p.summary ?? ""} ${p.description ?? ""}`.slice(0, 600),
    })),
  ];
  return new Response(JSON.stringify(entries), { headers: { "Content-Type": "application/json" } });
};
