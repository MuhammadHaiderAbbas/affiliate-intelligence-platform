-- Anonymous visitors see published content only.
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into public.categories (id, name, slug, status) values
  ('a0000000-0000-4000-8000-000000000001', 'Test Published', 'test-published', 'published'),
  ('a0000000-0000-4000-8000-000000000002', 'Test Draft', 'test-draft', 'draft');
insert into public.products (id, category_id, name, slug, canonical_key, status) values
  ('a1000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'Visible Product', 'test-visible', 'test visible', 'published'),
  ('a1000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', 'Hidden Product', 'test-hidden', 'test hidden', 'candidate');
insert into public.articles (id, type, title, slug, status) values
  ('a2000000-0000-4000-8000-000000000001', 'guide', 'Draft guide', 'test-draft-guide', 'draft');

set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);

select is((select count(*)::int from public.products where slug like 'test-%'), 1, 'anon sees only the published product');
select is((select count(*)::int from public.categories where slug like 'test-%'), 1, 'anon sees only the published category');
select is((select count(*)::int from public.articles where slug = 'test-draft-guide'), 0, 'anon cannot see draft articles');
select throws_ok($$ select * from public.discovery_jobs $$, '42501', null, 'anon cannot read discovery jobs');
select throws_ok($$ select * from public.research_reports $$, '42501', null, 'anon cannot read research reports directly');
select throws_ok($$ insert into public.categories (name, slug) values ('x', 'x') $$, '42501', null, 'anon cannot insert');
select throws_ok($$ select public.admin_overview() $$, '42501', null, 'anon cannot call dashboard functions');
select lives_ok($$ select * from public.list_paid_reports() $$, 'anon can list paid reports');
select is(public.is_staff(), false, 'anon is not staff');

reset role;
select * from finish();
rollback;
