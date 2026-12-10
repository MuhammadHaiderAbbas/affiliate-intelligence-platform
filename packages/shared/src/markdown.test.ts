import { describe, expect, it } from "vitest";
import { linkSourceReferences, markdownToText, renderMarkdown } from "./markdown.ts";
import * as markdownModule from "./markdown.ts";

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

describe("splitProductMarkers", () => {
  it("splits on marker lines only", () => {
    const { splitProductMarkers } = markdownModule;
    expect(splitProductMarkers("Intro\n\n[[product:air-fryer]]\n\nMore [[product:inline]] text\n[[product:knife]]")).toEqual([
      { kind: "markdown", text: "Intro\n\n" },
      { kind: "product", slug: "air-fryer" },
      { kind: "markdown", text: "\n\nMore [[product:inline]] text\n" },
      { kind: "product", slug: "knife" },
    ]);
  });
  it("strips markers from plain text", () => {
    expect(markdownModule.markdownToText("A\n[[product:x-y]]\nB")).toBe("A B");
  });
});
