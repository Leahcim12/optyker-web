-- Riparazioni e consegna senza scontrino: schema minimo per provare la migrazione su un PostgreSQL vuoto.
-- Tabelle ridotte alle colonne usate; funzioni e trigger già presenti nel database copiati così come sono
-- (stato prima della migrazione 20261204084729). Solo dati sintetici.
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin; end if;
end $$;

create schema if not exists extensions;
create extension if not exists pgcrypto schema extensions;
create schema if not exists optyker_private;

create table public.optyker_operator_profiles (
  username text primary key, password_hash text, locked_until timestamptz);
create table public.optyker_clients (
  id uuid primary key, name text, surname text, email text, phone text, pec text, fiscal text, vat text, street text,
  street_number text, postal_code text, city text, province text, shopify_customer_id text, reference_no text,
  reference_code text);
create table public.optyker_sheets (
  id uuid primary key default gen_random_uuid(),
  client_id uuid references public.optyker_clients(id) on delete cascade,
  sheet_type text, title text default '', operator text default '', data jsonb default '{}'::jsonb,
  created_at timestamptz default now(), updated_at timestamptz default now(),
  reference_code text, reference_no text, document_type text, archived_at timestamptz);
create table public.optyker_work_orders (
  id uuid primary key default gen_random_uuid(), reference_code text unique,
  client_id uuid references public.optyker_clients(id) on delete cascade,
  source_sheet_id uuid unique references public.optyker_sheets(id) on delete set null,
  order_type text default 'lac_busta', status text default 'da_fare'
    check (status = any (array['da_fare','in_preparazione','costruzione','in_spedizione','pronto_consegna','completato','annullato'])),
  status_since timestamptz default now(), payload jsonb default '{}'::jsonb, created_by text default '',
  created_at timestamptz default now(), updated_at timestamptz default now(), auto_work_at timestamptz,
  auto_ready_at timestamptz, manual_status boolean default false, manual_status_by text default '',
  manual_status_at timestamptz);
create table public.optyker_client_carts (
  client_id uuid primary key references public.optyker_clients(id) on delete cascade,
  items jsonb default '[]'::jsonb check (jsonb_typeof(items) = 'array'),
  updated_by text default '', updated_at timestamptz default now());
create table public.optyker_pos_sales (
  id uuid primary key default gen_random_uuid(), client_id uuid references public.optyker_clients(id) on delete set null,
  operator_username text default '', payment_method text default 'card', payment_status text default 'paid',
  status text default 'pending', subtotal numeric default 0, discount_total numeric default 0, total numeric default 0,
  currency text default 'EUR', shopify_draft_order_id text, shopify_order_id text, shopify_order_name text,
  note text default '', error_message text, data jsonb default '{}'::jsonb, created_at timestamptz default now(),
  completed_at timestamptz, updated_at timestamptz default now(),
  payment_stage text default 'balance' check (payment_stage = any (array['deposit','balance','delivery_balance'])),
  paid_amount numeric default 0, due_amount numeric default 0, invoice_requested boolean default false,
  billing_invoice_id uuid, delivered_at timestamptz);
create table public.optyker_pos_sale_items (
  id uuid primary key default gen_random_uuid(), sale_id uuid, shopify_product_id text, shopify_variant_id text,
  title text default '', variant_title text default '', sku text default '', barcode text default '',
  quantity integer default 1, unit_price numeric default 0, total numeric default 0, data jsonb default '{}'::jsonb,
  created_at timestamptz default now());
create table public.optyker_pos_payments (
  id uuid primary key default gen_random_uuid(), sale_id uuid references public.optyker_pos_sales(id) on delete cascade,
  client_id uuid, amount numeric default 0, payment_method text, data jsonb default '{}'::jsonb,
  created_at timestamptz default now());
create table public.optyker_reference_counters (
  prefix text check (prefix = any (array['C','B','P'])), ref_year integer, last_number bigint, updated_at timestamptz,
  primary key (prefix, ref_year));
