-- Imported products: publishing rule and who can read the import tables.
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into public.categories (id, name, slug, status, risk_class) values
  ('b0000000-0000-4000-8000-000000000001', 'Import ok', 'import-ok', 'published', 'standard'),
  ('b0000000-0000-4000-8000-000000000002', 'Import restricted', 'import-restricted', 'published', 'restricted');
insert into public.products (id, category_id, name, slug, canonical_key, source_network, source_product_id) values
  ('b1000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000001', 'Imported', 'import-one', 'import one', 'ebay', 'pgtap-1'),
  ('b1000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000002', 'Restricted', 'import-two', 'import two', 'ebay', 'pgtap-2');

select throws_ok(
  $$ update public.products set status = 'published' where slug = 'import-one' $$,
  '23514', null, 'an imported product cannot be published without media');

insert into public.product_media (product_id, kind, url, provider)
select p.id, m.kind, m.url, 'test'
from public.products p
cross join (values ('image', 'https://img.test/1.jpg'), ('image', 'https://img.test/2.jpg'), ('image', 'https://img.test/3.jpg')) as m(kind, url)
where p.slug like 'import-%';

select throws_ok(
  $$ update public.products set status = 'published' where slug = 'import-one' $$,
  '23514', null, 'three photos without a video are not enough');

insert into public.product_media (product_id, kind, url, embed_url, provider)
select id, 'video', 'https://www.youtube.com/watch?v=abcdefghijk', 'https://www.youtube-nocookie.com/embed/abcdefghijk', 'test'
from public.products where slug like 'import-%';

select lives_ok(
  $$ update public.products set status = 'published' where slug = 'import-one' $$,
  'three photos and a video can be published');
select throws_ok(
  $$ update public.products set status = 'published' where slug = 'import-two' $$,
  '23514', null, 'restricted categories are never published automatically');
select throws_ok(
  $$ insert into public.products (name, slug, canonical_key, status, source_network) values ('x', 'import-x', 'import x', 'candidate', 'ebay') $$,
  '23514', null, 'an imported product needs its network id');

insert into public.import_sources (network, label) values ('ebay', 'test source');

set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select is((select count(*)::int from public.product_media where url like 'https://img.test/%'), 3, 'anon sees the photos of the published product only');
select throws_ok($$ select * from public.import_sources $$, '42501', null, 'anon cannot read import sources');
select throws_ok($$ select * from public.import_runs $$, '42501', null, 'anon cannot read import runs');
select throws_ok($$ select * from public.import_skips $$, '42501', null, 'anon cannot read skipped products');

reset role;
select * from finish();
rollback;
