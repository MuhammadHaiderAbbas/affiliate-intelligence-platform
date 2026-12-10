-- =============================================================================
-- LOCAL DEMO DATA ONLY. Applied by `supabase db reset` / `supabase start`.
-- Never pushed to production (`supabase db push` does not run seeds).
-- All URLs point at example.com and are clearly fictional.
-- =============================================================================

insert into public.categories (id, name, slug, description, status, sort_order) values
  ('10000000-0000-4000-8000-000000000001', 'Home Office', 'home-office',
   'Desks, chairs and accessories for working from home.', 'published', 1),
  ('10000000-0000-4000-8000-000000000002', 'Audio', 'audio',
   'Headphones, earbuds and speakers.', 'published', 2),
  ('10000000-0000-4000-8000-000000000003', 'Supplements', 'supplements',
   'Health supplements (restricted: never auto-published).', 'draft', 3);

update public.categories set risk_class = 'restricted' where slug = 'supplements';

insert into public.merchants (id, name, slug, website_url) values
  ('20000000-0000-4000-8000-000000000001', 'Demo Retailer', 'demo-retailer', 'https://shop.example.com'),
  ('20000000-0000-4000-8000-000000000002', 'Example Electronics', 'example-electronics', 'https://electronics.example.com');

insert into public.affiliate_programmes (id, network_id, merchant_id, name, commission_value, cookie_days, status)
select '30000000-0000-4000-8000-000000000001', n.id, '20000000-0000-4000-8000-000000000001',
       'Demo Retailer UK', 5.0, 30, 'approved'
from public.affiliate_networks n where n.slug = 'awin';

insert into public.products (id, category_id, brand, name, slug, canonical_key, summary, status, verification_status, published_at) values
  ('40000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'Acme', 'ErgoChair Pro',
   'acme-ergochair-pro', 'acme ergochair pro',
   'A demo ergonomic office chair with adjustable lumbar support.', 'published', 'verified', now()),
  ('40000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001', 'Acme', 'StandDesk 2',
   'acme-standdesk-2', 'acme standdesk 2',
   'A demo electric sit-stand desk with memory presets.', 'published', 'verified', now()),
  ('40000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000002', 'Sonora', 'Quiet ANC Headphones',
   'sonora-quiet-anc-headphones', 'sonora quiet anc headphones',
   'Demo over-ear noise-cancelling headphones.', 'published', 'verified', now());

insert into public.product_offers (id, product_id, merchant_id, programme_id, url, price, availability, last_checked_at) values
  ('50000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001',
   '30000000-0000-4000-8000-000000000001', 'https://shop.example.com/ergochair-pro', 249.99, 'in_stock', now()),
  ('50000000-0000-4000-8000-000000000002', '40000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001',
   '30000000-0000-4000-8000-000000000001', 'https://shop.example.com/standdesk-2', 399.00, 'in_stock', now()),
  ('50000000-0000-4000-8000-000000000003', '40000000-0000-4000-8000-000000000003', '20000000-0000-4000-8000-000000000002',
   null, 'https://electronics.example.com/quiet-anc', 179.00, 'in_stock', now());

insert into public.affiliate_links (slug, offer_id, programme_id, destination_url) values
  ('acme-ergochair-pro', '50000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000001',
   'https://shop.example.com/ergochair-pro?aff=demo'),
  ('acme-standdesk-2', '50000000-0000-4000-8000-000000000002', '30000000-0000-4000-8000-000000000001',
   'https://shop.example.com/standdesk-2?aff=demo');

insert into public.opportunity_scores (product_id, score, components, model_version) values
  ('40000000-0000-4000-8000-000000000001', 72.5, '{"demand": 0.7, "commission": 0.6}', 'demo'),
  ('40000000-0000-4000-8000-000000000002', 64.0, '{"demand": 0.6, "commission": 0.6}', 'demo');

-- Seed articles are inserted as the database owner (not a browser session), so
-- the article guard trigger allows the published status here.
insert into public.articles (id, site_id, type, title, slug, excerpt, body_md, status, quality_status,
                             quality_checked_version, published_at)
select '60000000-0000-4000-8000-000000000001', s.id, 'review', 'Acme ErgoChair Pro review (demo)',
  'acme-ergochair-pro-review', 'Demo review used for local development.',
  E'> This page contains affiliate links; we may earn a commission.\n\n'
  '## Verdict\n\nThis is **demo content** generated for local development. It shows how a review page '
  'looks: a short verdict, the facts we could verify, and the sources behind them.\n\n'
  '## What we verified\n\n- Adjustable lumbar support (source 1)\n- Five-year warranty (source 2)\n\n'
  '## What we could not verify\n\n- Claims about all-day comfort.\n',
  'published', 'passed', 1, now()
from public.sites s where s.slug = 'main';

insert into public.articles (id, site_id, type, title, slug, excerpt, body_md, status, quality_status,
                             quality_checked_version, published_at)
select '60000000-0000-4000-8000-000000000002', s.id, 'guide', 'How we choose home office gear (demo)',
  'how-we-choose-home-office-gear', 'Demo buying guide.',
  E'> This page contains affiliate links; we may earn a commission.\n\n'
  '## Start with your space\n\nMeasure your desk area before buying. This guide is **demo content**.\n',
  'published', 'passed', 1, now()
from public.sites s where s.slug = 'main';

insert into public.article_products (article_id, product_id, position, verdict) values
  ('60000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000001', 1, 'Recommended (demo)'),
  ('60000000-0000-4000-8000-000000000002', '40000000-0000-4000-8000-000000000001', 1, null),
  ('60000000-0000-4000-8000-000000000002', '40000000-0000-4000-8000-000000000002', 2, null);

insert into public.article_sources (article_id, position, url, title) values
  ('60000000-0000-4000-8000-000000000001', 1, 'https://docs.example.com/ergochair-pro-spec', 'Manufacturer specification (demo)'),
  ('60000000-0000-4000-8000-000000000001', 2, 'https://reviews.example.org/ergochair-pro', 'Independent review (demo)');

insert into public.published_pages (article_id, path, published_version) values
  ('60000000-0000-4000-8000-000000000001', '/reviews/acme-ergochair-pro-review/', 1),
  ('60000000-0000-4000-8000-000000000002', '/guides/how-we-choose-home-office-gear/', 1);

-- Local development: let the mock pipeline run end to end without an offer.
update public.site_settings set require_affiliate_offer = false;
