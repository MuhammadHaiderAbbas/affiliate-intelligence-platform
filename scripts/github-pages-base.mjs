// Prepares a built static site for GitHub Pages.
//
// On a custom domain (https://familyhaven.online/) the site is served from the
// root, so pass "/" as the base path: only the /go/ links are rewritten.
// On a project path, such as https://user.github.io/repo/, root paths
// ("/products/") would point outside the repo's path, so they get the base.
//
// Usage: node scripts/github-pages-base.mjs <dist dir> <origin> <base path> [supabase url]
//   e.g. node scripts/github-pages-base.mjs apps/public/dist https://familyhaven.online /
//        node scripts/github-pages-base.mjs apps/public/dist https://user.github.io /repo
//
// - Root paths to files and folders that exist in the build get the base path,
//   in HTML attributes and in JavaScript, JSON and XML strings.
//   Absolute URLs on <origin> get it too (canonical links, sitemap).
// - GitHub Pages has no redirects, so /go/<slug>/ affiliate links point straight
//   at the click-tracking Edge Function when a Supabase URL is given.
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join, extname } from "node:path";

const [dist, origin, rawBase, supabaseUrl = ""] = process.argv.slice(2);
if (!dist || !origin || !rawBase) {
  console.error("Usage: node scripts/github-pages-base.mjs <dist> <origin> <base path> [supabase url]");
  process.exit(1);
}
const trimmed = rawBase.replace(/^\/+|\/+$/g, "");
// "" when the site is served from the domain root (custom domain).
const base = trimmed ? `/${trimmed}` : "";
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const tops = (await readdir(dist)).filter((n) => !n.startsWith(".") && n !== "_headers" && n !== "_redirects");
const names = [...tops, "go"].map(escape).join("|");
// A quote, backtick, "=" or "(" then a root path to something in the build.
const rootPath = new RegExp(`(["'\`=(])/(?=(?:${names})(?=[/"'\`?#)]|$))`, "g");
// The home page, "/" alone: in HTML attributes, and in scripts only where it is
// navigated to (a bare "/" in a script is often a separator, not a link).
const homeHtml = /(=["'])\/(?=["'?#])/g;
const homeJs = /((?:location\.(?:replace|assign)\(|\.href\s*=\s*)["'`])\/(?=["'`?#])/g;
const onOrigin = new RegExp(`${escape(origin.replace(/\/+$/, ""))}/(?!${escape(base.slice(1))}/)`, "g");
// On the domain root, only a root path ("/go/...", right after a quote or "=")
// is a site link; "/go/" inside a retailer's own URL is left alone.
const goLink = base
  ? new RegExp(`${escape(base)}/go/([\\w-]+)/?`, "g")
  : new RegExp(`(?<=["'\`=(])/go/([\\w-]+)/?`, "g");
const click = supabaseUrl ? `${supabaseUrl.replace(/\/+$/, "")}/functions/v1/track-click?slug=` : null;

async function* files(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* files(path);
    else yield path;
  }
}

let changed = 0;
for await (const file of files(dist)) {
  if (![".html", ".js", ".json", ".xml", ".css", ".txt"].includes(extname(file))) continue;
  const before = await readFile(file, "utf8");
  let after = before;
  if (base) {
    after = after
      .replace(onOrigin, `${origin.replace(/\/+$/, "")}${base}/`)
      .replace(rootPath, `$1${base}/`)
      .replace(extname(file) === ".html" ? homeHtml : homeJs, `$1${base}/`);
  }
  if (click) after = after.replace(goLink, (_, slug) => `${click}${slug}`);
  if (after !== before) {
    await writeFile(file, after);
    changed++;
  }
}
console.log(`Rewrote ${changed} files for ${origin}${base}/`);
