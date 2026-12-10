import type { APIRoute } from "astro";

export const GET: APIRoute = ({ site }) => {
  const base = site?.toString().replace(/\/$/, "") ?? "";
  return new Response(
    ["User-agent: *", "Disallow: /account/", "Disallow: /billing/", "Disallow: /go/", "", `Sitemap: ${base}/sitemap.xml`, ""].join("\n"),
    { headers: { "Content-Type": "text/plain; charset=utf-8" } },
  );
};
