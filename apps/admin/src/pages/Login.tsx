import { useState, type FormEvent } from "react";
import { adminHubSiteKey, adminHubUrl, configured, supabase } from "../lib/supabase";
import { useAuth } from "../lib/auth";
import { ErrorNote, Notice } from "../components/ui";

/** The admin hub's address, asking it to come back to this site after sign-in. */
function hubSignInUrl(): string {
  const url = new URL(adminHubUrl);
  url.searchParams.set("site", adminHubSiteKey);
  return url.toString();
}

export function Login() {
  const { hubError } = useAuth();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setError(null);
    const { error: signInError } = await supabase.auth.signInWithPassword({
      email: String(data.get("email")),
      password: String(data.get("password")),
    });
    setBusy(false);
    if (signInError) setError("Those details did not match a staff account.");
  }

  return (
    <div className="flex min-h-screen items-center justify-center p-6">
      <div className="w-full max-w-sm rounded-lg border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex items-center gap-2">
          <img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" width={28} height={28} />
          <h1 className="text-xl font-bold text-slate-900">Staff sign in</h1>
        </div>
        {!configured ? (
          <div className="mt-4">
            <Notice tone="amber">Set PUBLIC_SUPABASE_URL and PUBLIC_SUPABASE_ANON_KEY to use the dashboard.</Notice>
          </div>
        ) : (
          <div className="mt-6 space-y-4">
            <ErrorNote error={hubError} />
            <a href={hubSignInUrl()} className="btn-primary block w-full text-center">Sign in with the admin hub</a>
            <p className="text-xs text-slate-500">
              One sign-in for all your sites. You come straight back here once you are signed in.
            </p>
            <details className="text-sm">
              <summary className="cursor-pointer text-slate-600">Sign in on this page instead</summary>
              <form onSubmit={submit} className="mt-4 space-y-4">
                <label className="block">
                  <span className="label">Email</span>
                  <input name="email" type="email" autoComplete="username" required className="input" />
                </label>
                <label className="block">
                  <span className="label">Password</span>
                  <input name="password" type="password" autoComplete="current-password" required className="input" />
                </label>
                <ErrorNote error={error} />
                <button type="submit" className="btn-secondary w-full" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
                <p className="text-xs text-slate-500">Staff accounts are created by the owner. There is no public sign-up.</p>
              </form>
            </details>
          </div>
        )}
      </div>
    </div>
  );
}
