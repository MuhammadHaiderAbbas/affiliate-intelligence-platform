import { env } from "./env.ts";

export class HttpError extends Error {
  constructor(public status: number, message: string, public expose = true) {
    super(message);
  }
}

// The live site and its admin dashboard (https://familyhaven.online/admin/),
// plus the GitHub Pages address that redirects to it. Always allowed, so a
// stale PUBLIC_SITE_URL secret cannot lock the dashboard out.
const SITE_ORIGINS = ["https://familyhaven.online", "https://www.familyhaven.online", "https://muhammadhaiderabbas.github.io"];

function allowedOrigin(req: Request): string {
  const configured = [env("PUBLIC_SITE_URL"), env("ADMIN_SITE_URL"), ...(env("ALLOWED_ORIGINS")?.split(",") ?? []), ...SITE_ORIGINS]
    .filter((o): o is string => !!o)
    .map((o) => o.trim().replace(/\/+$/, ""));
  const origin = req.headers.get("origin") ?? "";
  if (configured.includes(origin)) return origin;
  // Local development servers.
  if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return origin;
  return configured[0]!;
}

export function corsHeaders(req: Request): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": allowedOrigin(req),
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
    Vary: "Origin",
  };
}

export function json(req: Request, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(req), "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

export async function readJson(req: Request): Promise<Record<string, unknown>> {
  try {
    const body = await req.json();
    return body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  } catch {
    throw new HttpError(400, "Request body must be JSON.");
  }
}

/** Wrap a handler with CORS preflight, method checks and error mapping. */
export function handler(
  methods: string[],
  fn: (req: Request) => Promise<Response>,
): (req: Request) => Promise<Response> {
  return async (req) => {
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(req) });
    if (!methods.includes(req.method)) return json(req, { error: "Method not allowed" }, 405);
    try {
      return await fn(req);
    } catch (error) {
      if (error instanceof HttpError) {
        return json(req, { error: error.expose ? error.message : "Request failed" }, error.status);
      }
      console.error(error);
      return json(req, { error: "Internal error" }, 500);
    }
  };
}
