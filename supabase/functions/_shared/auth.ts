import { createClient, type User } from "./deps.ts";
import { env, requireEnv } from "./env.ts";
import { HttpError } from "./http.ts";
import type { Sql } from "./db.ts";

export type StaffRole = "owner" | "admin" | "editor" | "viewer";

function authClient() {
  const key = env("SUPABASE_SERVICE_ROLE_KEY") ?? env("SUPABASE_ANON_KEY") ?? requireEnv("SUPABASE_PUBLISHABLE_KEY");
  return createClient(requireEnv("SUPABASE_URL"), key, { auth: { persistSession: false, autoRefreshToken: false } });
}

function bearer(req: Request): string | null {
  const header = req.headers.get("authorization") ?? "";
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim() || null;
}

/** Verify the caller's Supabase access token with the Auth server. */
export async function authenticateUser(req: Request): Promise<User | null> {
  const token = bearer(req);
  if (!token) return null;
  const { data, error } = await authClient().auth.getUser(token);
  if (error || !data.user) return null;
  return data.user;
}

export async function requireUser(req: Request): Promise<User> {
  const user = await authenticateUser(req);
  if (!user) throw new HttpError(401, "Unauthorised");
  return user;
}

export async function rolesOf(sql: Sql, userId: string): Promise<StaffRole[]> {
  const rows = await sql<{ role: StaffRole }[]>`select role::text as role from private.user_roles where user_id = ${userId}`;
  return rows.map((r) => r.role);
}

export async function requireRole(req: Request, sql: Sql, allowed: StaffRole[]): Promise<{ user: User; roles: StaffRole[] }> {
  const user = await requireUser(req);
  const roles = await rolesOf(sql, user.id);
  if (!roles.some((r) => allowed.includes(r))) throw new HttpError(403, "Forbidden");
  return { user, roles };
}
