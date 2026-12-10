#!/usr/bin/env node
// Create the owner account for the admin dashboard, or reset its password.
// Safe to run again: an existing account gets the new password, and the owner
// role if nobody holds it yet.
//
// From your own machine, after the migrations are applied:
//
//   SUPABASE_URL=https://<ref>.supabase.co SUPABASE_SERVICE_ROLE_KEY=... \
//     node scripts/create-admin.mjs you@example.com
//
// Or with no terminal at all: set the repository secrets ADMIN_EMAIL and
// ADMIN_PASSWORD and run the "Create admin account" GitHub Action.
//
// The password is read from ADMIN_PASSWORD, or generated and printed once
// (never in CI, where logs of a public repository are public).
// Public sign-up stays disabled; further staff are invited from the dashboard.
import { randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

const url = process.env.SUPABASE_URL || process.env.PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const email = (process.argv[2] || process.env.ADMIN_EMAIL || "").trim().toLowerCase();

if (!url || !serviceKey || !email || !email.includes("@")) {
  console.error("usage: SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node scripts/create-admin.mjs <email>");
  process.exit(1);
}

const inCi = process.env.CI === "true";
if (inCi && !process.env.ADMIN_PASSWORD) {
  console.error("Set the ADMIN_PASSWORD repository secret: in CI the password is never generated or printed.");
  process.exit(1);
}
const generated = !process.env.ADMIN_PASSWORD;
// The project requires lower case, upper case and digits; the prefix guarantees them.
const password = process.env.ADMIN_PASSWORD || `Aa1-${randomBytes(18).toString("base64url")}`;
if (password.length < 12) {
  console.error("ADMIN_PASSWORD must be at least 12 characters.");
  process.exit(1);
}

const supabase = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

async function findUser(address) {
  for (let page = 1; page < 50; page++) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw new Error(`Could not list accounts: ${error.message}`);
    const user = data.users.find((u) => u.email?.toLowerCase() === address);
    if (user || data.users.length < 200) return user ?? null;
  }
  return null;
}

let user = await findUser(email);
if (user) {
  const { error } = await supabase.auth.admin.updateUserById(user.id, { password, email_confirm: true });
  if (error) {
    console.error(`Could not update the password: ${error.message}`);
    process.exit(1);
  }
  console.log(`Password updated for ${email}.`);
} else {
  const { data, error } = await supabase.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { app: "affiliate" } });
  if (error) {
    console.error(`Could not create the account: ${error.message}`);
    process.exit(1);
  }
  user = data.user;
  console.log(`Account created for ${email}.`);
}

const { error: roleError } = await supabase.rpc("bootstrap_owner", { target_user: user.id });
if (!roleError) {
  console.log("Owner role granted.");
} else if (/owner already exists/.test(roleError.message)) {
  console.log("An owner already exists. If that is not this account, grant its role on the dashboard's Users page.");
} else {
  console.error(`The owner role was not granted: ${roleError.message}`);
  process.exit(1);
}

if (generated) console.log(`Password (shown once, store it in a password manager): ${password}`);
