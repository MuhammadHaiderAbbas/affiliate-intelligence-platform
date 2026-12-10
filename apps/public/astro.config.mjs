// @ts-check
import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { defineConfig } from "astro/config";
import tailwindcss from "@tailwindcss/vite";

const env = process.env;
const site = (env.PUBLIC_SITE_URL || "http://127.0.0.1:4321").replace(/\/+$/, "");
const supabaseUrl = (env.PUBLIC_SUPABASE_URL || "").replace(/\/+$/, "");

/**
 * Cloudflare Pages files written after the build:
 *  - _redirects sends /go/<slug>/ to the track-click Edge Function;
 *  - _headers sets security headers, with a CSP that allows only this site,
 *    the Supabase project and (optionally) Cloudflare Web Analytics.
 *
 * @returns {import("astro").AstroIntegration}
 */
function cloudflarePagesFiles() {
  return {
    name: "cloudflare-pages-files",
    hooks: {
      "astro:build:done": async ({ dir }) => {
        const out = fileURLToPath(dir);
        const clickUrl = supabaseUrl ? `${supabaseUrl}/functions/v1/track-click?slug=:slug` : "/deals/";
        await writeFile(`${out}/_redirects`, [`/go/:slug/ ${clickUrl} 302`, `/go/:slug ${clickUrl} 302`, ""].join("\n"));

        const analytics = env.PUBLIC_CF_ANALYTICS_TOKEN ? true : false;
        const csp = [
          "default-src 'self'",
          `script-src 'self'${analytics ? " https://static.cloudflareinsights.com" : ""}`,
          "style-src 'self' 'unsafe-inline'",
          "img-src 'self' data: https:",
          "font-src 'self'",
          // Product videos: YouTube (privacy-enhanced mode) and Vimeo players, or video files.
          "frame-src https://www.youtube-nocookie.com https://player.vimeo.com",
          "media-src 'self' https:",
          `connect-src 'self'${supabaseUrl ? ` ${supabaseUrl}` : ""}${analytics ? " https://cloudflareinsights.com" : ""}`,
          "frame-ancestors 'none'",
          "base-uri 'self'",
          "form-action 'self'",
          "object-src 'none'",
          "upgrade-insecure-requests",
        ].join("; ");
        await writeFile(`${out}/_headers`, [
          "/*",
          `  Content-Security-Policy: ${csp}`,
          "  X-Content-Type-Options: nosniff",
          "  Referrer-Policy: strict-origin-when-cross-origin",
          "  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()",
          "  X-Frame-Options: DENY",
          "/_astro/*",
          "  Cache-Control: public, max-age=31536000, immutable",
          "/account/*",
          "  X-Robots-Tag: noindex",
          "/billing/*",
          "  X-Robots-Tag: noindex",
          "",
        ].join("\n"));
      },
    },
  };
}

export default defineConfig({
  site,
  output: "static",
  trailingSlash: "always",
  build: { format: "directory" },
  integrations: [cloudflarePagesFiles()],
  vite: {
    plugins: [tailwindcss()],
    // Never inline scripts, so the CSP can stay "script-src 'self'".
    build: { assetsInlineLimit: 0 },
  },
});
