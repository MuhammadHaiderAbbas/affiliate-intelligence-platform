-- Every browser-reachable table is protected, and browser roles have no
-- access to the private and billing schemas.
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

select is_empty(
  $$ select tablename::text from pg_tables where schemaname = 'public' and not rowsecurity $$,
  'every table in the public schema has RLS enabled'
);

select is_empty(
  $$ select c.relname::text from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind = 'r'
       and not exists (select 1 from pg_policy p where p.polrelid = c.oid) $$,
  'every table in the public schema has at least one policy'
);

select ok(not has_schema_privilege('anon', 'private', 'usage'), 'anon cannot use the private schema');
select ok(not has_schema_privilege('authenticated', 'private', 'usage'), 'authenticated cannot use the private schema');
select ok(not has_schema_privilege('anon', 'billing', 'usage'), 'anon cannot use the billing schema');
select ok(not has_schema_privilege('authenticated', 'billing', 'usage'), 'authenticated cannot use the billing schema');

select ok(not has_table_privilege('anon', 'public.aip_agent_runs', 'select'), 'anon cannot read agent runs');
select ok(not has_table_privilege('anon', 'public.evidence', 'select'), 'anon cannot read evidence');
select ok(not has_table_privilege('anon', 'public.system_settings', 'select'), 'anon cannot read system settings');
select ok(not has_table_privilege('anon', 'public.products', 'insert'), 'anon cannot insert products');
select ok(not has_table_privilege('authenticated', 'public.aip_agent_runs', 'insert'), 'nobody writes agent runs from a browser');
select ok(not has_table_privilege('authenticated', 'public.article_checks', 'insert'), 'nobody writes quality checks from a browser');
select ok(not has_table_privilege('authenticated', 'public.publication_events', 'insert'), 'nobody writes publication events from a browser');

-- Only an explicit allowlist of public functions is executable by anon.
select set_eq(
  $$ select p.proname::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'execute') $$,
  array['has_any_role', 'is_staff', 'can_edit_content', 'aip_is_admin', 'is_owner', 'list_paid_reports'],
  'anon can execute only the RLS helpers and the paid report list'
);

select ok(not has_function_privilege('authenticated', 'public.bootstrap_owner(uuid)', 'execute'),
  'browser sessions cannot bootstrap an owner');

select * from finish();
rollback;
