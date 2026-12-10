import { describe, expect, it } from "vitest";
import { linkSourceReferences, markdownToText, renderMarkdown } from "./markdown.ts";

describe("renderMarkdown", () => {
  it("escapes raw HTML instead of rendering it", () => {
    const html = renderMarkdown('Hello <script>alert("x")</script> <img src=x onerror=alert(1)>');
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;script&gt;");
  });

  it("drops javascript: and data: links but keeps their text", () => {
    const html = renderMarkdown("[click](javascript:alert(1)) and [data](data:text/html,hi)");
    expect(html).not.toMatch(/href="(javascript|data):/);
    expect(html).toContain("click");
  });

  it("marks external links nofollow and keeps internal links plain", () => {
    expect(renderMarkdown("[x](https://example.com)")).toContain('rel="nofollow noopener"');
    expect(renderMarkdown("[x](/reviews/a/)")).not.toContain("rel=");
  });

  it("refuses protocol-relative links", () => {
    expect(renderMarkdown("[x](//evil.example)")).not.toContain("href=");
  });

  it("renders the disclosure blockquote", () => {
    expect(renderMarkdown("> This page contains affiliate links.")).toContain("<blockquote>");
  });
});

describe("linkSourceReferences", () => {
  it("links only sources that exist", () => {
    const md = linkSourceReferences("See source 1 and source 3.", 2);
    expect(md).toContain("[source 1](#source-1)");
    expect(md).toContain("source 3.");
    expect(md).not.toContain("#source-3");
  });
});

describe("markdownToText", () => {
  it("strips formatting", () => {
    expect(markdownToText("## Title\n\n**Bold** [link](https://x.test) `code`")).toBe("Title Bold link code");
  });
});
