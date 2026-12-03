-- Prima nota: schema minimo per provare la migrazione su un PostgreSQL vuoto, con soli dati sintetici.
-- Solo le colonne lette da public.optyker_prima_nota; optyker_private.invoice_num è la stessa funzione del database.
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin; end if;
end $$;

create schema if not exists optyker_private;

create or replace function optyker_private.invoice_num(v jsonb)
returns numeric language plpgsql immutable as $$
declare s text;
begin
  if v is null or jsonb_typeof(v) not in ('number','string') then return 0; end if;
  if jsonb_typeof(v) = 'number' then return (v #>> '{}')::numeric; end if;
  s := regexp_replace(v #>> '{}', '[^0-9,.\-]', '', 'g');
  if s ~ ',' then s := replace(replace(s, '.', ''), ',', '.'); end if;
  if s = '' then return 0; end if;
  return s::numeric;
exception when others then return 0;
end $$;

create table public.optyker_pos_payments (
  id uuid primary key default gen_random_uuid(), sale_id uuid, client_id uuid, operator_username text,
  payment_stage text, payment_method text, amount numeric(12,2) not null default 0, currency text default 'EUR',
  invoice_requested boolean default false, billing_invoice_id uuid, note text, data jsonb default '{}'::jsonb,
  created_at timestamptz not null default now());
create table public.optyker_focus_movements (
  id uuid primary key default gen_random_uuid(), movement_type text, movement_at timestamptz, total_amount numeric);
create table public.optyker_cash_closures (
  id uuid primary key default gen_random_uuid(), register_code text default 'main', business_date date, operator_username text,
  opening_cash numeric, cash_expected numeric, cash_counted numeric, cash_difference numeric,
  safe_deposit_cash numeric default 0, bank_deposit_cash numeric default 0, next_opening_cash numeric);
create table public.optyker_cash_openings (
  id uuid primary key default gen_random_uuid(), register_code text default 'main', business_date date,
  operator_username text, opening_cash numeric);
create table public.optyker_clients (id uuid primary key, name text, surname text);
create table public.optyker_fiscal_jobs (
  id uuid primary key default gen_random_uuid(), payment_id uuid, operation text, state text, document_number text,
  updated_at timestamptz default now());
create table public.optyker_billing_invoices (id uuid primary key, invoice_number text);
create table public.optyker_pos_sales (id uuid primary key, data jsonb);
