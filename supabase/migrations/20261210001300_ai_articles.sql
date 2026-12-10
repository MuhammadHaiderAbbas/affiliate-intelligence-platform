-- =============================================================================
-- AI articles: written, reviewed and published by the article engine
-- (packages/article-engine), run twice a day by GitHub Actions.
-- =============================================================================

-- A new article type for informative and creative pieces (/articles/...).
alter table public.articles drop constraint if exists articles_type_check;
alter table public.articles add constraint articles_type_check
  check (type in ('review', 'comparison', 'guide', 'alternatives', 'deal', 'insight'));

alter table public.articles
  add column if not exists origin text not null default 'staff' check (origin in ('staff', 'pipeline', 'ai')),
  -- Normalised topic, unique so the same subject is never published twice.
  add column if not exists topic_key text,
  add column if not exists primary_keyword text,
  add column if not exists tags text[] not null default '{}',
  add column if not exists faq jsonb not null default '[]'::jsonb check (jsonb_typeof(faq) = 'array'),
  add column if not exists cover_image_url text check (cover_image_url is null or cover_image_url ~ '^https://'),
  add column if not exists cover_image_alt text,
  add column if not exists reading_minutes integer check (reading_minutes is null or reading_minutes > 0),
  add column if not exists ai_model text,
  add column if not exists ai_review jsonb;

create unique index if not exists articles_topic_key_idx on public.articles (topic_key) where topic_key is not null;
create index if not exists articles_origin_idx on public.articles (origin, created_at desc);

-- One row per scheduled slot (UK date + morning/noon). The unique index makes
-- reruns idempotent: a slot that published is never published again.
create table public.article_generation_runs (
  id uuid primary key default gen_random_uuid(),
  slot_date date not null,
  slot text not null check (slot in ('morning', 'noon', 'manual')),
  status text not null default 'running' check (status in ('running', 'published', 'held', 'failed')),
  attempts integer not null default 1 check (attempts > 0),
  trigger text,
  run_url text,
  model text,
  topic text,
  article_id uuid references public.articles (id) on delete set null,
  review_scores jsonb,
  rejected_topics jsonb not null default '[]'::jsonb,
  calls integer,
  tokens_in integer,
  tokens_out integer,
  error text,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);

create unique index article_generation_runs_slot_idx
  on public.article_generation_runs (slot_date, slot) where slot <> 'manual';
create index article_generation_runs_started_idx on public.article_generation_runs (started_at desc);

revoke all on public.article_generation_runs from anon, authenticated;
alter table public.article_generation_runs enable row level security;
grant select on public.article_generation_runs to authenticated;
create policy "staff read" on public.article_generation_runs
  for select to authenticated using ((select public.is_staff()));

insert into public.system_settings (key, value, description) values
  ('articles.enabled', 'true', 'When false, the scheduled AI article runs do nothing.'),
  ('articles.autopublish', 'true',
   'When true, AI articles that pass every check and the AI review go live straight away. When false they wait on the AI articles page for a staff member to publish them.')
on conflict (key) do nothing;

-- -----------------------------------------------------------------------------
-- Dashboard actions for AI articles. These bypass the job queue on purpose: AI
-- articles were already checked and reviewed, and the site rebuilds on its own
-- schedule (or straight away from the deploy workflow).
-- -----------------------------------------------------------------------------
create or replace function public.admin_publish_ai_article(p_article_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor text := (select auth.uid())::text;
  v_article public.articles;
  v_path text;
begin
  if not (select public.can_edit_content()) then
    raise exception 'editor role required' using errcode = '42501';
  end if;
  select * into v_article from public.articles where id = p_article_id and origin = 'ai' for update;
  if not found then raise exception 'AI article not found'; end if;
  if v_article.quality_status <> 'passed' then raise exception 'This article has not passed its checks'; end if;
  if coalesce((select (value)::boolean from public.system_settings where key = 'emergency.stop'), false) then
    raise exception 'Emergency stop is on';
  end if;
  v_path := '/' || case v_article.type when 'insight' then 'articles' when 'guide' then 'guides' when 'review' then 'reviews'
    when 'comparison' then 'comparisons' when 'alternatives' then 'alternatives' else 'deals' end || '/' || v_article.slug || '/';
  update public.articles set status = 'published', published_at = coalesce(published_at, now()) where id = p_article_id;
  insert into public.published_pages (article_id, path, published_version, published_at, unpublished_at)
  values (p_article_id, v_path, v_article.current_version, now(), null)
  on conflict (article_id) do update set path = excluded.path, published_version = excluded.published_version,
    published_at = excluded.published_at, unpublished_at = null;
  insert into public.publication_events (article_id, event, detail)
  values (p_article_id, 'published', jsonb_build_object('requested_by', 'user:' || v_actor, 'path', v_path));
  update public.article_generation_runs set status = 'published' where article_id = p_article_id and status = 'held';
  perform private.audit(v_actor, 'article.publish_ai', 'article', p_article_id::text, '{}'::jsonb);
end;
$$;

create or replace function public.admin_unpublish_ai_article(p_article_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor text := (select auth.uid())::text;
begin
  if not (select public.can_edit_content()) then
    raise exception 'editor role required' using errcode = '42501';
  end if;
  update public.articles set status = 'archived' where id = p_article_id and origin = 'ai' and status in ('published', 'approved');
  if not found then raise exception 'Published or waiting AI article not found'; end if;
  update public.published_pages set unpublished_at = now() where article_id = p_article_id;
  insert into public.publication_events (article_id, event, detail)
  values (p_article_id, 'unpublished', jsonb_build_object('requested_by', 'user:' || v_actor, 'reason', p_reason));
  perform private.audit(v_actor, 'article.unpublish_ai', 'article', p_article_id::text, jsonb_build_object('reason', p_reason));
end;
$$;

revoke execute on function public.admin_publish_ai_article(uuid), public.admin_unpublish_ai_article(uuid, text)
  from public, anon;
grant execute on function public.admin_publish_ai_article(uuid), public.admin_unpublish_ai_article(uuid, text)
  to authenticated;
