const env = import.meta.env;

export const config = {
  supabaseUrl: (env.PUBLIC_SUPABASE_URL ?? "").replace(/\/+$/, ""),
  supabaseAnonKey: env.PUBLIC_SUPABASE_ANON_KEY ?? "",
  adminSiteUrl: (env.PUBLIC_ADMIN_SITE_URL ?? "").replace(/\/+$/, ""),
  billingEnabled: env.PUBLIC_BILLING_ENABLED === "true",
  registrationEnabled: env.PUBLIC_REGISTRATION_ENABLED === "true",
  cfAnalyticsToken: env.PUBLIC_CF_ANALYTICS_TOKEN ?? "",
  requireLiveData: env.PUBLIC_REQUIRE_LIVE_DATA === "true",
};

export const supabaseConfigured = Boolean(config.supabaseUrl && config.supabaseAnonKey);
