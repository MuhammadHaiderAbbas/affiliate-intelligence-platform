-- One admin sign-in for every site in this Supabase project.
--
-- Several separate sites share this project's Supabase Auth: the portfolio
-- (personalportfolio.website), this affiliate site, and others. Each keeps its
-- own tables and its own idea of who is an admin. The admin hub is one sign-in
-- page (hosted with the portfolio) that lists the sites the signed-in account
-- can manage and opens each one already signed in.
--
-- This migration only adds a list of sites and a read-only function that
-- checks each site's own admin list. It changes no other app's tables or
-- permissions. Written so it can run more than once.

create table if not exists public.hub_sites (
  key text primary key check (key ~ '^[a-z0-9-]{2,40}$'),
  name text not null,
  admin_url text not null check (admin_url ~ '^https://'),
  description text not null default '',
  -- true: the hub can open this site already signed in (it shares Supabase Auth).
  -- false: the site has its own login, so the hub only links to it.
  single_sign_on boolean not null default true,
  sort_order int not null default 0
);

alter table public.hub_sites enable row level security;
revoke all on public.hub_sites from anon, authenticated;
-- Read only through public.hub_my_sites(); no direct access from the API.
drop policy if exists hub_sites_no_direct_access on public.hub_sites;
create policy hub_sites_no_direct_access on public.hub_sites for select to authenticated using (false);

insert into public.hub_sites (key, name, admin_url, description, single_sign_on, sort_order) values
  ('portfolio', 'Portfolio', 'https://personalportfolio.website/admin/',
   'Projects, blog posts, messages and the AI writer.', true, 10),
  ('affiliate', 'Affiliate site', 'https://muhammadhaiderabbas.github.io/affiliate-intelligence-platform/admin/',
   'Products, imports, AI articles and agents.', true, 20)
on conflict (key) do nothing;

-- Whether the signed-in user is an admin of one site, by that site's own rules.
-- Reads other apps' tables but never changes them.
create or replace function private.hub_can_admin(p_key text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    return false;
  end if;
  case p_key
    when 'portfolio' then
      return exists (select 1 from public.admins a where a.user_id = v_uid);
    when 'affiliate' then
      return exists (select 1 from private.user_roles r where r.user_id = v_uid);
    when 'acos' then
      if to_regclass('acos.users') is null then return false; end if;
      return exists (select 1 from acos.users u where u.auth_id = v_uid and u.is_active and u.role in ('owner', 'admin'));
    when 'aurex' then
      if to_regclass('aurex.profiles') is null then return false; end if;
      return exists (select 1 from aurex.profiles p where p.id = v_uid and p.role = 'admin');
    else
      return false;
  end case;
end;
$$;

revoke all on function private.hub_can_admin(text) from public, anon, authenticated;

-- The sites the signed-in user can manage. Sites with their own login are
-- listed for anyone who is an admin of at least one site.
create or replace function public.hub_my_sites()
returns table (key text, name text, admin_url text, description text, single_sign_on boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_any boolean;
begin
  if (select auth.uid()) is null then
    return;
  end if;
  select bool_or(private.hub_can_admin(s.key)) into v_any from public.hub_sites s where s.single_sign_on;
  return query
    select s.key, s.name, s.admin_url, s.description, s.single_sign_on
    from public.hub_sites s
    where (s.single_sign_on and private.hub_can_admin(s.key))
       or (not s.single_sign_on and coalesce(v_any, false))
    order by s.sort_order, s.name;
end;
$$;

revoke all on function public.hub_my_sites() from public, anon;
grant execute on function public.hub_my_sites() to authenticated;
