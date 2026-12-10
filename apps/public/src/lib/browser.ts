// Browser-side helpers for the interactive pages (login, account, billing,
// pricing). Bundled only into pages that import it.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { FunctionsHttpError } from "@supabase/supabase-js";

let client: SupabaseClient | null = null;

export function supabase(): SupabaseClient | null {
  const url = import.meta.env.PUBLIC_SUPABASE_URL;
  const key = import.meta.env.PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return null;
  client ??= createClient(url, key, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
  return client;
}

/** Call an Edge Function with the user's session; returns the JSON body or throws a readable error. */
export async function callFunction<T>(name: string, body: Record<string, unknown> = {}): Promise<T> {
  const sb = supabase();
  if (!sb) throw new Error("Accounts are not available on this preview.");
  const { data, error } = await sb.functions.invoke(name, { body });
  if (error) {
    if (error instanceof FunctionsHttpError) {
      const payload = await error.context.json().catch(() => null);
      throw new Error(payload?.error ?? "Request failed.");
    }
    throw new Error(error.message);
  }
  return data as T;
}

/** Only allow same-site paths as post-login destinations. */
export function safeNext(value: string | null, fallback = "/account/"): string {
  return value && /^\/(?!\/)[\w\-./?=&%]*$/.test(value) ? value : fallback;
}

export function show(el: Element | null, visible = true) {
  el?.classList.toggle("hidden", !visible);
}

export function setMessage(el: Element | null, text: string, kind: "error" | "info" | "success" = "info") {
  if (!el) return;
  el.textContent = text;
  el.className = `notice ${
    kind === "error"
      ? "border-red-200 bg-red-50 text-red-800"
      : kind === "success"
      ? "border-emerald-200 bg-emerald-50 text-emerald-800"
      : "border-slate-200 bg-slate-50 text-slate-700"
  }`;
  show(el, Boolean(text));
}
