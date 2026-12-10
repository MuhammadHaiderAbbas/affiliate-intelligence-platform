// Puts the built admin dashboard inside the public site's GitHub Pages build,
// at <base>/admin/. GitHub Pages has no rewrites for single-page apps, so the
// dashboard's index.html is also copied to each of its routes
// (admin/products/index.html, admin/import/index.html...), which lets those
// addresses be opened directly and reloaded.
//
// Usage: node scripts/github-pages-admin.mjs <admin dist> <public dist>
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

const [adminDist, publicDist] = process.argv.slice(2);
if (!adminDist || !publicDist) {
  console.error("Usage: node scripts/github-pages-admin.mjs <admin dist> <public dist>");
  process.exit(1);
}

const target = join(publicDist, "admin");
await rm(target, { recursive: true, force: true });
await cp(adminDist, target, { recursive: true });
await rm(join(target, "_headers"), { force: true });

const layout = await readFile(new URL("../apps/admin/src/components/Layout.tsx", import.meta.url), "utf8");
const routes = [...layout.matchAll(/to: "\/admin\/([a-z0-9-]+)"/g)].map((m) => m[1]);
const html = await readFile(join(target, "index.html"), "utf8");
for (const route of routes) {
  await mkdir(join(target, route), { recursive: true });
  await writeFile(join(target, route, "index.html"), html);
}
console.log(`Admin dashboard added at admin/ with ${routes.length} routes.`);