create table public.optyker_wa_automations (kind text, enabled boolean);
create table public.optyker_wa_ready_requests (
  id uuid primary key default gen_random_uuid(),
  work_order_id uuid not null references public.optyker_work_orders(id) on delete cascade,
  requested_at timestamptz not null default now(), requested_by text not null default '', cancelled_at timestamptz,
  job_key text generated always as ('ready:' || work_order_id::text || ':conf:' || id::text) stored);
create table public.optyker_wa_automation_log (
  job_key text, kind text, status text, sent_at timestamptz, created_at timestamptz default now(), error text, wamid text);
create table public.optyker_whatsapp_messages (wamid text, status text, error_text text);

-- ---- Funzioni esistenti (copie dal database) ----
create or replace function public.optyker_staff_allowed(p_username text, p_password text default ''::text)
returns boolean language plpgsql security definer set search_path to 'public', 'extensions', 'pg_temp' as $function$
declare
  v_user text := upper(regexp_replace(trim(coalesce(p_username,'')), '\\s+', ' ', 'g'));
  v_hash text;
  v_locked timestamptz;
begin
  select password_hash,locked_until into v_hash,v_locked
  from public.optyker_operator_profiles
  where upper(username)=v_user
  limit 1;

  if not found or coalesce(v_hash,'')='' then return false; end if;
  if v_locked is not null and v_locked>now() then return false; end if;
  return extensions.crypt(coalesce(p_password,''),v_hash)=v_hash;
end;
$function$;

create or replace function optyker_private.money_from_text(p_value text)
returns numeric language plpgsql immutable set search_path to 'pg_catalog' as $function$
declare s text;
begin
  s:=replace(coalesce(p_value,''),chr(160),'');
  s:=regexp_replace(s,'[^0-9,\.\-]','','g');
  if position(',' in s)>0 then
    s:=replace(s,'.','');
    s:=replace(s,',','.');
  end if;
  if s='' or s='-' or s='.' then return 0; end if;
  begin return round(s::numeric,2); exception when others then return 0; end;
end;
$function$;

create or replace function public.optyker_next_reference(p_prefix text, p_when timestamp with time zone default now())
returns text language plpgsql security definer set search_path to 'public', 'pg_temp' as $function$
declare
  v_prefix text := upper(trim(coalesce(p_prefix,'')));
  v_year integer;
  v_counter_year integer;
  v_num bigint;
begin
  if v_prefix not in ('C','B','P') then
    raise exception 'Prefisso riferimento non valido';
  end if;
  v_year := extract(year from (coalesce(p_when,now()) at time zone 'Europe/Rome'))::integer;
  v_counter_year := case when v_prefix='C' then 0 else v_year end;
  insert into public.optyker_reference_counters(prefix,ref_year,last_number,updated_at)
  values(v_prefix,v_counter_year,1,now())
  on conflict(prefix,ref_year) do update
    set last_number=public.optyker_reference_counters.last_number+1,
        updated_at=now()
  returning last_number into v_num;
  if v_prefix='C' then
    return v_num::text||'C';
  end if;
  return v_num::text||v_prefix||lpad((v_year % 100)::text,2,'0');
end;
$function$;

create or replace function public.optyker_assign_sheet_reference()
returns trigger language plpgsql security definer set search_path to 'public', 'pg_temp' as $function$
declare
  v_doc text;
  v_prefix text;
begin
  v_doc := lower(trim(coalesce(new.data->'lacState'->>'document',new.data->>'document','')));
  if v_doc='preventivo' then v_prefix:='P';
  elsif v_doc='busta' then v_prefix:='B';
  else return new;
  end if;
  if nullif(trim(coalesce(new.reference_code,'')),'') is null then
    new.reference_code := public.optyker_next_reference(v_prefix,coalesce(new.created_at,now()));
  end if;
  new.data := jsonb_set(
    coalesce(new.data,'{}'::jsonb),
    '{elements}',
    coalesce(new.data->'elements','{}'::jsonb) ||
      jsonb_build_object('lacReference',jsonb_build_object('kind','value','value',new.reference_code)),
    true
  );
  new.data := jsonb_set(new.data,'{referenceCode}',to_jsonb(new.reference_code),true);
  return new;
