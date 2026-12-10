-- =============================================================================
-- Users and sites
-- =============================================================================

-- Append-only audit log (created early so later migrations can reference it).
create table private.audit_logs (
  id bigint generated always as identity primary key,
  actor text not null,
  action text not null,
  entity_type text,
  entity_id text,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index audit_logs_created_at_idx on private.audit_logs (created_at desc);
create index audit_logs_entity_idx on private.audit_logs (entity_type, entity_id);

create or replace function private.prevent_audit_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'audit_logs is append-only';
end;
$$;

create trigger audit_logs_append_only
before update or delete on private.audit_logs
for each row execute function private.prevent_audit_mutation();

create or replace function private.audit(
  p_actor text,
  p_action text,
  p_entity_type text default null,
  p_entity_id text default null,
  p_detail jsonb default '{}'::jsonb
)
returns void
language sql
set search_path = ''
as $$
  insert into private.audit_logs (actor, action, entity_type, entity_id, detail)
  values (p_actor, p_action, p_entity_type, p_entity_id, coalesce(p_detail, '{}'::jsonb));
$$;

-- -----------------------------------------------------------------------------
-- Profiles
-- -----------------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text check (char_length(display_name) <= 120),
  avatar_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger profiles_set_updated_at
before update on public.profiles
for each row execute function private.set_updated_at();

create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- The Supabase project may be shared with other apps, so only accounts that
  -- signed up on this site (user metadata app = 'affiliate') get a profile.
  -- Staff get one when a role is granted (see private.ensure_profile below).
  if coalesce(new.raw_user_meta_data ->> 'app', '') <> 'affiliate' then
    return new;
  end if;
  insert into public.profiles (id, display_name)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'display_name', split_part(new.email, '@', 1)))
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
after insert on auth.users
for each row execute function private.handle_new_user();

-- Anyone given a staff role gets a profile too, whatever app they signed up on.
create or replace function private.ensure_profile()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, display_name)
  select u.id, coalesce(u.raw_user_meta_data ->> 'display_name', split_part(u.email, '@', 1))
  from auth.users u
  where u.id = new.user_id
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger ensure_profile_on_role
after insert on private.user_roles
for each row execute function private.ensure_profile();

create table public.user_preferences (
  user_id uuid primary key references auth.users (id) on delete cascade,
  email_alerts boolean not null default false,
  preferred_category_ids uuid[] not null default '{}',
  updated_at timestamptz not null default now()
);

create trigger user_preferences_set_updated_at
before update on public.user_preferences
for each row execute function private.set_updated_at();

-- user_roles is defined in the foundation migration (private schema).

-- -----------------------------------------------------------------------------
-- Role management (owners only), audited.
-- -----------------------------------------------------------------------------
create or replace function public.admin_grant_role(target_user uuid, target_role text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_owner() then
    raise exception 'only owners can grant roles' using errcode = '42501';
  end if;
  insert into private.user_roles (user_id, role, granted_by)
  values (target_user, target_role::private.app_role, (select auth.uid()))
  on conflict do nothing;
  perform private.audit((select auth.uid())::text, 'role.grant', 'user', target_user::text,
    jsonb_build_object('role', target_role));
end;
$$;

create or replace function public.admin_revoke_role(target_user uuid, target_role text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_owner() then
    raise exception 'only owners can revoke roles' using errcode = '42501';
  end if;
  if target_user = (select auth.uid()) and target_role = 'owner' then
    raise exception 'owners cannot remove their own owner role';
  end if;
  delete from private.user_roles where user_id = target_user and role = target_role::private.app_role;
  perform private.audit((select auth.uid())::text, 'role.revoke', 'user', target_user::text,
    jsonb_build_object('role', target_role));
end;
$$;

-- First-run bootstrap: make a user the owner, only while no owner exists.
-- Executable by the service role only (see scripts/create-admin.mjs).
create or replace function public.bootstrap_owner(target_user uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from private.user_roles where role = 'owner') then
    raise exception 'an owner already exists; ask an owner to grant roles';
  end if;
  insert into private.user_roles (user_id, role) values (target_user, 'owner');
  perform private.audit('system', 'role.bootstrap_owner', 'user', target_user::text, '{}'::jsonb);
end;
$$;

create or replace function public.admin_list_staff()
returns table (user_id uuid, email text, display_name text, roles text[], last_sign_in_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_staff() then
    raise exception 'staff only' using errcode = '42501';
  end if;
  return query
    select u.id, u.email::text, p.display_name,
           array_agg(ur.role::text order by ur.role), u.last_sign_in_at
    from private.user_roles ur
    join auth.users u on u.id = ur.user_id
    left join public.profiles p on p.id = u.id
    group by u.id, u.email, p.display_name, u.last_sign_in_at
    order by u.email;
end;
$$;

-- Owners look up an existing account by exact email before granting a role.
create or replace function public.admin_find_user(p_email text)
returns table (user_id uuid, email text, created_at timestamptz, last_sign_in_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_owner() then
    raise exception 'owners only' using errcode = '42501';
  end if;
  return query
    select u.id, u.email::text, u.created_at, u.last_sign_in_at
    from auth.users u where lower(u.email) = lower(trim(p_email));
end;
$$;

-- -----------------------------------------------------------------------------
-- Sites (one main brand initially; the schema allows more later)
-- -----------------------------------------------------------------------------
create table public.sites (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique,
  status text not null default 'active' check (status in ('active', 'paused')),
  locale text not null default 'en-GB',
  currency text not null default 'GBP',
  created_at timestamptz not null default now()
);

create table public.site_domains (
  id uuid primary key default gen_random_uuid(),
  site_id uuid not null references public.sites (id) on delete cascade,
  hostname text not null unique,
  is_primary boolean not null default false,
  verified_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.site_settings (
  site_id uuid primary key references public.sites (id) on delete cascade,
  brand_name text not null,
  tagline text,
  autopublish_enabled boolean not null default false,
  min_publish_score numeric(5, 2) not null default 60,
  require_affiliate_offer boolean not null default true,
  settings jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create trigger site_settings_set_updated_at
before update on public.site_settings
for each row execute function private.set_updated_at();
