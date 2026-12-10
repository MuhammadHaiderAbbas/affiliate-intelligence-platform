import { useState, type FormEvent } from "react";
import { configured, supabase } from "../lib/supabase";
import { ErrorNote, Notice } from "../components/ui";

export function Login() {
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
          <form onSubmit={submit} className="mt-6 space-y-4">
            <label className="block">
              <span className="label">Email</span>
              <input name="email" type="email" autoComplete="username" required className="input" />
            </label>
            <label className="block">
              <span className="label">Password</span>
              <input name="password" type="password" autoComplete="current-password" required className="input" />
            </label>
            <ErrorNote error={error} />
            <button type="submit" className="btn-primary w-full" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
            <p className="text-xs text-slate-500">Staff accounts are created by the owner. There is no public sign-up.</p>
          </form>
        )}
      </div>
    </div>
  );
}