end;
$function$;
create trigger trg_optyker_assign_sheet_reference before insert or update of data, reference_code on public.optyker_sheets
  for each row execute function public.optyker_assign_sheet_reference();

create or replace function optyker_private.cancelled_sheet_guard()
returns trigger language plpgsql set search_path to 'pg_catalog', 'public' as $function$
begin
 if tg_table_name='optyker_sheets' and old.archived_at is not null then raise exception 'Scheda annullata: lo storico non può essere modificato';end if;
 return new;
end;$function$;
create trigger optyker_cancelled_sheet_guard before update on public.optyker_sheets
  for each row execute function optyker_private.cancelled_sheet_guard();

create or replace function optyker_private.cancelled_order_guard()
returns trigger language plpgsql set search_path to 'pg_catalog', 'public' as $function$
begin
 if old.payload ? 'sheet_cancelled_at' and (new.status<>'annullato' or new.payload->'sheet_cancelled_at' is distinct from old.payload->'sheet_cancelled_at' or new.source_sheet_id is distinct from old.source_sheet_id) then raise exception 'Ordine annullato con la scheda: crea un nuovo documento';end if;
 return new;
end;$function$;
create trigger optyker_cancelled_order_guard before update on public.optyker_work_orders
  for each row execute function optyker_private.cancelled_order_guard();

create or replace function optyker_private.work_order_insert_defaults()
returns trigger language plpgsql set search_path to 'public', 'pg_temp' as $function$
begin
  new.auto_work_at:=coalesce(new.auto_work_at,coalesce(new.created_at,now())+interval '48 hours');
  new.auto_ready_at:=coalesce(new.auto_ready_at,coalesce(new.created_at,now())+interval '10 days');
  new.manual_status:=coalesce(new.manual_status,false);
  return new;
end;
$function$;
create trigger optyker_work_orders_insert_defaults before insert on public.optyker_work_orders
  for each row execute function optyker_private.work_order_insert_defaults();

-- Versione precedente del carrello (busta occhiali e, per tutto il resto, LAC): la migrazione la sostituisce.
create or replace function optyker_private.client_cart_add_work_order(p_order_id uuid, p_operator text default ''::text)
returns void language plpgsql set search_path to 'public', 'optyker_private', 'pg_temp' as $function$
declare
  w public.optyker_work_orders%rowtype;
  s public.optyker_sheets%rowtype;
  v_amount numeric:=0;
  v_title text;
  v_item jsonb;
  v_manual text;
  v_existing jsonb;
