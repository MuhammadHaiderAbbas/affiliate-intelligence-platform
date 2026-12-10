-- Billing isolation, entitlements, webhook idempotency, audit immutability.
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (id, email) values
  ('c0000000-0000-4000-8000-00000000000a', 'pro@example.com'),
  ('c0000000-0000-4000-8000-00000000000b', 'free@example.com');
insert into billing.customers (user_id, stripe_customer_id) values
  ('c0000000-0000-4000-8000-00000000000a', 'cus_test_pro');
insert into billing.subscriptions (id, user_id, stripe_customer_id, status, plan_key) values
  ('sub_test_1', 'c0000000-0000-4000-8000-00000000000a', 'cus_test_pro', 'active', 'pro_monthly');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c0000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
select is((select tier from public.my_entitlement()), 'pro', 'an active pro subscription gives the pro tier');
select lives_ok($$ select * from public.subscriber_opportunities() $$, 'pro subscribers can read opportunity rankings');
select throws_ok($$ select * from billing.subscriptions $$, '42501', null, 'subscriptions are not readable directly');
select throws_ok($$ select public.get_report(gen_random_uuid()) $$, '42501', 'purchase required',
  'reports need a purchase');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c0000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
select is((select tier from public.my_entitlement()), 'free', 'other users do not inherit the subscription');
reset role;

update billing.subscriptions set status = 'canceled' where id = 'sub_test_1';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c0000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
select is((select tier from public.my_entitlement()), 'free', 'a cancelled subscription returns the user to free');
reset role;

-- Business subscribers can read every paid report; Professional subscribers cannot.
insert into public.products (id, name, slug, canonical_key, status) values
  ('c2000000-0000-4000-8000-0000000000b1', 'Report product', 'report-test-product', 'report test product', 'published');
insert into public.research_reports (id, product_id, status, title, body_md, is_paid, price_gbp) values
  ('c5000000-0000-4000-8000-000000000001', 'c2000000-0000-4000-8000-0000000000b1', 'complete', 'Paid', 'Body', true, 9.99);
insert into billing.subscriptions (id, user_id, stripe_customer_id, status, plan_key) values
  ('sub_test_2', 'c0000000-0000-4000-8000-00000000000b', 'cus_test_business', 'active', 'business_yearly');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c0000000-0000-4000-8000-00000000000b","role":"authenticated"}', true);
select is((select tier from public.my_entitlement()), 'business', 'a business plan gives the business tier');
select is((select body_md from public.get_report('c5000000-0000-4000-8000-000000000001')), 'Body',
  'business subscribers can read paid reports');
reset role;
update billing.subscriptions set status = 'active' where id = 'sub_test_1';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c0000000-0000-4000-8000-00000000000a","role":"authenticated"}', true);
select throws_ok($$ select public.get_report('c5000000-0000-4000-8000-000000000001') $$, '42501', 'purchase required',
  'professional subscribers still need to buy a report');
reset role;

insert into billing.webhook_events (stripe_event_id, type) values ('evt_test_1', 'invoice.paid');
select throws_ok($$ insert into billing.webhook_events (stripe_event_id, type) values ('evt_test_1', 'invoice.paid') $$,
  '23505', null, 'a Stripe event id can only be recorded once');

select private.audit('test', 'test.action', 'thing', '1', '{}');
select throws_ok($$ update private.audit_logs set action = 'tampered' $$, 'P0001', 'audit_logs is append-only',
  'audit log rows cannot be changed');
select throws_ok($$ delete from private.audit_logs $$, 'P0001', 'audit_logs is append-only',
  'audit log rows cannot be deleted');

select is(private.rate_limit_hit('test-bucket', 2, 60), true, 'first hit allowed');
select is(private.rate_limit_hit('test-bucket', 2, 60), true, 'second hit allowed');
select is(private.rate_limit_hit('test-bucket', 2, 60), false, 'third hit in the window is refused');

-- Offer price changes are recorded automatically.
insert into public.categories (id, name, slug) values ('c1000000-0000-4000-8000-000000000001', 'Price test', 'price-test');
insert into public.products (id, category_id, name, slug, canonical_key) values
  ('c2000000-0000-4000-8000-000000000001', 'c1000000-0000-4000-8000-000000000001', 'Priced', 'price-test-product', 'price test product');
insert into public.merchants (id, name, slug) values ('c3000000-0000-4000-8000-000000000001', 'M', 'price-test-merchant');
insert into public.product_offers (id, product_id, merchant_id, url, price) values
  ('c4000000-0000-4000-8000-000000000001', 'c2000000-0000-4000-8000-000000000001',
   'c3000000-0000-4000-8000-000000000001', 'https://shop.example.com/p', 10.00);
update public.product_offers set price = 12.50 where id = 'c4000000-0000-4000-8000-000000000001';
select is((select count(*)::int from public.price_history where offer_id = 'c4000000-0000-4000-8000-000000000001'), 2,
  'price history records the initial price and the change');

select * from finish();
rollback;
