export function env(name: string): string | undefined {
  const value = Deno.env.get(name);
  return value && value.trim() !== "" ? value.trim() : undefined;
}

export function requireEnv(name: string): string {
  const value = env(name);
  if (!value) throw new Error(`Missing required environment variable ${name}.`);
  return value;
}

export function envFlag(name: string, fallback = false): boolean {
  const value = env(name)?.toLowerCase();
  if (value === undefined) return fallback;
  return value === "true" || value === "1" || value === "yes";
}

export function envInt(name: string, fallback: number): number {
  const parsed = Number.parseInt(env(name) ?? "", 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/** Public website URL, used for Stripe redirects and fallbacks. */
export function publicSiteUrl(): string {
  return (env("PUBLIC_SITE_URL") ?? "http://127.0.0.1:4321").replace(/\/+$/, "");
}
