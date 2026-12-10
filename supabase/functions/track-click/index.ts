// Affiliate click tracking: /go/<slug> on the public site redirects here.
// Visitors are counted with a salted daily hash (no IP addresses or cookies
// are stored), then sent to the merchant with a 302.
import { db, rateLimit } from "../_shared/db.ts";
import { env, publicSiteUrl } from "../_shared/env.ts";

const SLUG = /^[a-z0-9-]{3,64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const redirect = (location: string) =>
  new Response(null, {
    status: 302,
    headers: { Location: location, "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" },
  });

Deno.serve(async (req) => {
  if (req.method !== "GET" && req.method !== "HEAD") return new Response("Method not allowed", { status: 405 });
  const url = new URL(req.url);
  const slug = url.searchParams.get("slug") ?? "";
  const fallback = `${publicSiteUrl()}/deals/`;
  if (!SLUG.test(slug)) return redirect(fallback);

  const sql = db();
  const [link] = await sql<{ id: string; destination_url: string }[]>`
    select id, destination_url from public.affiliate_links where slug = ${slug} and status = 'active'`;
  if (!link) return redirect(fallback);
  if (req.method === "HEAD") return redirect(link.destination_url);

  try {
    const ip = req.headers.get("cf-connecting-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "";
    let salt = env("CLICK_HASH_SALT");
    if (!salt) {
      const [row] = await sql<{ secret: string }[]>`
        select decrypted_secret as secret from vault.decrypted_secrets where name = 'aip_worker_secret'`;
      salt = row?.secret ?? "aip";
    }
    const day = new Date().toISOString().slice(0, 10);
    const visitor = await sha256(`${salt}|${day}|${ip}|${req.headers.get("user-agent") ?? ""}`);
    if (await rateLimit(sql, `click:${visitor}`, 30, 600)) {
      const article = url.searchParams.get("a");
      let referrerHost: string | null = null;
      try {
        referrerHost = new URL(req.headers.get("referer") ?? "").hostname || null;
      } catch { /* no referrer */ }
      await sql`
        insert into public.affiliate_clicks (link_id, article_id, visitor_hash, referrer_host, country)
        values (${link.id},
                (select id from public.articles where ${article && UUID.test(article) ? article : null}::uuid is not null
                   and id = ${article && UUID.test(article) ? article : null}::uuid),
                ${visitor}, ${referrerHost}, ${req.headers.get("cf-ipcountry")})`;
    }
  } catch (error) {
    console.error("click tracking failed:", error); // never block the visitor
  }
  return redirect(link.destination_url);
});
