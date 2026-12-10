#!/usr/bin/env node
// Serve a built site the way Cloudflare Pages does, for end-to-end tests:
//   node scripts/serve-static.mjs <dist-dir> <port> [--spa]
// - /path/ serves /path/index.html; /path redirects to /path/ when that exists;
// - unknown paths serve 404.html with status 404, or index.html with --spa
//   (Pages' single-page-app mode, used when a site has no 404.html).
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, resolve, sep } from "node:path";

const [dirArg, portArg, ...flags] = process.argv.slice(2);
if (!dirArg || !portArg) {
  console.error("usage: node scripts/serve-static.mjs <dist-dir> <port> [--spa]");
  process.exit(2);
}
const root = resolve(dirArg);
const port = Number(portArg);
const spa = flags.includes("--spa");

const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8", ".xml": "application/xml; charset=utf-8", ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

async function file(path) {
  const full = resolve(root, `.${path}`);
  if (full !== root && !full.startsWith(root + sep)) return null; // no path traversal
  try {
    const info = await stat(full);
    if (info.isFile()) return full;
    if (info.isDirectory()) {
      const index = join(full, "index.html");
      if ((await stat(index).catch(() => null))?.isFile()) return path.endsWith("/") ? index : { redirect: `${path}/` };
    }
  } catch {
    // not found
  }
  return null;
}

function send(res, path, status = 200) {
  res.writeHead(status, { "Content-Type": TYPES[extname(path)] ?? "application/octet-stream", "Cache-Control": "no-store" });
  createReadStream(path).pipe(res);
}

createServer(async (req, res) => {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url ?? "/", "http://localhost").pathname);
  } catch {
    res.writeHead(400).end("Bad request");
    return;
  }
  const found = await file(pathname);
  if (found && typeof found === "object") {
    res.writeHead(308, { Location: found.redirect }).end();
  } else if (found) {
    send(res, found);
  } else if (spa) {
    send(res, join(root, "index.html"));
  } else if (await file("/404.html")) {
    send(res, join(root, "404.html"), 404);
  } else {
    res.writeHead(404, { "Content-Type": "text/plain" }).end("Not found");
  }
}).listen(port, "127.0.0.1", () => console.log(`Serving ${root} on http://127.0.0.1:${port}${spa ? " (SPA)" : ""}`));
