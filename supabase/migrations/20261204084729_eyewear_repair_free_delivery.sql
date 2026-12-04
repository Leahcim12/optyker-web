-- Occhiali 20261203: scheda «Riparazione occhiale» e consegna senza scontrino a € 0,00.
--
-- 1. Riparazione: lavori scritti a mano, ognuno con il suo prezzo (anche 0). Al salvataggio nascono, insieme,
--    la scheda del cliente (sheet_type eyewear_repair, riferimento RIP-1/26, RIP-2/26… che riparte da 1 ogni
--    anno), la busta in Laboratorio (order_type eyewear_repair) e la voce nel carrello del cliente con il totale.
--    Una riparazione si può correggere finché è nel carrello e non è passata in cassa.
-- 2. Cassa: con le sole voci di buste/LAC/riparazioni a € 0,00 (optyker_cash_free_delivery_api) si registra
--    solo la consegna: vendita a zero già consegnata, nessun pagamento, nessuno scontrino e nessun ordine
--    Shopify; le voci escono dal carrello e le buste passano a «Consegnato».
-- 3. Laboratorio: l'avviso WhatsApp «pronto» vale anche per le riparazioni («il tuo occhiale è pronto»).
-- Il costo 0 nella scheda LAC è un controllo della pagina (scripts/apply_eyewear_repair_20261203.py): il
-- carrello calcolava già 0 per una busta LAC a costo zero.

-- ---------------------------------------------------------------------------------------------------------
-- Riferimenti RIP-n/aa: un contatore per anno (anno di Roma).
create table if not exists public.optyker_repair_counters (
  ref_year integer primary key check (ref_year between 2000 and 2999),
  last_number integer not null default 0 check (last_number >= 0),
  updated_at timestamptz not null default now()
);
alter table public.optyker_repair_counters enable row level security;
revoke all on table public.optyker_repair_counters from public, anon, authenticated;
grant all on table public.optyker_repair_counters to service_role;

create or replace function optyker_private.next_repair_reference(p_when timestamptz default now())
returns text language plpgsql set search_path = public, pg_temp as $$
declare
  v_year integer := extract(year from (coalesce(p_when, now()) at time zone 'Europe/Rome'))::integer;
  v_num integer;
begin
  insert into public.optyker_repair_counters (ref_year, last_number, updated_at) values (v_year, 1, now())
  on conflict (ref_year) do update
    set last_number = public.optyker_repair_counters.last_number + 1, updated_at = now()
  returning last_number into v_num;
  return 'RIP-' || v_num || '/' || lpad((v_year % 100)::text, 2, '0');
end $$;

-- Importo in formato italiano: 1.234,50 (separatori fissi di to_char, indipendenti dalla lingua del server).
create or replace function optyker_private.repair_euro(p numeric)
returns text language sql immutable set search_path = pg_catalog as $$
  select replace(replace(replace(to_char(round(coalesce(p, 0), 2), 'FM999,999,990.00'), ',', '#'), '.', ','), '#', '.')
$$;

-- Dati della riparazione dalla richiesta della pagina. Ogni errore è un messaggio per l'operatore.
create or replace function optyker_private.repair_clean(p jsonb)
returns jsonb language plpgsql immutable set search_path = pg_catalog, optyker_private as $$
declare
  v_in jsonb := case when jsonb_typeof(p -> 'lavori') = 'array' then p -> 'lavori' else '[]'::jsonb end;
  v_frame jsonb := case when jsonb_typeof(p -> 'frame') = 'object' then p -> 'frame' else '{}'::jsonb end;
  v_item jsonb;
  v_lines jsonb := '[]'::jsonb;
  v_desc text;
  v_raw text;
  v_price numeric;
  v_total numeric := 0;
  n integer := 0;
