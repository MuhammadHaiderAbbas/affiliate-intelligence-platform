import { createBrowserRouter, Navigate } from "react-router";
import { RouterProvider } from "react-router/dom";
import { AuthProvider, useAuth } from "./lib/auth";
import { Layout } from "./components/Layout";
import { Loading } from "./components/ui";
import { Login } from "./pages/Login";

function Gate() {
  const { session, roles, rolesLoading, signOut } = useAuth();
  if (session === undefined || (session && rolesLoading && roles.length === 0)) {
    return <div className="p-6"><Loading /></div>;
  }
  if (!session) return <Login />;
  if (roles.length === 0) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 p-6 text-center">
        <h1 className="text-xl font-bold">No staff access</h1>
        <p className="max-w-md text-sm text-slate-600">
          {session.user.email} is signed in but has no staff role. Ask the owner to grant you one from the Users page.
        </p>
        <button type="button" className="btn-secondary" onClick={() => void signOut()}>Sign out</button>
      </div>
    );
  }
  return <Layout />;
}

const router = createBrowserRouter([
  { path: "/", element: <Navigate to="/admin" replace /> },
  {
    path: "/admin",
    element: <Gate />,
    // Pages are loaded on demand, so the first screen downloads less.
    hydrateFallbackElement: <div className="p-6"><Loading /></div>,
    children: [
      { index: true, lazy: () => import("./pages/Overview").then((m) => ({ Component: m.Overview })) },
      { path: "discovery", lazy: () => import("./pages/Discovery").then((m) => ({ Component: m.Discovery })) },
      { path: "products", lazy: () => import("./pages/Products").then((m) => ({ Component: m.Products })) },
      { path: "categories", lazy: () => import("./pages/Categories").then((m) => ({ Component: m.Categories })) },
      { path: "import", lazy: () => import("./pages/ProductImport").then((m) => ({ Component: m.ProductImport })) },
      { path: "opportunities", lazy: () => import("./pages/Opportunities").then((m) => ({ Component: m.Opportunities })) },
      { path: "research", lazy: () => import("./pages/Research").then((m) => ({ Component: m.Research })) },
      { path: "agents", lazy: () => import("./pages/Agents").then((m) => ({ Component: m.Agents })) },
      { path: "affiliates", lazy: () => import("./pages/Affiliates").then((m) => ({ Component: m.Affiliates })) },
      { path: "editorial", lazy: () => import("./pages/Editorial").then((m) => ({ Component: m.Editorial })) },
      { path: "ai-articles", lazy: () => import("./pages/AiArticles").then((m) => ({ Component: m.AiArticles })) },
      { path: "publishing", lazy: () => import("./pages/Publishing").then((m) => ({ Component: m.Publishing })) },
      { path: "analytics", lazy: () => import("./pages/Analytics").then((m) => ({ Component: m.Analytics })) },
      { path: "users", lazy: () => import("./pages/Users").then((m) => ({ Component: m.Users })) },
      { path: "security", lazy: () => import("./pages/Security").then((m) => ({ Component: m.Security })) },
      { path: "settings", lazy: () => import("./pages/Settings").then((m) => ({ Component: m.Settings })) },
    ],
  },
  { path: "*", element: <Navigate to="/admin" replace /> },
], {
  // Served from a sub-path on GitHub Pages: "/<repo>/admin/" → basename "/<repo>".
  basename: import.meta.env.BASE_URL.replace(/\/?admin\/?$/, "").replace(/\/$/, "") || "/",
});

export function App() {
  return (
    <AuthProvider>
      <RouterProvider router={router} />
    </AuthProvider>
  );
}
