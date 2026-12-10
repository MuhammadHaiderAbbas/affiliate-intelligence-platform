#!/usr/bin/env node
// Create the first staff account and make it the owner. Run once, from your
// own machine, after the migrations are applied:
//
//   SUPABASE_URL=https://<ref>.supabase.co SUPABASE_SERVICE_ROLE_KEY=... \
//     node scripts/create-admin.mjs you@example.com
//
// The password is read from ADMIN_PASSWORD or generated and printed once.
// Public sign-up stays disabled; further staff are invited from the dashboard.
import { randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

const url = process.env.SUPABASE_URL ?? process.env.PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const email = process.argv[2]?.trim().toLowerCase();

if (!url || !serviceKey || !email || !email.includes("@")) {
  console.error("usage: SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node scripts/create-admin.mjs <email>");
  process.exit(1);
}

const generated = !process.env.ADMIN_PASSWORD;
const password = process.env.ADMIN_PASSWORD ?? randomBytes(18).toString("base64url");
if (password.length < 12) {
  console.error("ADMIN_PASSWORD must be at least 12 characters.");
  process.exit(1);
}

const supabase = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

const { data, error } = await supabase.auth.admin.createUser({ email, password, email_confirm: true });
if (error) {
  console.error(`Could not create the account: ${error.message}`);
  console.error("If it already exists, reset its password in the Supabase dashboard and grant the role with bootstrap_owner.");
  process.exit(1);
}

const { error: roleError } = await supabase.rpc("bootstrap_owner", { target_user: data.user.id });
if (roleError) {
  console.error(`Account created, but the owner role was not granted: ${roleError.message}`);
  process.exit(1);
}

console.log(`Owner account created for ${email}.`);
if (generated) console.log(`Password (shown once, store it in a password manager): ${password}`);
