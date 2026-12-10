import { NavLink, Outlet } from "react-router";
import { useAuth } from "../lib/auth";
import { adminHubUrl, publicSiteUrl } from "../lib/supabase";

export const NAV = [
  { to: "/admin", label: "Overview", end: true },
  { to: "/admin/discovery", label: "Discovery" },
  { to: "/admin/products", label: "Products" },
  { to: "/admin/import", label: "Product import" },
  { to: "/admin/opportunities", label: "Opportunities" },
  { to: "/admin/research", label: "Research" },
  { to: "/admin/agents", label: "Agents" },
  { to: "/admin/affiliates", label: "Affiliates" },
  { to: "/admin/editorial", label: "Editorial" },
  { to: "/admin/ai-articles", label: "AI articles" },
  { to: "/admin/publishing", label: "Publishing" },
  { to: "/admin/analytics", label: "Analytics" },
  { to: "/admin/billing", label: "Billing" },
  { to: "/admin/users", label: "Users" },
  { to: "/admin/security", label: "Security" },
  { to: "/admin/settings", label: "Settings" },
];

export function Layout() {
  const { session, roles, signOut } = useAuth();
  return (
    <div className="flex min-h-screen flex-col md:flex-row">
      <aside className="border-b border-slate-200 bg-white md:sticky md:top-0 md:h-screen md:w-56 md:shrink-0 md:border-b-0 md:border-r">
        <div className="flex items-center gap-2 px-4 py-4">
          <img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" width={24} height={24} />
          <span className="font-semibold text-slate-900">Admin</span>
        </div>
        <nav aria-label="Dashboard" className="overflow-x-auto px-2 pb-3 md:pb-0">
          <ul className="flex gap-1 md:flex-col">
            {NAV.map((item) => (
              <li key={item.to}>
                <NavLink
                  to={item.to}
                  end={item.end}
                  className={({ isActive }) =>
                    `block whitespace-nowrap rounded-md px-3 py-1.5 text-sm ${isActive ? "bg-brand-50 font-semibold text-brand-800" : "text-slate-600 hover:bg-slate-100"}`}
                >
                  {item.label}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex flex-wrap items-center justify-end gap-3 border-b border-slate-200 bg-white px-6 py-3 text-sm">
          <a href={adminHubUrl} className="text-slate-600 hover:text-brand-700">All my sites</a>
          {publicSiteUrl && <a href={publicSiteUrl} className="text-slate-600 hover:text-brand-700" target="_blank" rel="noopener">View site</a>}
          <span className="text-slate-500">{session?.user.email} · {roles.join(", ")}</span>
          <button type="button" className="btn-secondary" onClick={() => void signOut()}>Sign out</button>
        </header>
        <main className="flex-1 p-6">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
