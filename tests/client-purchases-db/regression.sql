-- Dopo tests/client-images-db/schema.sql. Dati sintetici.
\set ON_ERROR_STOP 1
create table public.optyker_pos_sales (id uuid primary key default gen_random_uuid(), client_id uuid, operator_username text, payment_method text,
  status text, total numeric, discount_total numeric, paid_amount numeric, due_amount numeric, shopify_order_name text, data jsonb default '{}', created_at timestamptz, delivered_at timestamptz);
create table public.optyker_pos_sale_items (id uuid primary key default gen_random_uuid(), sale_id uuid, shopify_variant_id text, title text, variant_title text, quantity int, unit_price numeric, total numeric, created_at timestamptz default now());
create table public.optyker_pos_payments (sale_id uuid, payment_stage text, payment_method text, amount numeric, created_at timestamptz default now());
create table public.optyker_fiscal_jobs (sale_id uuid, operation text, state text, document_number text, created_at timestamptz default now());
create table public.optyker_client_carts (client_id uuid primary key, items jsonb);
create table public.optyker_pos_history_visibility (sale_id uuid primary key, hidden_at timestamptz);
\ir ../../supabase/migrations/20261229090000_client_purchases.sql
\ir ../../supabase/migrations/20261229090000_client_purchases.sql
insert into optyker_pos_sales (id, client_id, status, total, paid_amount, due_amount, data, created_at) values
 ('a0000000-0000-4000-8000-000000000001','11111111-1111-4111-8111-111111111111','completed',100,100,0,'{}','2026-12-01'),
 ('a0000000-0000-4000-8000-000000000002','11111111-1111-4111-8111-111111111111','open_balance',300,100,200,'{}','2026-12-05'),
 ('a0000000-0000-4000-8000-000000000003','11111111-1111-4111-8111-111111111111','cancelled',900,0,900,'{}','2026-12-06'),
 ('a0000000-0000-4000-8000-000000000004','11111111-1111-4111-8111-111111111111','merged',50,0,0,'{}','2026-12-07'),
 ('a0000000-0000-4000-8000-000000000005','11111111-1111-4111-8111-111111111111','completed',70,70,0,'{}','2026-12-08'),
 ('a0000000-0000-4000-8000-000000000006','11111111-1111-4111-8111-111111111111','completed',15,15,0,'{"source":"focus_bludata","description":"Articoli vari"}','2024-01-01'),
 ('a0000000-0000-4000-8000-000000000007','22222222-2222-4222-8222-222222222222','completed',999,999,0,'{}','2026-12-01');
insert into optyker_pos_history_visibility values ('a0000000-0000-4000-8000-000000000005', now());
insert into optyker_pos_sale_items (sale_id, shopify_variant_id, title, quantity, unit_price, total) values
 ('a0000000-0000-4000-8000-000000000001','v1','Gocce',2,50,100), ('a0000000-0000-4000-8000-000000000002','client_cart:x','Occhiale',1,300,300);
insert into optyker_pos_payments values ('a0000000-0000-4000-8000-000000000002','deposit','cash',100);
insert into optyker_fiscal_jobs values ('a0000000-0000-4000-8000-000000000001','sale','completed','1-0001');
insert into optyker_client_carts values ('11111111-1111-4111-8111-111111111111','[{"variant_id":"client_cart:x","title":"Occhiale","price":300,"quantity":1},{"variant_id":"v9","title":"Nuovo","price":10,"unit_price_override":8,"quantity":3}]');
create temp table r as select optyker_client_purchases_api('Test Operatore','password-di-prova','11111111-1111-4111-8111-111111111111') j;
do $$ declare j jsonb := (select r.j from r); d jsonb := j->'data'; begin
  assert (j->>'ok')::boolean, 'accesso';
  assert jsonb_array_length(d->'sales') = 4, 'unite, nascoste e di altri clienti escluse';
  assert d->'sales'->0->>'voided' = 'true' and (d->'totals'->>'total')::numeric = 415 and (d->'totals'->>'due')::numeric = 200 and (d->'totals'->>'count')::int = 3, 'annullate fuori dai totali';
  assert d->'sales'->2->'receipts'->>0 = '1-0001' and (d->'sales'->2->'items'->0->>'quantity')::int = 2, 'righe e scontrino';
  assert d->'sales'->1->'payments'->0->>'method' = 'cash', 'pagamenti';
  assert d->'sales'->3->'items'->0->>'title' = 'Articoli vari' and (d->'sales'->3->>'legacy')::boolean, 'vecchio gestionale';
  assert d->'cart'->0->>'state' = 'deposit' and d->'cart'->1->>'state' is null and (d->'cart'->1->>'unit_price')::numeric = 8, 'carrello';
  j := optyker_client_purchases_api('Test Operatore','sbagliata','11111111-1111-4111-8111-111111111111');
  assert j->>'auth' = 'false' and not j ? 'data', 'password errata';
  j := optyker_client_purchases_api('Test Operatore','password-di-prova',gen_random_uuid());
  assert j->>'ok' = 'false' and not j ? 'data', 'cliente inesistente';
  j := optyker_client_purchases_api('Test Operatore','password-di-prova','33333333-3333-4333-8333-333333333333');
  assert j->'data'->'sales' = '[]' and j->'data'->'cart' = '[]' and (j->'data'->'totals'->>'count')::int = 0, 'cliente senza acquisti';
end $$;
select 'storico acquisti: ok';
