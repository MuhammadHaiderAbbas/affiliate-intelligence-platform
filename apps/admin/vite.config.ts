import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

/** Cloudflare Pages security headers for the dashboard (never indexed, never framed). */
function pagesHeaders(supabaseUrl: string): Plugin {
  return {
    name: "cloudflare-pages-headers",
    apply: "build",
    async closeBundle() {
      const csp = [
        "default-src 'self'",
        "script-src 'self'",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: https:",
        `connect-src 'self'${supabaseUrl ? ` ${supabaseUrl} ${supabaseUrl.replace(/^https:/, "wss:")}` : ""}`,
        "frame-ancestors 'none'",
        "base-uri 'self'",
        "form-action 'self'",
        "object-src 'none'",
      ].join("; ");
      await writeFile(resolve(import.meta.dirname, "dist/_headers"), [
        "/*",
        `  Content-Security-Policy: ${csp}`,
        "  X-Robots-Tag: noindex, nofollow",
        "  X-Content-Type-Options: nosniff",
        "  Referrer-Policy: same-origin",
        "  X-Frame-Options: DENY",
        "  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()",
        "/assets/*",
        "  Cache-Control: public, max-age=31536000, immutable",
        "",
      ].join("\n"));
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, resolve(import.meta.dirname, "../.."), ["PUBLIC_", "VITE_"]);
  const supabaseUrl = (process.env.PUBLIC_SUPABASE_URL ?? env.PUBLIC_SUPABASE_URL ?? "").replace(/\/+$/, "");
  return {
    // "/" on Cloudflare Pages; "/<repo>/admin/" when served from GitHub Pages
    // next to the public site (see .github/workflows/deploy-github-pages.yml).
    base: process.env.ADMIN_BASE || "/",
    envDir: resolve(import.meta.dirname, "../.."),
    envPrefix: ["PUBLIC_", "VITE_"],
    plugins: [react(), tailwindcss(), pagesHeaders(supabaseUrl)],
    build: {
      assetsInlineLimit: 0,
      sourcemap: false,
      // Pages are split per route; the shared chunk is React, the router and
      // supabase-js (~160 kB gzipped), which is fine for a private dashboard.
      chunkSizeWarningLimit: 600,
    },
  };
});
