-- =============================================================================
-- Foundation: extensions, schemas, privileges and shared helper functions.
--
-- Data domains (see docs/ARCHITECTURE.md):
--   public  - data the website and admin dashboard read through the Data API,
--             always protected by RLS.
--   private - operational records (job queue, roles, audit log). Not exposed
--             through the Data API; reached by Edge Functions over SQL.
--   billing - Stripe customers, subscriptions and payments. Not exposed.
-- =============================================================================

create extension if not exists pgcrypto with schema extensions;
create extension if not exists vector with schema extensions;
create extension if not exists pg_trgm with schema extensions;

create schema if not exists private;
create schema if not exists billing;

revoke all on schema private from public, anon, authenticated;
revoke all on schema billing from public, anon, authenticated;
grant usage on schema private to service_role;
grant usage on schema billing to service_role;

alter default privileges in schema private grant all on tables to service_role;
alter default privileges in schema private grant all on sequences to service_role;
alter default privileges in schema billing grant all on tables to service_role;
alter default privileges in schema billing grant all on sequences to service_role;

-- Tables created in public by this project are granted explicitly (see the RLS
-- migration). Stop new tables from inheriting blanket grants for browser roles.
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;

-- -----------------------------------------------------------------------------
-- Generic updated_at trigger
-- -----------------------------------------------------------------------------
create or replace function private.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- Staff roles. Roles live in the private schema so that no browser session can
-- grant itself a role; RLS policies ask the security-definer helpers below.
-- -----------------------------------------------------------------------------
create type private.app_role as enum ('owner', 'admin', 'editor', 'viewer');

create table private.user_roles (
  user_id uuid not null references auth.users (id) on delete cascade,
  role private.app_role not null,
  granted_by uuid references auth.users (id) on delete set null,
  granted_at timestamptz not null default now(),
  primary key (user_id, role)
);

create or replace function public.has_any_role(roles text[])
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from private.user_roles ur
    where ur.user_id = (select auth.uid())
      and ur.role::text = any (roles)
  );
$$;

-- Any staff member may read the admin dashboard.
create or replace function public.is_staff()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.has_any_role(array['owner', 'admin', 'editor', 'viewer']);
$$;

-- Editors may change editorial content; admins may change everything else.
create or replace function public.can_edit_content()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.has_any_role(array['owner', 'admin', 'editor']);
$$;

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.has_any_role(array['owner', 'admin']);
$$;

create or replace function public.is_owner()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.has_any_role(array['owner']);
$$;

-- Roles of the signed-in user, for the admin dashboard's navigation.
create or replace function public.my_roles()
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(ur.role::text order by ur.role), array[]::text[])
  from private.user_roles ur
  where ur.user_id = (select auth.uid());
$$;
