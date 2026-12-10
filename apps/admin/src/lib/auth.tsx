import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import { rpc, supabase } from "./supabase";
import { useLoad } from "./hooks";

export type Role = "owner" | "admin" | "editor" | "viewer";

interface AuthState {
  session: Session | null | undefined;
  roles: Role[];
  rolesLoading: boolean;
  isOwner: boolean;
  isAdmin: boolean;
  isEditor: boolean;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  useEffect(() => {
    void supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((_event, next) => setSession(next));
    return () => data.subscription.unsubscribe();
  }, []);

  const userId = session?.user.id ?? "anonymous";
  const roles = useLoad(userId, async () => (session ? ((await rpc<string[]>("my_roles")) ?? []) as Role[] : []));
  const list = roles.data ?? [];
  const has = (...r: Role[]) => list.some((x) => r.includes(x));

  const value: AuthState = {
    session,
    roles: list,
    rolesLoading: roles.loading,
    isOwner: has("owner"),
    isAdmin: has("owner", "admin"),
    isEditor: has("owner", "admin", "editor"),
    signOut: async () => {
      await supabase.auth.signOut();
    },
  };
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
