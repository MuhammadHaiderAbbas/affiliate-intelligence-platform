// Entry point for GitHub Actions: node packages/article-engine/src/cli.ts
//
// Environment:
//   ANTHROPIC_API_KEY          Claude API key (secret)
//   SUPABASE_URL               https://<ref>.supabase.co
//   SUPABASE_SERVICE_ROLE_KEY  service role key (secret)
//   ANTHROPIC_MODEL            optional, defaults to claude-opus-5-5
//   ARTICLE_SLOT               auto (default) | morning | noon | manual
//   DRY_RUN                    "true" to write and review without saving
//   GITHUB_OUTPUT              set by Actions; receives published=true|false
import { appendFileSync } from "node:fs";
import { ClaudeClient, DEFAULT_MODEL } from "./claude.ts";
import { connect } from "./db.ts";
import { runOnce } from "./run.ts";
import { resolveSlot } from "./slot.ts";

function env(name: string): string {
  const v = process.env[name]?.trim();
  if (!v) {
    console.error(`Missing ${name}. See docs/AI_ARTICLES.md for the secrets to add.`);
    process.exit(2);
  }
  return v;
}

function output(key: string, value: string) {
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${key}=${value}\n`);
}

async function main() {
  const slotInput = process.env.ARTICLE_SLOT?.trim() || "auto";
  const resolved = resolveSlot(slotInput, new Date());
  output("published", "false");
  if (!resolved) {
    console.log("Outside the morning and noon publishing windows (UK time); nothing to do.");
    return;
  }
  const dryRun = process.env.DRY_RUN === "true";
  const claude = new ClaudeClient(env("ANTHROPIC_API_KEY"), process.env.ANTHROPIC_MODEL?.trim() || DEFAULT_MODEL);
  const sb = connect(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"));
  const runUrl = process.env.GITHUB_RUN_ID
    ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`
    : null;

  const outcome = await runOnce(sb, claude, {
    slot: resolved.slot,
    date: resolved.date,
    dryRun,
    trigger: process.env.GITHUB_EVENT_NAME ?? "local",
    runUrl,
  });
  console.log(`Result: ${JSON.stringify(outcome)}`);
  console.log(`Claude usage: ${JSON.stringify(claude.usage)}`);
  if (outcome.status === "published" && !dryRun) output("published", "true");
  if (outcome.status === "failed") process.exit(1);
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
