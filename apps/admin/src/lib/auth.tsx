import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import { rpc, supabase } from "./supabase";
import { useLoad } from "./hooks";

export type Role = "owner" | "admin" | "editor" | "viewer";

interface AuthState {
  session: Session | null | undefined;
  /** Set when a sign-in handed over from the admin hub did not work. */
  hubError: string | null;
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
  const [hubError, setHubError] = useState<string | null>(null);
  useEffect(() => {
    let handingOff = window.location.hash.includes("hub_code=");
    void (async () => {
      // Arriving from the admin hub: swap its one-time code for this site's own session.
      const code = new URLSearchParams(window.location.hash.slice(1)).get("hub_code");
      if (code) {
        window.history.replaceState(null, "", window.location.pathname + window.location.search);
        const { error } = await supabase.auth.verifyOtp({ token_hash: code, type: "magiclink" });
        if (error) setHubError("That sign-in link has expired. Please sign in again.");
      }
      handingOff = false;
      const { data } = await supabase.auth.getSession();
      setSession(data.session);
    })();
    const { data } = supabase.auth.onAuthStateChange((_event, next) => {
      if (!handingOff) setSession(next);
    });
    return () => data.subscription.unsubscribe();
  }, []);

  const userId = session?.user.id ?? "anonymous";
  const roles = useLoad(userId, async () => (session ? ((await rpc<string[]>("my_roles")) ?? []) as Role[] : []));
  const list = roles.data ?? [];
  const has = (...r: Role[]) => list.some((x) => r.includes(x));

  const value: AuthState = {
    session,
    hubError,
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
