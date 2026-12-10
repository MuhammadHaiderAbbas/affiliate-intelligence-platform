// Admin hub sign-in handoff.
//
// The admin hub (one sign-in page for every site that shares this Supabase
// project) calls this with the signed-in user's access token and the key of
// the site to open. If the user is an admin of that site, it returns the site's
// admin address with a one-time sign-in code in the URL fragment. The site
// exchanges the code with supabase.auth.verifyOtp() for its own session, so
// each site keeps an independent session and no tokens are shared between them.
//
// Self-contained on purpose (no _shared imports), so it can be deployed on its
// own. Requires a valid JWT (verify_jwt = true).
import { createClient } from "npm:@supabase/supabase-js@2.120.0";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const PUBLIC_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY") ?? "";

// Pages allowed to call this (the hub and the sites' own login screens).
const ALLOWED_ORIGINS = new Set(
  [
    "https://personalportfolio.website",
    "https://www.personalportfolio.website",
    "https://muhammadhaiderabbas.github.io",
    "https://familyhaven.online",
    "https://www.familyhaven.online",
    ...(Deno.env.get("ADMIN_HUB_ORIGINS")?.split(",") ?? []),
  ].map((o) => o.trim().replace(/\/+$/, "")).filter(Boolean),
);

function cors(req: Request): Record<string, string> {
  const origin = req.headers.get("origin") ?? "";
  const ok = ALLOWED_ORIGINS.has(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
  return {
    "Access-Control-Allow-Origin": ok ? origin : "https://personalportfolio.website",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    Vary: "Origin",
  };
}

function reply(req: Request, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors(req), "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

function jwtClaims(token: string): Record<string, unknown> {
  try {
    const part = token.split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(atob(part.padEnd(part.length + ((4 - (part.length % 4)) % 4), "=")));
  } catch {
    return {};
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(req) });
  if (req.method !== "POST") return reply(req, { error: "Method not allowed" }, 405);

  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  if (!token) return reply(req, { error: "Please sign in first." }, 401);

  let site = "";
  try {
    const body = await req.json();
    site = typeof body?.site === "string" ? body.site : "";
  } catch {
    // fall through to the check below
  }
  if (!/^[a-z0-9-]{2,40}$/.test(site)) return reply(req, { error: "Unknown site." }, 400);

  const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: userData, error: userError } = await admin.auth.getUser(token);
  const user = userData?.user;
  if (userError || !user?.email) return reply(req, { error: "Please sign in again." }, 401);

  // Ask the database, as this user, which sites they can manage.
  const asUser = createClient(SUPABASE_URL, PUBLIC_KEY || SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  const { data: sites, error: sitesError } = await asUser.rpc("hub_my_sites");
  if (sitesError) return reply(req, { error: "Could not check your access." }, 500);
  const target = (sites as { key: string; admin_url: string; single_sign_on: boolean }[] | null)
    ?.find((s) => s.key === site && s.single_sign_on);
  if (!target) return reply(req, { error: "This account is not an admin of that site." }, 403);

  // If the account uses two-step sign-in, the hub session must have passed it.
  const { data: factors } = await admin.auth.admin.mfa.listFactors({ userId: user.id });
  const hasMfa = (factors?.factors ?? []).some((f) => f.status === "verified");
  if (hasMfa && jwtClaims(token).aal !== "aal2") {
    return reply(req, { error: "Finish two-step sign-in first." }, 403);
  }

  // A one-time sign-in code for this user. No email is sent.
  const { data: link, error: linkError } = await admin.auth.admin.generateLink({ type: "magiclink", email: user.email });
  const code = link?.properties?.hashed_token;
  if (linkError || !code) return reply(req, { error: "Could not create a sign-in code." }, 500);

  const url = `${target.admin_url}#hub_code=${encodeURIComponent(code)}`;
  return reply(req, { url });
});
