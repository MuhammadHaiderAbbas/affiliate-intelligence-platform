-- =============================================================================
-- Billing (Stripe). Card data never touches this database: Stripe Checkout and
-- the Customer Portal handle it. Entitlements change only through verified
-- webhooks processed by the stripe-webhook Edge Function.
-- =============================================================================

create table billing.customers (
  user_id uuid primary key references auth.users (id) on delete cascade,
  stripe_customer_id text not null unique,
  email text,
  created_at timestamptz not null default now()
);

create table billing.subscriptions (
  id text primary key, -- Stripe subscription id (sub_...)
  user_id uuid references auth.users (id) on delete set null,
  stripe_customer_id text not null,
  status text not null, -- Stripe status: trialing, active, past_due, canceled, ...
  plan_key text, -- pro_monthly, pro_yearly, business_monthly, business_yearly
  price_id text,
  current_period_end timestamptz,
  cancel_at_period_end boolean not null default false,
  canceled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index subscriptions_user_idx on billing.subscriptions (user_id);
create index subscriptions_customer_idx on billing.subscriptions (stripe_customer_id);

create trigger subscriptions_set_updated_at
before update on billing.subscriptions
for each row execute function private.set_updated_at();

create table billing.payments (
  id text primary key, -- Stripe PaymentIntent id (pi_...)
  user_id uuid references auth.users (id) on delete set null,
  stripe_customer_id text,
  amount integer not null, -- minor units (pence)
  currency text not null,
  status text not null,
  kind text not null default 'subscription' check (kind in ('subscription', 'report', 'other')),
  refunded_amount integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger payments_set_updated_at
before update on billing.payments
for each row execute function private.set_updated_at();

create table billing.invoices (
  id text primary key, -- Stripe invoice id (in_...)
  user_id uuid references auth.users (id) on delete set null,
  stripe_customer_id text,
  subscription_id text,
  status text,
  amount_due integer not null default 0,
  amount_paid integer not null default 0,
  currency text not null,
  hosted_invoice_url text,
  period_start timestamptz,
  period_end timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger invoices_set_updated_at
before update on billing.invoices
for each row execute function private.set_updated_at();

-- Idempotency: a Stripe event is processed at most once (unique stripe_event_id).
create table billing.webhook_events (
  id uuid primary key default gen_random_uuid(),
  stripe_event_id text not null unique,
  type text not null,
  livemode boolean not null default false,
  status text not null default 'processing' check (status in ('processing', 'processed', 'failed', 'ignored')),
  attempts integer not null default 1,
  error text,
  received_at timestamptz not null default now(),
  processed_at timestamptz
);

create index webhook_events_received_idx on billing.webhook_events (received_at desc);

create table billing.report_purchases (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  research_report_id uuid not null references public.research_reports (id) on delete cascade,
  checkout_session_id text not null unique,
  payment_intent_id text,
  amount integer not null,
  currency text not null,
  purchased_at timestamptz not null default now(),
  unique (user_id, research_report_id)
);

create table billing.refund_requests (
  id uuid primary key default gen_random_uuid(),
  payment_intent_id text not null,
  amount integer, -- null = full refund
  reason text not null,
  requested_by uuid not null references auth.users (id),
  status text not null default 'requested' check (status in ('requested', 'succeeded', 'failed')),
  stripe_refund_id text,
  error text,
  created_at timestamptz not null default now(),
  completed_at timestamptz
);

-- -----------------------------------------------------------------------------
-- Entitlements exposed to signed-in users (read-only, their own data only).
-- -----------------------------------------------------------------------------
create or replace function public.my_entitlement()
returns table (tier text, plan_key text, status text, current_period_end timestamptz, cancel_at_period_end boolean)
language sql
stable
security definer
set search_path = ''
as $$
  with best as (
    select s.plan_key, s.status, s.current_period_end, s.cancel_at_period_end
    from billing.subscriptions s
    where s.user_id = (select auth.uid())
      and s.status in ('active', 'trialing', 'past_due')
    order by case when s.plan_key like 'business%' then 0 else 1 end, s.current_period_end desc nulls last
    limit 1
  )
  select
    case
      when b.plan_key like 'business%' then 'business'
      when b.plan_key like 'pro%' then 'pro'
      else 'free'
    end,
    b.plan_key, coalesce(b.status, 'none'), b.current_period_end, coalesce(b.cancel_at_period_end, false)
  from (select 1) one
  left join best b on true;
$$;

create or replace function public.has_report_access(report_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  -- Buyers of the report, and Business subscribers (all reports included).
  select exists (
    select 1 from billing.report_purchases rp
    where rp.research_report_id = report_id and rp.user_id = (select auth.uid())
  ) or exists (select 1 from public.my_entitlement() e where e.tier = 'business');
$$;

create or replace function public.my_report_purchases()
returns table (research_report_id uuid, purchased_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select rp.research_report_id, rp.purchased_at
  from billing.report_purchases rp
  where rp.user_id = (select auth.uid())
  order by rp.purchased_at desc;
$$;