begin
  if jsonb_array_length(v_in) = 0 then
    raise exception 'Aggiungi almeno un lavoro con il suo prezzo (anche 0).';
  end if;
  if jsonb_array_length(v_in) > 30 then
    raise exception 'Una riparazione può avere al massimo 30 lavori.';
  end if;
  for v_item in select value from jsonb_array_elements(v_in) loop
    n := n + 1;
    if jsonb_typeof(v_item) <> 'object' then raise exception 'Lavoro %: dati non validi.', n; end if;
    v_desc := btrim(regexp_replace(coalesce(v_item ->> 'description', ''), '\s+', ' ', 'g'));
    if v_desc = '' then raise exception 'Lavoro %: scrivi cosa va fatto.', n; end if;
    if length(v_desc) > 160 then raise exception 'Lavoro %: descrizione troppo lunga (massimo 160 caratteri).', n; end if;
    if jsonb_typeof(v_item -> 'price') not in ('number', 'string') then
      raise exception 'Lavoro % («%»): scrivi il prezzo, anche 0.', n, v_desc;
    end if;
    v_raw := regexp_replace(coalesce(v_item ->> 'price', ''), '[\s€]', '', 'g');
    if v_raw = '' then raise exception 'Lavoro % («%»): scrivi il prezzo, anche 0.', n, v_desc; end if;
    if position(',' in v_raw) > 0 then v_raw := replace(replace(v_raw, '.', ''), ',', '.'); end if;
    if v_raw !~ '^[0-9]{1,6}([.][0-9]{1,2})?$' then
      raise exception 'Lavoro % («%»): prezzo non valido.', n, v_desc;
    end if;
    v_price := round(v_raw::numeric, 2);
    if v_price > 100000 then raise exception 'Lavoro % («%»): prezzo troppo alto.', n, v_desc; end if;
    v_total := v_total + v_price;
    v_lines := v_lines || jsonb_build_array(jsonb_build_object('description', v_desc, 'price', v_price));
  end loop;
  return jsonb_strip_nulls(jsonb_build_object(
    'sheetType', 'eyewear_repair',
    'sheetLabel', 'Riparazione occhiale',
    'document', 'Riparazione',
    'frame', jsonb_build_object(
      'brand', nullif(left(btrim(coalesce(v_frame ->> 'brand', '')), 80), ''),
      'model', nullif(left(btrim(coalesce(v_frame ->> 'model', '')), 80), ''),
      'color', nullif(left(btrim(coalesce(v_frame ->> 'color', '')), 80), ''),
      'description', nullif(left(btrim(coalesce(v_frame ->> 'description', '')), 500), '')),
    'lavori', v_lines,
    'notes', nullif(left(btrim(coalesce(p ->> 'notes', '')), 1000), ''),
    'pricing', jsonb_build_object('total', round(v_total, 2))
  ));
end $$;

