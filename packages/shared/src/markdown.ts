// Markdown rendering for agent-written content. Raw HTML is escaped (never
// rendered), only http(s), relative, anchor and mailto links survive, and
// external links get rel="nofollow noopener".
import { Marked, type Tokens } from "marked";

const ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (c) => ENTITIES[c]!);

const SAFE_LINK = /^(https?:\/\/|\/(?!\/)|#|mailto:)/i;

const marked = new Marked({
  gfm: true,
  breaks: false,
  renderer: {
    html(token: Tokens.HTML | Tokens.Tag) {
      return escapeHtml(token.text);
    },
    link(token: Tokens.Link) {
      const text = this.parser.parseInline(token.tokens);
      const href = token.href.trim();
      if (!SAFE_LINK.test(href)) return text;
      const external = /^https?:\/\//i.test(href);
      const title = token.title ? ` title="${escapeHtml(token.title)}"` : "";
      const rel = external ? ' rel="nofollow noopener" target="_blank"' : "";
      return `<a href="${escapeHtml(href)}"${title}${rel}>${text}</a>`;
    },
    image(token: Tokens.Image) {
      if (!/^https:\/\//i.test(token.href)) return escapeHtml(token.text);
      return `<img src="${escapeHtml(token.href)}" alt="${escapeHtml(token.text)}" loading="lazy" decoding="async">`;
    },
  },
});

/** Turn "source 2" references into links to the numbered source list. */
export function linkSourceReferences(markdown: string, sourceCount: number): string {
  return markdown.replace(/\bsource (\d{1,2})\b/gi, (match, n: string) => {
    const index = Number(n);
    return index >= 1 && index <= sourceCount ? `[${match}](#source-${index})` : match;
  });
}

export function renderMarkdown(markdown: string): string {
  return marked.parse(markdown ?? "", { async: false });
}

export type BodySegment = { kind: "markdown"; text: string } | { kind: "product"; slug: string };

const PRODUCT_MARKER_LINE = /^[ \t]*\[\[product:([a-z0-9-]+)\]\][ \t]*$/gm;

/**
 * Split an article body on [[product:slug]] lines, which the article page
 * replaces with product cards. Text segments stay Markdown.
 */
export function splitProductMarkers(markdown: string): BodySegment[] {
  const segments: BodySegment[] = [];
  let last = 0;
  for (const m of (markdown ?? "").matchAll(PRODUCT_MARKER_LINE)) {
    const text = markdown.slice(last, m.index);
    if (text.trim()) segments.push({ kind: "markdown", text });
    segments.push({ kind: "product", slug: m[1]! });
    last = m.index + m[0].length;
  }
  const rest = (markdown ?? "").slice(last);
  if (rest.trim()) segments.push({ kind: "markdown", text: rest });
  return segments;
}

/** Plain text for excerpts and the search index. */
export function markdownToText(markdown: string): string {
  return (markdown ?? "")
    .replace(/\[\[product:[a-z0-9-]+\]\]/g, " ")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[([^\]]*)]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]*)]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/^>\s?/gm, "")
    .replace(/[#*_`~|]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}
