-- Audit immutability, rate limits, offer price history and tracked offer links.
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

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

-- Saving an offer creates its tracked /go/ link, and the link follows the offer.
select is((select slug from public.affiliate_links where offer_id = 'c4000000-0000-4000-8000-000000000001'),
  'price-test-product-price-test-merchant', 'an https offer gets a tracked link named after product and retailer');
select is((select status from public.affiliate_links where offer_id = 'c4000000-0000-4000-8000-000000000001'),
  'active', 'the new link is active');
update public.product_offers set url = 'https://shop.example.com/new' where id = 'c4000000-0000-4000-8000-000000000001';
select is((select destination_url from public.affiliate_links where offer_id = 'c4000000-0000-4000-8000-000000000001'),
  'https://shop.example.com/new', 'changing the offer link updates the tracked link');
update public.product_offers set status = 'inactive' where id = 'c4000000-0000-4000-8000-000000000001';
select is((select status from public.affiliate_links where offer_id = 'c4000000-0000-4000-8000-000000000001'),
  'disabled', 'a hidden offer disables its link');
update public.product_offers set status = 'active' where id = 'c4000000-0000-4000-8000-000000000001';
select is((select status from public.affiliate_links where offer_id = 'c4000000-0000-4000-8000-000000000001'),
  'active', 'showing the offer again re-enables its link');
select is((select count(*)::int from public.affiliate_links where offer_id = 'c4000000-0000-4000-8000-000000000001'),
  1, 'an offer keeps a single link');

insert into public.merchants (id, name, slug) values ('c3000000-0000-4000-8000-000000000002', 'Plain', 'plain-shop');
insert into public.product_offers (id, product_id, merchant_id, url) values
  ('c4000000-0000-4000-8000-000000000002', 'c2000000-0000-4000-8000-000000000001',
   'c3000000-0000-4000-8000-000000000002', 'http://plain.example.com/p');
select is((select count(*)::int from public.affiliate_links where offer_id = 'c4000000-0000-4000-8000-000000000002'),
  0, 'http offers get no tracked link');

select * from finish();
rollback;