begin
  select * into w from public.optyker_work_orders where id=p_order_id;
  if not found or w.status='annullato' or w.source_sheet_id is null then return; end if;
  select * into s from public.optyker_sheets where id=w.source_sheet_id;
  if not found or s.archived_at is not null then return; end if;
  select x into v_existing
  from public.optyker_client_carts c
  cross join lateral jsonb_array_elements(coalesce(c.items,'[]'::jsonb)) x
  where c.client_id=w.client_id
    and x->>'variant_id'='client_cart:'||w.id::text
  limit 1;
  if v_existing is null and coalesce(current_setting('optyker.cart_refresh_only',true),'')='on' then
    return;
  end if;
  if w.order_type='eyewear_busta' then
    v_manual:=nullif(trim(coalesce(s.data#>>'{pricing,manual_final_price}','')),'');
    if v_manual is not null then
      v_amount:=optyker_private.money_from_text(v_manual);
    else
      v_amount:=coalesce(optyker_private.money_from_text(s.data#>>'{pricing,total}'),0);
    end if;
    v_title:='Occhiale · '||coalesce(nullif(w.reference_code,''),'Busta');
  else
    v_manual:=nullif(trim(coalesce(s.data#>>'{lacState,manualFinalPrice}','')),'');
    if v_manual is null then v_manual:=nullif(trim(coalesce(s.data#>>'{lacState,manual_final_price}','')),''); end if;
    if v_manual is null then v_manual:=nullif(trim(coalesce(s.data#>>'{lacState,finalPrice}','')),''); end if;
    if v_manual is not null then
      v_amount:=optyker_private.money_from_text(v_manual);
    else
      v_amount:=coalesce(optyker_private.money_from_text(s.data#>>'{lacState,odCost}'),0)
              +coalesce(optyker_private.money_from_text(s.data#>>'{lacState,osCost}'),0);
    end if;
    v_title:='Lenti a contatto · '||coalesce(nullif(w.reference_code,''),'Busta');
  end if;
  v_item:=jsonb_build_object(
    'variant_id','client_cart:'||w.id::text,'title',v_title,'variant_title',coalesce(w.reference_code,''),
    'sku',coalesce(w.reference_code,''),'price',round(v_amount,2),'list_price',round(v_amount,2),
    'fiscal_vat_code','','fiscal_item_type','goods','quantity',1,
    'department',case when v_existing is not null then v_existing->'department' else 'null'::jsonb end,
    'selected',case when v_existing is not null and v_existing ? 'selected' then v_existing->'selected' else 'true'::jsonb end,
    'unit_price_override',case when v_existing is not null and v_existing ? 'unit_price_override' then v_existing->'unit_price_override' else 'null'::jsonb end,
    'source_work_order_id',w.id,'source_sheet_id',w.source_sheet_id,'source_type',w.order_type,'locked_price',true,
    'created_at',w.created_at);
  insert into public.optyker_client_carts(client_id,items,updated_by,updated_at)
  values(w.client_id,jsonb_build_array(v_item),coalesce(nullif(p_operator,''),w.created_by,''),now())
  on conflict(client_id) do update
  set items=(select coalesce(jsonb_agg(x),'[]'::jsonb)
             from jsonb_array_elements(public.optyker_client_carts.items) x
             where x->>'variant_id'<>('client_cart:'||w.id::text)) || jsonb_build_array(v_item),
      updated_by=coalesce(nullif(p_operator,''),w.created_by,''),
      updated_at=now();
end;
$function$;

create or replace function optyker_private.work_order_add_cart_after_insert()
returns trigger language plpgsql set search_path to 'public', 'optyker_private', 'pg_temp' as $function$
begin
  perform optyker_private.client_cart_add_work_order(new.id,new.created_by);
  return new;
end;
$function$;
create trigger optyker_work_orders_add_cart after insert or update of payload, client_id, source_sheet_id on public.optyker_work_orders
  for each row execute function optyker_private.work_order_add_cart_after_insert();

create or replace function optyker_private.sheet_refresh_work_order_cart_after_update()
returns trigger language plpgsql security definer set search_path to 'public', 'optyker_private', 'pg_temp' as $function$
declare
  w record;
begin
  if new.data is distinct from old.data then
    for w in
      select id, created_by
      from public.optyker_work_orders
      where source_sheet_id = new.id
        and status <> 'annullato'
    loop
      perform optyker_private.client_cart_add_work_order(w.id, w.created_by);
    end loop;
  end if;
  return new;
end;
$function$;
create trigger optyker_sheets_refresh_work_order_cart after update of data on public.optyker_sheets
  for each row execute function optyker_private.sheet_refresh_work_order_cart_after_update();

create or replace function public.optyker_complete_client_cart_sale(p_sale_id uuid, p_operator text)
returns jsonb language plpgsql set search_path to 'pg_catalog', 'public' as $function$
declare
  s public.optyker_pos_sales%rowtype;
  c public.optyker_client_carts%rowtype;
  item jsonb;
  kept jsonb := '[]'::jsonb;
  bought numeric;
  remaining numeric;
begin
  select * into s from public.optyker_pos_sales where id=p_sale_id for update;
  if not found then raise exception 'Vendita non trovata'; end if;
  if s.client_id is null then return null; end if;
  select * into c from public.optyker_client_carts where client_id=s.client_id for update;
  if not found then c.client_id:=s.client_id;c.items:='[]'::jsonb; end if;
  if s.delivered_at is null then
    return jsonb_build_object('client_id',c.client_id,'items',c.items,'updated_at',c.updated_at);
  end if;
  if coalesce(s.data->>'client_cart_selection','false') <> 'true'
    or coalesce(s.data->>'client_cart_consumed','false') = 'true' then
    return jsonb_build_object('client_id',c.client_id,'items',c.items,'updated_at',c.updated_at);
  end if;
  if s.status not in ('completed','open_balance') then raise exception 'Incasso da riconciliare'; end if;
  if s.paid_amount>0 and not exists(select 1 from public.optyker_pos_payments p where p.sale_id=s.id) then
    raise exception 'Pagamento da riconciliare';
  end if;
  for item in select value from jsonb_array_elements(c.items) loop
    select coalesce(sum((l->>'quantity')::numeric),0) into bought
      from jsonb_array_elements(coalesce(s.data->'lines','[]'::jsonb)) l
      where coalesce(nullif(l->>'variant_id',''),l->>'catalog_id')=item->>'variant_id';
    remaining:=coalesce((item->>'quantity')::numeric,1)-bought;
    if remaining>0 then
      kept:=kept||jsonb_build_array(case when bought>0 then jsonb_set(item,'{quantity}',to_jsonb(remaining)) else item end);
    end if;
  end loop;
  update public.optyker_client_carts set items=kept,updated_by=p_operator,updated_at=clock_timestamp()
    where client_id=s.client_id returning * into c;
  update public.optyker_pos_sales set data=coalesce(data,'{}'::jsonb)||jsonb_build_object('client_cart_consumed',true,'client_cart_consumed_at',clock_timestamp())
    where id=s.id;
  return jsonb_build_object('client_id',s.client_id,'items',kept,'updated_at',c.updated_at);
end;
$function$;

create or replace function public.optyker_receipt_reissue_guard()
returns trigger language plpgsql set search_path to 'pg_catalog', 'public' as $function$
begin
 if tg_table_name='optyker_pos_sales' then
  if new.client_id is not null and exists(select 1 from public.optyker_pos_sales s where s.client_id=new.client_id and s.data->>'fiscal_reissue_pending'='true') then
   raise exception 'Scontrino annullato da riemettere: apri la voce in Cassa. Non registrare un nuovo incasso.';
  end if;
 end if;
 return new;
end;$function$;
create trigger optyker_receipt_reissue_sale_guard before insert on public.optyker_pos_sales
  for each row execute function public.optyker_receipt_reissue_guard();

create or replace function optyker_private.lab_ready_text(p_order_type text)
returns text language sql immutable set search_path = pg_catalog as $$
  select case when p_order_type = 'lac_busta' then 'le tue lenti a contatto sono pronte' else 'il tuo occhiale è pronto' end
$$;
create or replace function optyker_private.lab_ready_preview(p_order_type text)
returns text language sql immutable set search_path = pg_catalog, optyker_private as $$
  select E'Buongiorno, siamo l''ottica di Lallio.\n*Ottica Visual Care*\n📍 Via Primo Maggio 4, 24040 Lallio (BG)\n\nCome stai? Volevamo avvisarti che '
    || optyker_private.lab_ready_text(p_order_type) || E'.\nPrenota tramite il link:\nhttps://optyker.it/booking/'
$$;
create or replace function optyker_private.lab_ready_phone(p_phone text)
returns text language sql immutable set search_path = pg_catalog as $$
  select case when d = '' then '' when length(d) >= 11 then d else '39' || d end
  from (select case when left(x, 2) = '00' then substr(x, 3) else x end as d
        from (select regexp_replace(coalesce(p_phone, ''), '\D', '', 'g') as x) a) b
$$;
