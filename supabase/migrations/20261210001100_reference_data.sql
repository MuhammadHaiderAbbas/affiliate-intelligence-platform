-- =============================================================================
-- Reference data needed in every environment (production included).
-- Local demo content lives in supabase/seed.sql instead.
-- =============================================================================

insert into private.queues (name, priority, description) values
  -- Priorities follow the specification (critical > high > low). Within "high",
  -- later pipeline stages go first so work in progress finishes before new
  -- work starts.
  ('emergency',    100, 'Critical: takedowns and incident response'),
  ('publishing',    80, 'High: publication controller'),
  ('verification',  78, 'High: verifying product identity and claims'),
  ('editorial',     76, 'High: drafting and quality checks'),
  ('affiliate',     74, 'High: scoring, affiliate programme and offer sync'),
  ('research',      72, 'High: evidence collection'),
  ('discovery',     70, 'High: supervisor, discovery and trend scans'),
  ('monitoring',    20, 'Low: link, price and performance monitoring')
on conflict (name) do nothing;

insert into private.scheduled_jobs (name, queue, job_type, interval_minutes) values
  ('supervisor-tick',   'discovery',  'supervisor.tick',        360),
  ('link-monitoring',   'monitoring', 'monitoring.check_links', 720)
on conflict (name) do nothing;

insert into public.system_settings (key, value, description) values
  ('emergency.stop', 'false', 'When true, the worker stops all non-emergency jobs and nothing is published.'),
  ('ai.daily_call_limit', '150', 'Maximum paid/free-tier AI calls per day (mock calls are not counted).'),
  ('search.daily_query_limit', '30', 'Maximum search API queries per day (keeps free tiers within quota).'),
  ('discovery.max_candidates_per_run', '5', 'New product candidates accepted from one discovery run.'),
  ('editorial.max_revisions', '1', 'Automatic rewrites after a failed quality check before rejecting.'),
  ('monitoring.links_per_run', '20', 'Affiliate links checked per monitoring run.'),
  ('supervisor.discovery_interval_days', '7', 'Days between automatic discovery runs per category.'),
  ('supervisor.rescore_after_days', '14', 'Re-score products whose score is older than this.')
on conflict (key) do nothing;

insert into public.policy_rules (key, description, severity, config) values
  ('disclosure_present', 'The article states that it contains affiliate links.', 'block',
    '{"phrases": ["affiliate", "commission"]}'),
  ('min_independent_sources', 'Facts come from enough independent source domains.', 'block',
    '{"min": 2}'),
  ('sources_verified', 'Every cited source is evidence the verification agent marked as supported.', 'block', '{}'),
  ('research_confidence', 'The research report confidence is high enough.', 'block',
    '{"min": 0.5, "regulated_min": 0.8}'),
  ('no_mock_evidence', 'No evidence comes from the mock search provider.', 'block', '{}'),
  ('restricted_category', 'Products in restricted categories are never auto-published.', 'block', '{}'),
  ('banned_phrases', 'No absolute, medical or misleading promotional claims.', 'block',
    '{"phrases": ["guaranteed", "risk-free", "100% safe", "miracle", "cures", "clinically proven", "best price guaranteed"]}'),
  ('word_count', 'Article length is within bounds.', 'block', '{"min": 250, "max": 4000}'),
  ('no_placeholders', 'No placeholder or template text is left in.', 'block',
    '{"phrases": ["lorem ipsum", "todo", "[insert", "tbd", "{{"]}'),
  ('https_links_only', 'Every link in the article uses https.', 'block', '{}'),
  ('price_freshness', 'Prices mentioned were checked recently.', 'warn', '{"max_age_days": 7}'),
  ('title_length', 'Title fits in search results.', 'warn', '{"max": 70}')
on conflict (key) do nothing;

insert into public.disclosures (key, title, body_md) values
  ('affiliate', 'Affiliate disclosure',
   'Some links on this site are affiliate links. If you buy through them we may earn a commission, '
   'at no extra cost to you. Commissions never decide what we recommend: products are assessed with '
   'the method described on our methodology page, and we list the sources behind every claim.')
on conflict (key) do nothing;

-- One main brand initially. The public brand name is a placeholder until
-- domain and trademark checks are complete.
with site as (
  insert into public.sites (name, slug) values ('Main site', 'main')
  on conflict (slug) do update set name = excluded.name
  returning id
)
insert into public.site_settings (site_id, brand_name, tagline)
select id, 'Affiliate Intelligence', 'Independent, evidence-backed product research'
from site
on conflict (site_id) do nothing;

-- Affiliate networks to apply to (names only; status tracks your application).
insert into public.affiliate_networks (name, slug, website_url) values
  ('Amazon Associates UK', 'amazon-associates-uk', 'https://affiliate-program.amazon.co.uk/'),
  ('Awin', 'awin', 'https://www.awin.com/gb'),
  ('CJ Affiliate', 'cj', 'https://www.cj.com/'),
  ('Impact', 'impact', 'https://impact.com/'),
  ('Rakuten Advertising', 'rakuten', 'https://rakutenadvertising.com/'),
  ('eBay Partner Network', 'ebay-partner-network', 'https://partnernetwork.ebay.co.uk/')
on conflict (slug) do nothing;

insert into public.agents (key, name, description) values
  ('supervisor', 'Autonomous Supervisor', 'Assigns work and coordinates workflows.'),
  ('discovery', 'Discovery Agent', 'Finds new products.'),
  ('trend', 'Trend Agent', 'Identifies emerging consumer demand.'),
  ('research', 'Research Agent', 'Collects product and market evidence.'),
  ('verification', 'Verification Agent', 'Verifies claims and product identity.'),
  ('financial', 'Financial Agent', 'Evaluates commissions and commercial potential.'),
  ('editorial', 'Editorial Agent', 'Produces original articles.'),
  ('quality', 'Quality Controller', 'Independently validates content.'),
  ('publishing', 'Publishing Agent', 'Publishes approved articles.'),
  ('monitoring', 'Monitoring Agent', 'Monitors prices, links and performance.')
on conflict (key) do nothing;