-- Riga di riepilogo per il Laboratorio e per gli altri elenchi.
create or replace function optyker_private.repair_summary(p_data jsonb)
returns text language sql immutable set search_path = pg_catalog, optyker_private as $$
  select concat_ws(' · ',
    'Riparazione',
    nullif(concat_ws(' ', p_data #>> '{frame,brand}', p_data #>> '{frame,model}', p_data #>> '{frame,color}'), ''),
    (select string_agg((l ->> 'description') || ' € ' || optyker_private.repair_euro((l ->> 'price')::numeric), ' · ' order by o)
       from jsonb_array_elements(case when jsonb_typeof(p_data -> 'lavori') = 'array' then p_data -> 'lavori' else '[]'::jsonb end)
            with ordinality as x(l, o)),
    'Totale € ' || optyker_private.repair_euro(nullif(p_data #>> '{pricing,total}', '')::numeric))
$$;

-- Si può correggere solo finché la riparazione è nel carrello e non è in una vendita (acconto o pagamento).
create or replace function optyker_private.repair_state(p_sheet uuid)
returns jsonb language plpgsql stable set search_path = public, pg_temp as $$
declare
  s public.optyker_sheets%rowtype;
  w public.optyker_work_orders%rowtype;
  v_in_cart boolean := false;
  v_sold boolean := false;
  v_reason text;
begin
  select * into s from public.optyker_sheets where id = p_sheet;
  if not found then
    return jsonb_build_object('editable', false, 'reason', 'Riparazione non trovata.');
  end if;
  select * into w from public.optyker_work_orders where source_sheet_id = p_sheet;
  if w.id is not null then
    select exists (
      select 1 from public.optyker_client_carts c
      cross join lateral jsonb_array_elements(case when jsonb_typeof(c.items) = 'array' then c.items else '[]'::jsonb end) x
      where c.client_id = w.client_id and x ->> 'variant_id' = 'client_cart:' || w.id::text) into v_in_cart;
    select exists (
      select 1 from public.optyker_pos_sales ps
      cross join lateral jsonb_array_elements(case when jsonb_typeof(ps.data -> 'lines') = 'array' then ps.data -> 'lines' else '[]'::jsonb end) l
      where ps.client_id = w.client_id and coalesce(ps.status, '') not in ('error', 'cancelled')
        and l ->> 'variant_id' = 'client_cart:' || w.id::text) into v_sold;
  end if;
  v_reason := case
    when s.archived_at is not null then 'Riparazione annullata.'
    when w.id is null then 'Busta della riparazione non trovata in Laboratorio.'
    when w.status = 'annullato' then 'Riparazione annullata in Laboratorio.'
    when w.status = 'completato' then 'Riparazione già consegnata.'
    when v_sold then 'Riparazione già passata in cassa: il prezzo non si può più cambiare.'
    when not v_in_cart then 'Riparazione non più nel carrello del cliente: non si può più cambiare.'
  end;
  return jsonb_build_object(
    'editable', v_reason is null,
    'reason', v_reason,
    'order_id', w.id,
    'reference_code', coalesce(w.reference_code, s.reference_code),
    'status', w.status,
    'in_cart', v_in_cart,
    'sold', v_sold);
end $$;

-- ---------------------------------------------------------------------------------------------------------
-- API della scheda riparazione (operatore verificato come nelle altre API della pagina).
--   save {client_id, frame, lavori:[{description, price}], notes, ready_now}            -> nuova riparazione
--   save {client_id, sheet_id, expected_updated_at, frame, lavori, notes}               -> correzione
--   get  {client_id, sheet_id}                                                          -> scheda e stato
create or replace function public.optyker_eyewear_repair_api(p_username text, p_password text, p_action text, p_payload jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = public, optyker_private, pg_temp as $$
declare
  v_payload jsonb := coalesce(p_payload, '{}'::jsonb);
  v_user text := upper(regexp_replace(btrim(coalesce(p_username, '')), '\s+', ' ', 'g'));
  v_client uuid;
  v_sheet uuid;
  v_clean jsonb;
  v_ref text;
  v_ready boolean;
  v_state jsonb;
  v_cart jsonb;
  s public.optyker_sheets%rowtype;
  w public.optyker_work_orders%rowtype;
begin
  if public.optyker_staff_allowed(p_username, p_password) is not true then
    return jsonb_build_object('ok', false, 'error', 'Operatore non autorizzato');
  end if;
  v_client := nullif(btrim(coalesce(v_payload ->> 'client_id', '')), '')::uuid;
  if v_client is null or not exists (select 1 from public.optyker_clients c where c.id = v_client) then
    return jsonb_build_object('ok', false, 'error', 'Apri prima il cliente della riparazione.');
  end if;
  v_sheet := nullif(btrim(coalesce(v_payload ->> 'sheet_id', '')), '')::uuid;

  if p_action = 'get' then
    select * into s from public.optyker_sheets where id = v_sheet and client_id = v_client;
    if not found or s.sheet_type <> 'eyewear_repair' then
      return jsonb_build_object('ok', false, 'error', 'Riparazione non trovata per questo cliente.');
    end if;
    return jsonb_build_object('ok', true, 'data', to_jsonb(s), 'state', optyker_private.repair_state(s.id));
  end if;
  if p_action is distinct from 'save' then
    return jsonb_build_object('ok', false, 'error', 'Azione non valida');
  end if;

  v_clean := optyker_private.repair_clean(v_payload);
  -- Stesso lucchetto per cliente di annullamento schede e consegne: niente carrello a metà.
  perform pg_advisory_xact_lock(hashtextextended(v_client::text, 7915));

  if v_sheet is null then
    v_ref := optyker_private.next_repair_reference(now());
    v_ready := lower(coalesce(v_payload ->> 'ready_now', 'false')) in ('true', '1');
    insert into public.optyker_sheets (client_id, sheet_type, title, operator, data, reference_code, reference_no, document_type)
    values (v_client, 'eyewear_repair', 'Riparazione occhiale · ' || v_ref, v_user, v_clean, v_ref, v_ref, 'Riparazione')
    returning * into s;
    -- La busta in Laboratorio aggiunge da sé la voce al carrello (optyker_work_orders_add_cart).
    insert into public.optyker_work_orders (reference_code, client_id, source_sheet_id, order_type, status, status_since, payload,
                                            created_by, manual_status, manual_status_by, manual_status_at)
    values (v_ref, v_client, s.id, 'eyewear_repair', case when v_ready then 'pronto_consegna' else 'da_fare' end, now(),
            jsonb_build_object('snapshot', s.data, 'summary_text', optyker_private.repair_summary(s.data),
                               'document', 'Riparazione occhiale', 'sent_at', now(), 'source_updated_at', s.updated_at),
            v_user, v_ready, case when v_ready then v_user else '' end, case when v_ready then now() end)
    returning * into w;
  else
    select * into s from public.optyker_sheets where id = v_sheet and client_id = v_client for update;
    if not found or s.sheet_type <> 'eyewear_repair' then
      return jsonb_build_object('ok', false, 'error', 'Riparazione non trovata per questo cliente.');
    end if;
    if s.archived_at is not null then
      return jsonb_build_object('ok', false, 'error', 'Riparazione annullata: creane una nuova.');
    end if;
    if nullif(v_payload ->> 'expected_updated_at', '')::timestamptz is distinct from s.updated_at then
      return jsonb_build_object('ok', false, 'error', 'La riparazione è stata modificata nel frattempo: riaprila prima di salvare.');
    end if;
    select * into w from public.optyker_work_orders where source_sheet_id = s.id for update;
    v_state := optyker_private.repair_state(s.id);
    if (v_state ->> 'editable')::boolean is not true then
      return jsonb_build_object('ok', false, 'error', v_state ->> 'reason', 'state', v_state);
    end if;
    -- Una voce già tolta dal carrello non torna dentro per una correzione.
    perform set_config('optyker.cart_refresh_only', 'on', true);
    update public.optyker_sheets set data = v_clean, updated_at = clock_timestamp()
     where id = s.id returning * into s;
    update public.optyker_work_orders
       set payload = coalesce(payload, '{}'::jsonb) || jsonb_build_object(
             'snapshot', s.data, 'summary_text', optyker_private.repair_summary(s.data),
             'source_updated_at', s.updated_at, 'edited_at', now(), 'edited_by', v_user),
           updated_at = now()
     where id = w.id returning * into w;
  end if;

  select jsonb_build_object('client_id', c.client_id, 'items', c.items, 'updated_at', c.updated_at)
    into v_cart from public.optyker_client_carts c where c.client_id = v_client;
  return jsonb_build_object('ok', true, 'data', to_jsonb(s), 'order', to_jsonb(w),
                            'state', optyker_private.repair_state(s.id), 'client_cart', v_cart);
exception
  when invalid_text_representation or invalid_datetime_format then
    return jsonb_build_object('ok', false, 'error', 'Dati della riparazione non validi.');
  when others then
    return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

-- ---------------------------------------------------------------------------------------------------------
-- Carrello del cliente: la riparazione entra con il totale dei lavori (anche 0).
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

  -- Correzione di una scheda già esistente: si aggiorna la riga ancora nel carrello,
  -- ma non si rimette nel carrello un ordine che non c'è più (già incassato e consegnato).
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
  elsif w.order_type='eyewear_repair' then
    v_amount:=coalesce(optyker_private.money_from_text(s.data#>>'{pricing,total}'),0);
    v_title:='Riparazione occhiale · '||coalesce(nullif(w.reference_code,''),'Busta');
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
    'variant_id','client_cart:'||w.id::text,
    'title',v_title,
    'variant_title',coalesce(w.reference_code,''),
    'sku',coalesce(w.reference_code,''),
    'price',round(v_amount,2),
    'list_price',round(v_amount,2),
    'fiscal_vat_code','',
    'fiscal_item_type','goods',
    'quantity',1,
    'department',case when v_existing is not null then v_existing->'department' else 'null'::jsonb end,
    'selected',case when v_existing is not null and v_existing ? 'selected' then v_existing->'selected' else 'true'::jsonb end,
    'unit_price_override',case when v_existing is not null and v_existing ? 'unit_price_override' then v_existing->'unit_price_override' else 'null'::jsonb end,
    'source_work_order_id',w.id,
    'source_sheet_id',w.source_sheet_id,
    'source_type',w.order_type,
    'locked_price',true,
    'created_at',w.created_at
  );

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

-- ---------------------------------------------------------------------------------------------------------
-- Cassa: consegna senza scontrino quando le voci scelte del carrello del cliente valgono € 0,00.
--   deliver {client_id, request_id, lines:[{variant_id, quantity}], expected_cart_updated_at, note}
-- Solo voci di buste/LAC/riparazioni (client_cart:<busta>) a zero (prezzo o prezzo finale scritto in cassa),
-- non già presenti in una vendita. Ripetere la stessa richiesta (request_id) restituisce la stessa consegna.
create or replace function public.optyker_cash_free_delivery_api(p_username text, p_password text, p_action text, p_payload jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = public, optyker_private, pg_temp as $$
declare
  v_payload jsonb := coalesce(p_payload, '{}'::jsonb);
  v_user text := upper(regexp_replace(btrim(coalesce(p_username, '')), '\s+', ' ', 'g'));
  v_client uuid;
  v_request uuid;
  v_now timestamptz := clock_timestamp();
  c public.optyker_client_carts%rowtype;
  v_sale public.optyker_pos_sales%rowtype;
  v_req jsonb;
  v_item jsonb;
  v_key text;
  v_seen text[] := '{}';
  v_qty numeric;
  v_price numeric;
  v_title text;
  v_lines jsonb := '[]'::jsonb;
  v_orders uuid[] := '{}';
  v_snapshot jsonb;
  v_cart jsonb;
  v_done integer := 0;
begin
  if public.optyker_staff_allowed(p_username, p_password) is not true then
    return jsonb_build_object('ok', false, 'error', 'Operatore non autorizzato');
  end if;
  if p_action is distinct from 'deliver' then
    return jsonb_build_object('ok', false, 'error', 'Azione non valida');
  end if;
  v_client := nullif(btrim(coalesce(v_payload ->> 'client_id', '')), '')::uuid;
  if v_client is null or not exists (select 1 from public.optyker_clients x where x.id = v_client) then
    return jsonb_build_object('ok', false, 'error', 'Seleziona il cliente in cassa.');
  end if;
  v_request := nullif(btrim(coalesce(v_payload ->> 'request_id', '')), '')::uuid;
  if v_request is null then
    return jsonb_build_object('ok', false, 'error', 'Riferimento della consegna mancante: riprova.');
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_client::text, 7915));

  -- Stessa richiesta ripetuta (rete lenta, doppio clic): stessa consegna, nessuna seconda vendita.
  select * into v_sale from public.optyker_pos_sales where data ->> 'checkout_request_id' = v_request::text limit 1;
  if found then
    if v_sale.client_id is distinct from v_client or coalesce(v_sale.data ->> 'source', '') <> 'optyker_free_delivery' then
      return jsonb_build_object('ok', false, 'error', 'Riferimento della consegna già usato: ricarica la Cassa.');
    end if;
    select jsonb_build_object('client_id', x.client_id, 'items', x.items, 'updated_at', x.updated_at)
      into v_cart from public.optyker_client_carts x where x.client_id = v_client;
    return jsonb_build_object('ok', true, 'data', jsonb_build_object(
      'sale', jsonb_build_object('id', v_sale.id, 'client_id', v_sale.client_id, 'total', 0, 'due_amount', 0,
                                 'delivered_at', v_sale.delivered_at, 'lines', jsonb_array_length(coalesce(v_sale.data -> 'lines', '[]'::jsonb))),
      'client_cart', v_cart, 'already', true));
  end if;

  if jsonb_typeof(v_payload -> 'lines') is distinct from 'array' or jsonb_array_length(v_payload -> 'lines') = 0 then
    return jsonb_build_object('ok', false, 'error', 'Seleziona le voci da consegnare.');
  end if;
  if jsonb_array_length(v_payload -> 'lines') > 50 then
    return jsonb_build_object('ok', false, 'error', 'Troppe voci in una sola consegna.');
  end if;

  select * into c from public.optyker_client_carts where client_id = v_client for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'Il carrello del cliente è vuoto: ricarica la Cassa.');
  end if;
  if nullif(v_payload ->> 'expected_cart_updated_at', '') is not null
     and (v_payload ->> 'expected_cart_updated_at')::timestamptz is distinct from c.updated_at then
    return jsonb_build_object('ok', false, 'error', 'Il carrello è cambiato: ricarica la Cassa e riprova.');
  end if;

  for v_req in select value from jsonb_array_elements(v_payload -> 'lines') loop
    v_key := btrim(coalesce(v_req ->> 'variant_id', ''));
    if v_key !~ '^client_cart:[0-9a-fA-F-]{36}$' then
      return jsonb_build_object('ok', false, 'error',
        'La consegna senza scontrino vale solo per buste, LAC e riparazioni del carrello del cliente. Togli la spunta agli altri articoli.');
    end if;
    if v_key = any (v_seen) then
      return jsonb_build_object('ok', false, 'error', 'Voce ripetuta nella consegna: ricarica la Cassa.');
    end if;
    v_seen := v_seen || v_key;
    v_item := null;
    select x into v_item from jsonb_array_elements(case when jsonb_typeof(c.items) = 'array' then c.items else '[]'::jsonb end) x
     where x ->> 'variant_id' = v_key limit 1;
    if v_item is null then
      return jsonb_build_object('ok', false, 'error', 'Una voce non è più nel carrello del cliente: ricarica la Cassa.');
    end if;
    v_title := coalesce(nullif(btrim(v_item ->> 'title'), ''), 'Ordine cliente');
    v_qty := case when jsonb_typeof(v_item -> 'quantity') = 'number' then (v_item ->> 'quantity')::numeric else 1 end;
    if jsonb_typeof(v_req -> 'quantity') = 'number' and (v_req ->> 'quantity')::numeric <> v_qty then
      return jsonb_build_object('ok', false, 'error', 'Quantità di «' || v_title || '» diversa dal carrello: ricarica la Cassa.');
    end if;
    -- Il prezzo finale scritto in cassa vale come nella vendita normale; altrimenti il prezzo della scheda.
    v_price := case
      when jsonb_typeof(v_item -> 'unit_price_override') = 'number' then (v_item ->> 'unit_price_override')::numeric
      when jsonb_typeof(v_item -> 'price') = 'number' then (v_item ->> 'price')::numeric
    end;
    if v_price is null then
      return jsonb_build_object('ok', false, 'error', 'Importo di «' || v_title || '» non valido: ricarica la Cassa.');
    end if;
    if round(v_price, 2) <> 0 then
      return jsonb_build_object('ok', false, 'error',
        '«' || v_title || '» costa € ' || optyker_private.repair_euro(v_price) || ': senza scontrino si consegnano solo voci a € 0,00. Usa Incassa.');
    end if;
    if exists (
      select 1 from public.optyker_pos_sales ps
      cross join lateral jsonb_array_elements(case when jsonb_typeof(ps.data -> 'lines') = 'array' then ps.data -> 'lines' else '[]'::jsonb end) l
      where ps.client_id = v_client and coalesce(ps.status, '') not in ('error', 'cancelled') and l ->> 'variant_id' = v_key) then
      return jsonb_build_object('ok', false, 'error',
        '«' || v_title || '» è già in una vendita registrata: consegnala con il pulsante Consegna.');
    end if;
    v_lines := v_lines || jsonb_build_array(jsonb_build_object(
      'product_id', '', 'variant_id', v_key, 'title', v_title, 'variant_title', coalesce(v_item ->> 'variant_title', ''),
      'vendor', 'Ottica Visual Care',
      'product_type', case v_item ->> 'source_type' when 'eyewear_busta' then 'Occhiali su ordinazione'
                                                   when 'eyewear_repair' then 'Riparazione occhiale'
                                                   else 'Lenti a contatto su ordinazione' end,
      'sku', coalesce(nullif(v_item ->> 'sku', ''), v_item ->> 'variant_title', ''), 'barcode', '', 'image', '', 'inventory_item_id', null,
      'price', 0, 'quantity', v_qty, 'total', 0, 'list_price', 0, 'discount_percent', 0, 'discount_amount', 0, 'discount_total', 0,
      'inventory_quantity', null, 'needs_order', false, 'fiscal_vat_code', coalesce(v_item ->> 'fiscal_vat_code', ''),
      'fiscal_item_type', 'goods', 'is_client_cart_order', true,
      'source_work_order_id', v_item -> 'source_work_order_id', 'source_sheet_id', v_item -> 'source_sheet_id',
      'department', v_item -> 'department'));
    if coalesce(v_item ->> 'source_work_order_id', '') ~ '^[0-9a-fA-F-]{36}$' then
      v_orders := v_orders || (v_item ->> 'source_work_order_id')::uuid;
    end if;
  end loop;

  select jsonb_build_object('id', x.id, 'name', x.name, 'surname', x.surname, 'email', x.email, 'phone', x.phone, 'pec', x.pec,
                            'fiscal', x.fiscal, 'vat', x.vat, 'street', x.street, 'street_number', x.street_number,
                            'postal_code', x.postal_code, 'city', x.city, 'province', x.province,
                            'shopify_customer_id', x.shopify_customer_id, 'reference_no', x.reference_no)
    into v_snapshot from public.optyker_clients x where x.id = v_client;

  insert into public.optyker_pos_sales (client_id, operator_username, payment_stage, payment_method, payment_status, status,
                                        subtotal, discount_total, total, paid_amount, due_amount, currency, note, invoice_requested,
                                        completed_at, delivered_at, updated_at, data)
  values (v_client, v_user, 'balance', 'none', 'paid', 'completed', 0, 0, 0, 0, 0, 'EUR',
          left(btrim(coalesce(v_payload ->> 'note', '')), 1000), false, v_now, v_now, v_now,
          jsonb_build_object('source', 'optyker_free_delivery', 'checkout_request_id', v_request::text, 'client_cart_selection', true,
                             'no_receipt', true, 'pricing', jsonb_build_object('list_total', 0, 'discount_total', 0, 'total', 0),
                             'client_snapshot', v_snapshot, 'fiscal_identity', null, 'lottery_code', '', 'lines', v_lines,
                             'missing_items', '[]'::jsonb, 'payment_stage', 'balance', 'paid_now', 0, 'due_amount', 0,
                             'delivery', jsonb_build_object('delivered_at', v_now, 'operator', v_user, 'no_receipt', true)))
  returning * into v_sale;

  insert into public.optyker_pos_sale_items (sale_id, shopify_product_id, shopify_variant_id, title, variant_title, sku, barcode,
                                             quantity, unit_price, total, data)
  select v_sale.id, '', '', l ->> 'title', l ->> 'variant_title', l ->> 'sku', '', round((l ->> 'quantity')::numeric)::integer, 0, 0,
         jsonb_build_object('list_price', 0, 'is_client_cart_order', true, 'source_work_order_id', l -> 'source_work_order_id',
                            'source_sheet_id', l -> 'source_sheet_id', 'no_receipt', true)
    from jsonb_array_elements(v_lines) l;

  -- Le voci consegnate escono dal carrello e non vi rientrano con l'aggiornamento della busta.
  perform set_config('optyker.cart_refresh_only', 'on', true);
  v_cart := public.optyker_complete_client_cart_sale(v_sale.id, v_user);
  update public.optyker_work_orders
     set status = 'completato', status_since = v_now, updated_at = v_now,
         manual_status = true, manual_status_by = v_user, manual_status_at = v_now,
         payload = coalesce(payload, '{}'::jsonb) || jsonb_build_object('delivered_at', v_now, 'delivered_by', v_user,
                                                                        'delivery_sale_id', v_sale.id, 'delivered_without_receipt', true)
   where id = any (v_orders) and client_id = v_client and status <> 'annullato';
  get diagnostics v_done = row_count;

  return jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'sale', jsonb_build_object('id', v_sale.id, 'client_id', v_client, 'total', 0, 'due_amount', 0,
                               'delivered_at', v_sale.delivered_at, 'lines', jsonb_array_length(v_lines)),
    'client_cart', v_cart, 'orders_completed', v_done, 'already', false));
exception
  when invalid_text_representation or invalid_datetime_format then
    return jsonb_build_object('ok', false, 'error', 'Dati della consegna non validi: ricarica la Cassa.');
  when others then
    return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

-- ---------------------------------------------------------------------------------------------------------
-- Laboratorio: avviso WhatsApp «pronto» anche per le riparazioni (testo «il tuo occhiale è pronto»).
create or replace function optyker_private.lab_ready_info(p_id uuid)
returns jsonb language plpgsql stable set search_path to 'public', 'optyker_private', 'pg_temp' as $function$
declare
  w record;
  v_req record;
  v_last record;
  v_enabled boolean;
  v_phone_to text;
  v_hour int;
  v_pending boolean;
  v_block text;
begin
  select o.id, o.reference_code, o.order_type, o.status, o.status_since,
         coalesce(nullif(btrim(concat_ws(' ', c.surname, c.name)), ''), '') as client_name,
         coalesce(btrim(c.phone), '') as phone
    into w
    from public.optyker_work_orders o
    left join public.optyker_clients c on c.id = o.client_id
   where o.id = p_id;
  if not found then
    return null;
  end if;

  select coalesce(bool_or(a.enabled), false) into v_enabled
    from public.optyker_wa_automations a where a.kind = 'pronto';
  v_phone_to := optyker_private.lab_ready_phone(w.phone);
  v_hour := extract(hour from (now() at time zone 'Europe/Rome'))::int;

  select r.id, r.requested_at, r.requested_by, r.job_key into v_req
    from public.optyker_wa_ready_requests r
   where r.work_order_id = p_id and r.cancelled_at is null
   order by r.requested_at desc
   limit 1;
  v_pending := v_req.id is not null
    and w.status = 'pronto_consegna'
    and v_req.requested_at >= w.status_since
    and v_req.requested_at > now() - interval '3 days'
    and not exists (select 1 from public.optyker_wa_automation_log l where l.job_key = v_req.job_key);

  -- Ultimo avviso registrato per la busta, anche quelli partiti con la regola precedente (ready:<id>:<epoch>).
  select l.status, coalesce(l.sent_at, l.created_at) as at, nullif(l.error, '') as error,
         m.status as delivery, nullif(m.error_text, '') as delivery_error
    into v_last
    from public.optyker_wa_automation_log l
    left join public.optyker_whatsapp_messages m on l.wamid is not null and m.wamid = l.wamid
   where l.kind = 'pronto' and l.job_key like 'ready:' || p_id::text || ':%'
   order by l.created_at desc
   limit 1;

  v_block := case
    when w.order_type not in ('eyewear_busta', 'lac_busta', 'eyewear_repair') then 'L''avviso WhatsApp è previsto solo per le buste Occhiali, LAC e riparazioni.'
    when not v_enabled then 'L''avviso «busta pronta» è disattivato nelle automazioni WhatsApp.'
    when w.phone = '' then 'Il cliente non ha un numero di cellulare in anagrafica.'
    when length(v_phone_to) < 11 then 'Il numero in anagrafica non è valido per WhatsApp: correggilo nella scheda cliente.'
  end;

  return jsonb_build_object(
    'id', w.id,
    'reference_code', w.reference_code,
    'order_type', w.order_type,
    'status', w.status,
    'status_since', w.status_since,
    'client_name', w.client_name,
    'phone', w.phone,
    'phone_to', v_phone_to,
    'enabled', v_enabled,
    'can_send', v_block is null,
    'block_reason', v_block,
    'preview', optyker_private.lab_ready_preview(w.order_type),
    'send_at', case when v_hour >= 8 and v_hour < 21 then 'now' when v_hour < 8 then 'today_8' else 'tomorrow_8' end,
    'pending', case when v_pending then jsonb_build_object('requested_at', v_req.requested_at, 'requested_by', v_req.requested_by) end,
    'last', case when v_last.status is not null then jsonb_build_object(
      'status', v_last.status, 'at', v_last.at, 'error', v_last.error,
      'delivery', v_last.delivery, 'delivery_error', v_last.delivery_error) end
  );
end
$function$;

create or replace function public.optyker_wa_due_ready(p_now timestamp with time zone default now())
returns table(job_key text, kind text, client_id uuid, appointment_id uuid, phone text, template text, params jsonb, preview text)
language plpgsql stable security definer set search_path to 'public' as $function$
declare
  loc timestamp := p_now at time zone 'Europe/Rome';
  h numeric := extract(hour from loc) + extract(minute from loc)/60.0;
begin
  if h < 8 or h >= 21 then return; end if;
  return query
  select r.job_key, 'pronto'::text, w.client_id, null::uuid, c.phone, 'ordine_pronto'::text,
    jsonb_build_array(optyker_private.lab_ready_text(w.order_type)),
    optyker_private.lab_ready_preview(w.order_type)
  from optyker_wa_ready_requests r
  join optyker_work_orders w on w.id = r.work_order_id
  join optyker_clients c on c.id = w.client_id
  join optyker_wa_automations a on a.kind = 'pronto' and a.enabled
  where r.cancelled_at is null
    and r.requested_at <= p_now
    and r.requested_at > p_now - interval '3 days'
    and r.requested_at >= w.status_since
    and w.status = 'pronto_consegna'
    and w.order_type in ('eyewear_busta', 'lac_busta', 'eyewear_repair')
    and coalesce(c.phone, '') <> ''
    and not exists (select 1 from optyker_wa_automation_log l where l.job_key = r.job_key);
end
$function$;

-- ---------------------------------------------------------------------------------------------------------
revoke all on function optyker_private.next_repair_reference(timestamptz) from public, anon, authenticated;
revoke all on function optyker_private.repair_euro(numeric) from public, anon, authenticated;
revoke all on function optyker_private.repair_clean(jsonb) from public, anon, authenticated;
revoke all on function optyker_private.repair_summary(jsonb) from public, anon, authenticated;
revoke all on function optyker_private.repair_state(uuid) from public, anon, authenticated;
revoke all on function public.optyker_eyewear_repair_api(text, text, text, jsonb) from public;
revoke all on function public.optyker_cash_free_delivery_api(text, text, text, jsonb) from public;
grant execute on function public.optyker_eyewear_repair_api(text, text, text, jsonb) to anon, authenticated, service_role;
grant execute on function public.optyker_cash_free_delivery_api(text, text, text, jsonb) to anon, authenticated, service_role;
