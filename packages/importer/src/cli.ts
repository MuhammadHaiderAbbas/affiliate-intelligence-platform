// Entry point for the scheduled GitHub Actions job (and for running by hand):
//
//   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... EBAY_CLIENT_ID=... \
//     node packages/importer/src/cli.ts [--source <import source id>]
import { appendFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { runImport } from "./run.ts";
import { Store } from "./store.ts";

const env = process.env;
const url = env.SUPABASE_URL || env.PUBLIC_SUPABASE_URL;
const key = env.SUPABASE_SERVICE_ROLE_KEY;

if (!url || !key) {
  console.log("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are not set: nothing to import. See docs/PRODUCT_IMPORT.md.");
  process.exit(0);
}

const sourceIndex = process.argv.indexOf("--source");
const sourceId = sourceIndex > 0 ? process.argv[sourceIndex + 1] : env.IMPORT_SOURCE_ID || undefined;

const sb = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
const result = await runImport(new Store(sb), env, {
  trigger: env.GITHUB_EVENT_NAME === "schedule" ? "schedule" : "manual",
  sourceId,
});

console.log(
  `Import ${result.status}: ${result.fetched} fetched, ${result.published} new, ${result.updated} refreshed, ` +
    `${result.skipped} skipped, ${result.archived} taken down.`,
);
for (const error of result.errors) console.error(`  ${error}`);

const changed = result.published + result.updated + result.archived > 0;
if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `changed=${changed}\n`);
if (env.GITHUB_STEP_SUMMARY) {
  const lines = [
    `### Product import: ${result.status}`,
    "",
    "| Source | Fetched | New | Refreshed | Skipped | Why skipped |",
    "| --- | ---: | ---: | ---: | ---: | --- |",
    ...result.details.sources.map((s) =>
      `| ${s.network}: ${s.source} | ${s.fetched} | ${s.published} | ${s.updated} | ${s.skipped} | ${s.error ? `**${s.error}**` : Object.entries(s.reasons).map(([r, n]) => `${r} (${n})`).join(", ")} |`),
    "",
    `Taken down (stale): ${result.archived}`,
    result.details.youtubeEnabled ? "" : "YOUTUBE_API_KEY is not set, so only products whose feed includes a video can be listed.",
  ];
  appendFileSync(env.GITHUB_STEP_SUMMARY, lines.join("\n") + "\n");
}
if (result.status === "failed") process.exit(1);
