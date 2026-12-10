import { createClient, FunctionsHttpError, type SupabaseClient } from "@supabase/supabase-js";

const url = (import.meta.env.PUBLIC_SUPABASE_URL ?? "").replace(/\/+$/, "");
const key = import.meta.env.PUBLIC_SUPABASE_ANON_KEY ?? "";

export const configured = Boolean(url && key);
export const publicSiteUrl = (import.meta.env.PUBLIC_SITE_URL ?? "").replace(/\/+$/, "");
/** The one sign-in page for every admin in this Supabase project (hosted with the portfolio). */
export const adminHubUrl = import.meta.env.PUBLIC_ADMIN_HUB_URL ?? "https://personalportfolio.website/hub/";
/** This site's key in the hub's site list (public.hub_sites). */
export const adminHubSiteKey = "affiliate";

// The dashboard only ever uses the public anon key: everything it can do is
// decided by row level security and the security-definer admin_* functions.
export const supabase: SupabaseClient = createClient(url || "http://127.0.0.1:54321", key || "missing", {
  auth: { persistSession: true, autoRefreshToken: true, storageKey: "aip-admin-auth" },
});

const message = (error: { message: string } | null | undefined) => error?.message ?? "Request failed";

export async function rpc<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(message(error));
  return data as T;
}

/** Unwrap a supabase-js query result. */
export async function q<T>(query: PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T> {
  const { data, error } = await query;
  if (error) throw new Error(message(error));
  return data as T;
}

export async function invoke<T>(name: string, body: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.functions.invoke(name, { body });
  if (error) {
    if (error instanceof FunctionsHttpError) {
      const payload = await error.context.json().catch(() => null);
      throw new Error(payload?.error ?? `${name} failed`);
    }
    throw new Error(error.message);
  }
  return data as T;
}
