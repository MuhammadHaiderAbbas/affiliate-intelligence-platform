interface ImportMetaEnv {
  readonly PUBLIC_SUPABASE_URL?: string;
  readonly PUBLIC_SUPABASE_ANON_KEY?: string;
  readonly PUBLIC_SITE_URL?: string;
  readonly ADMIN_SITE_URL?: string;
  readonly PUBLIC_ADMIN_SITE_URL?: string;
  readonly PUBLIC_BILLING_ENABLED?: string;
  readonly PUBLIC_REGISTRATION_ENABLED?: string;
  readonly PUBLIC_CF_ANALYTICS_TOKEN?: string;
  readonly PUBLIC_REQUIRE_LIVE_DATA?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
