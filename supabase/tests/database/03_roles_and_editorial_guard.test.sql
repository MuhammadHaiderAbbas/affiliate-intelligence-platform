-- Customers, editors, admins and owners get exactly their own permissions.
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (id, email) values
  ('b0000000-0000-4000-8000-00000000000a', 'owner@example.com'),
  ('b0000000-0000-4000-8000-00000000000b', 'admin@example.com'),
  ('b0000000-0000-4000-8000-00000000000c', 'editor@example.com');
insert into auth.users (id, email, raw_user_meta_data) values
  ('b0000000-0000-4000-8000-00000000000d', 'customer@example.com', '{"app":"affiliate"}'),
  ('b0000000-0000-4000-8000-00000000000e', 'other-app@example.com', '{}');
insert into private.user_roles (user_id, role) values
  ('b0000000-0000-4000-8000-00000000000a', 'owner'),
  ('b0000000-0000-4000-8000-00000000000b', 'admin'),
  ('b0000000-0000-4000-8000-00000000000c', 'editor');
insert into public.articles (id, type, title, slug, status, body_md) values
  ('b1000000-0000-4000-8000-000000000001', 'review', 'Live review', 'test-live-review', 'published', 'live body'),
  ('b1000000-0000-4000-8000-000000000002', 'review', 'Draft review', 'test-draft-review', 'draft', 'draft body');

select ok(exists (select 1 from public.profiles where id = 'b0000000-0000-4000-8000-00000000000d'),
  'a profile is created for a user who signed up on this site');
select ok(not exists (select 1 from public.profiles where id = 'b0000000-0000-4000-8000-00000000000e'),
  'users of other apps sharing the project get no profile');
select ok(exists (select 1 from public.profiles where id = 'b0000000-0000-4000-8000-00000000000c'),
  'staff get a profile when a role is granted');

-- Customer -------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b0000000-0000-4000-8000-00000000000d","role":"authenticated"}', true);
select is(public.is_staff(), false, 'customer is not staff');
select is((select count(*)::int from public.aip_agent_runs), 0, 'customer sees no agent runs');
select throws_ok($$ select public.admin_overview() $$, '42501', 'staff only', 'customer cannot read the dashboard');
select throws_ok($$ select public.admin_grant_role('b0000000-0000-4000-8000-00000000000d', 'admin') $$,
  '42501', 'only owners can grant roles', 'customer cannot grant themselves a role');
select is((select count(*)::int from public.profiles), 1, 'customer sees only their own profile');
select is((select tier from public.my_entitlement()), 'free', 'customer without a subscription is on the free tier');
select throws_ok($$ select * from public.subscriber_opportunities() $$, '42501', null,
  'opportunity rankings need a paid plan');
update public.system_settings set value = 'true' where key = 'emergency.stop';
reset role;
select is((select value from public.system_settings where key = 'emergency.stop'), 'false'::jsonb,
  'customer cannot change system settings');

-- Editor ---------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b0000000-0000-4000-8000-00000000000c","role":"authenticated"}', true);
select is(public.can_edit_content(), true, 'editor can edit content');
select is(public.aip_is_admin(), false, 'editor is not an admin');
select lives_ok($$ insert into public.articles (type, title, slug) values ('guide', 'New guide', 'test-new-guide') $$,
  'editor can create a draft article');
select throws_ok($$ insert into public.articles (type, title, slug, status) values ('guide', 'X', 'test-x', 'published') $$,
  '42501', null, 'editor cannot create a published article');
select throws_ok($$ update public.articles set status = 'published' where slug = 'test-draft-review' $$,
  '42501', null, 'editor cannot publish directly');
update public.articles set body_md = 'changed' where slug = 'test-live-review';
delete from public.articles where slug = 'test-live-review';
select throws_ok($$ update public.articles set quality_status = 'passed' where slug = 'test-draft-review' $$,
  '42501', null, 'editor cannot mark an article as quality-checked');
select lives_ok($$ select public.admin_request_publish('b1000000-0000-4000-8000-000000000002') $$,
  'editor can request publication through the controller');
select throws_ok($$ select public.admin_enqueue('supervisor.tick', '{}') $$, '42501', null,
  'editor cannot start admin jobs');
update public.categories set name = 'renamed' where true;
reset role;
select is((select count(*)::int from public.categories where name = 'renamed'), 0, 'editor cannot change categories');
select is((select body_md from public.articles where slug = 'test-live-review'), 'live body',
  'editor cannot change or delete a live article (only the publication controller can)');

-- Admin ----------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b0000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
select lives_ok($$ update public.system_settings set value = 'true' where key = 'emergency.stop' $$,
  'admin can change system settings');
select ok((public.admin_overview() ->> 'emergency_stop')::boolean, 'dashboard overview reports the emergency stop');
select throws_ok($$ select public.admin_grant_role('b0000000-0000-4000-8000-00000000000d', 'admin') $$,
  '42501', 'only owners can grant roles', 'admins cannot grant roles');
select throws_ok($$ select public.admin_enqueue('publishing.publish', '{}') $$, 'P0001', null,
  'publishing cannot be enqueued as a generic dashboard job');
select throws_ok($$ select * from public.admin_find_user('customer@example.com') $$, '42501', 'owners only',
  'admins cannot look up accounts by email');
reset role;
select ok(exists (select 1 from private.audit_logs where action = 'system_settings.update'),
  'settings changes are audited');

-- Owner ----------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b0000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
select is((select user_id from public.admin_find_user(' Customer@Example.com ')), 'b0000000-0000-4000-8000-00000000000d'::uuid,
  'owners can find an account by email (case-insensitive)');
select lives_ok($$ select public.admin_grant_role('b0000000-0000-4000-8000-00000000000d', 'viewer') $$,
  'owner can grant roles');
select throws_ok($$ select public.admin_revoke_role('b0000000-0000-4000-8000-00000000000a', 'owner') $$,
  'P0001', null, 'owner cannot remove their own owner role');
reset role;
select throws_ok($$ select public.bootstrap_owner('b0000000-0000-4000-8000-00000000000d') $$,
  'P0001', null, 'bootstrap is refused once an owner exists');

select * from finish();
rollback;
