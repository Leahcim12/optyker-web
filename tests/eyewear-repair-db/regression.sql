-- Riparazioni (RIP-n/aa) e consegna senza scontrino: prove sulla migrazione 20261204084729 con dati sintetici.
-- Ogni controllo fallito interrompe lo script (psql -v ON_ERROR_STOP=1).
\set ON_ERROR_STOP 1
set client_min_messages = warning;

create or replace function pg_temp.check(ok boolean, what text) returns void language plpgsql as $$
begin
  if ok is not true then raise exception 'FALLITO: %', what; end if;
  raise notice 'ok · %', what;
end $$;
-- In produzione ogni chiamata è una transazione a sé: qui tutto sta in un solo blocco, quindi dopo ogni
-- chiamata si azzera l'impostazione locale optyker.cart_refresh_only usata dalle due API.
create or replace function pg_temp.api(action text, payload jsonb) returns jsonb language plpgsql as $$
declare r jsonb;
begin
  r := public.optyker_eyewear_repair_api('TEST OPERATORE', 'password-di-prova', action, payload);
  perform set_config('optyker.cart_refresh_only', '', true);
  return r;
end $$;
create or replace function pg_temp.deliver(payload jsonb) returns jsonb language plpgsql as $$
declare r jsonb;
begin
  r := public.optyker_cash_free_delivery_api('TEST OPERATORE', 'password-di-prova', 'deliver', payload);
  perform set_config('optyker.cart_refresh_only', '', true);
  return r;
end $$;
create or replace function pg_temp.cart(cid uuid) returns jsonb language sql as $$
  select coalesce((select items from public.optyker_client_carts where client_id = cid), '[]'::jsonb)
$$;
create or replace function pg_temp.cart_line(cid uuid, wo uuid) returns jsonb language sql as $$
  select x from jsonb_array_elements(pg_temp.cart(cid)) x where x ->> 'variant_id' = 'client_cart:' || wo::text
$$;

insert into public.optyker_operator_profiles (username, password_hash)
values ('TEST OPERATORE', extensions.crypt('password-di-prova', extensions.gen_salt('bf')));
insert into public.optyker_clients (id, name, surname, phone, reference_no) values
  ('c1111111-1111-4111-8111-111111111111', 'MARIO', 'PROVA', '3331234567', '9001C'),
  ('c2222222-2222-4222-8222-222222222222', 'ANNA', 'ESEMPIO', '', '9002C');
insert into public.optyker_wa_automations values ('pronto', true);

\set c1 '''c1111111-1111-4111-8111-111111111111'''
\set c2 '''c2222222-2222-4222-8222-222222222222'''

do $$
declare
  c1 uuid := 'c1111111-1111-4111-8111-111111111111';
  c2 uuid := 'c2222222-2222-4222-8222-222222222222';
  yy text := lpad((extract(year from now() at time zone 'Europe/Rome')::int % 100)::text, 2, '0');
  r jsonb; r2 jsonb; s public.optyker_sheets%rowtype; w public.optyker_work_orders%rowtype; line jsonb;
  rep1 uuid; rep1_order uuid; rep2 uuid; rep2_order uuid; v_sale uuid; n integer; lac_sheet uuid; lac_order uuid; p timestamptz;
  e text;
begin
  -- Accesso
  r := public.optyker_eyewear_repair_api('TEST OPERATORE', 'sbagliata', 'save', jsonb_build_object('client_id', c1));
  perform pg_temp.check(r ->> 'ok' = 'false' and r ->> 'error' = 'Operatore non autorizzato', 'riparazione: password errata rifiutata');
  r := public.optyker_cash_free_delivery_api('', '', 'deliver', '{}');
  perform pg_temp.check(r ->> 'ok' = 'false' and r ->> 'error' = 'Operatore non autorizzato', 'consegna: operatore mancante rifiutato');

  -- Validazioni dei lavori
  r := pg_temp.api('save', jsonb_build_object('client_id', c1, 'lavori', '[]'::jsonb));
  perform pg_temp.check(r ->> 'error' like 'Aggiungi almeno un lavoro%', 'nessun lavoro: errore chiaro');
  r := pg_temp.api('save', jsonb_build_object('client_id', c1, 'lavori', '[{"description":"  ","price":5}]'::jsonb));
  perform pg_temp.check(r ->> 'error' = 'Lavoro 1: scrivi cosa va fatto.', 'lavoro senza descrizione');
  r := pg_temp.api('save', jsonb_build_object('client_id', c1, 'lavori', '[{"description":"Saldatura"}]'::jsonb));
  perform pg_temp.check(r ->> 'error' = 'Lavoro 1 («Saldatura»): scrivi il prezzo, anche 0.', 'prezzo mancante: va scritto, anche 0');
  r := pg_temp.api('save', jsonb_build_object('client_id', c1, 'lavori', '[{"description":"Saldatura","price":""}]'::jsonb));
  perform pg_temp.check(r ->> 'error' = 'Lavoro 1 («Saldatura»): scrivi il prezzo, anche 0.', 'prezzo vuoto: va scritto, anche 0');
  r := pg_temp.api('save', jsonb_build_object('client_id', c1, 'lavori', '[{"description":"Saldatura","price":-5}]'::jsonb));
  perform pg_temp.check(r ->> 'error' = 'Lavoro 1 («Saldatura»): prezzo non valido.', 'prezzo negativo rifiutato');
  r := pg_temp.api('save', jsonb_build_object('client_id', 'a0000000-0000-4000-8000-000000000000', 'lavori', '[{"description":"X","price":1}]'::jsonb));
  perform pg_temp.check(r ->> 'error' = 'Apri prima il cliente della riparazione.', 'cliente inesistente rifiutato');
  perform pg_temp.check((select count(*) from public.optyker_sheets) = 0 and (select count(*) from public.optyker_work_orders) = 0,
                        'nessuna scheda o busta creata dagli errori');

  -- Nuova riparazione: RIP-1/aa, busta in Laboratorio, voce nel carrello con il totale
  r := pg_temp.api('save', jsonb_build_object('client_id', c1,
         'frame', jsonb_build_object('brand', ' Persol ', 'model', '714', 'color', '', 'description', 'Ponte rotto'),
         'lavori', '[{"description":"Saldatura  ponte","price":25},{"description":"Viti","price":"0"},{"description":"Naselli","price":"7,5"}]'::jsonb,
         'notes', 'Ritiro sabato'));
  perform pg_temp.check(r ->> 'ok' = 'true', 'riparazione salvata: ' || coalesce(r ->> 'error', ''));
  rep1 := (r #>> '{data,id}')::uuid; rep1_order := (r #>> '{order,id}')::uuid;
  select * into s from public.optyker_sheets where id = rep1;
  select * into w from public.optyker_work_orders where id = rep1_order;
  perform pg_temp.check(s.reference_code = 'RIP-1/' || yy and s.reference_no = s.reference_code and w.reference_code = s.reference_code,
                        'riferimento RIP-1/' || yy || ' su scheda e busta (' || coalesce(s.reference_code, '-') || ')');
  perform pg_temp.check(s.sheet_type = 'eyewear_repair' and s.document_type = 'Riparazione' and s.title = 'Riparazione occhiale · RIP-1/' || yy
                        and s.operator = 'TEST OPERATORE', 'scheda di tipo eyewear_repair');
  perform pg_temp.check(s.data -> 'lavori' = '[{"description":"Saldatura ponte","price":25},{"description":"Viti","price":0},{"description":"Naselli","price":7.50}]'::jsonb,
                        'lavori ripuliti, prezzi numerici: ' || (s.data -> 'lavori')::text);
  perform pg_temp.check((s.data #>> '{pricing,total}')::numeric = 32.50 and s.data #>> '{frame,brand}' = 'Persol'
                        and not (s.data -> 'frame' ? 'color') and s.data ->> 'notes' = 'Ritiro sabato', 'totale 32,50 e montatura senza campi vuoti');
  perform pg_temp.check(w.order_type = 'eyewear_repair' and w.status = 'da_fare' and w.manual_status = false and w.source_sheet_id = rep1
                        and w.auto_ready_at is not null, 'busta di riparazione in Laboratorio (Inserita)');
  perform pg_temp.check(w.payload ->> 'summary_text' = 'Riparazione · Persol 714 · Saldatura ponte € 25,00 · Viti € 0,00 · Naselli € 7,50 · Totale € 32,50',
                        'riepilogo per il Laboratorio: ' || coalesce(w.payload ->> 'summary_text', ''));
  line := pg_temp.cart_line(c1, rep1_order);
  perform pg_temp.check(line ->> 'title' = 'Riparazione occhiale · RIP-1/' || yy and (line ->> 'price')::numeric = 32.50
                        and line ->> 'source_type' = 'eyewear_repair' and line ->> 'selected' = 'true', 'voce nel carrello con il totale');
  perform pg_temp.check((r #>> '{state,editable}')::boolean and r #>> '{client_cart,client_id}' = c1::text, 'riparazione ancora modificabile');

  -- Seconda riparazione a costo zero, già pronta
  r := pg_temp.api('save', jsonb_build_object('client_id', c1, 'ready_now', true,
         'lavori', '[{"description":"Regolazione","price":0}]'::jsonb));
  rep2 := (r #>> '{data,id}')::uuid; rep2_order := (r #>> '{order,id}')::uuid;
  select * into w from public.optyker_work_orders where id = rep2_order;
  perform pg_temp.check(r #>> '{data,reference_code}' = 'RIP-2/' || yy and w.status = 'pronto_consegna' and w.manual_status
                        and w.manual_status_by = 'TEST OPERATORE', 'RIP-2/' || yy || ' già pronta per la consegna');
  perform pg_temp.check((pg_temp.cart_line(c1, rep2_order) ->> 'price')::numeric = 0, 'riparazione a € 0 nel carrello a 0');

  -- Numerazione per anno (anno di Roma): riparte da 1
  perform pg_temp.check(optyker_private.next_repair_reference('2027-03-01 10:00+01') = 'RIP-1/27', 'nuovo anno: RIP-1/27');
  perform pg_temp.check(optyker_private.next_repair_reference('2026-12-31 23:30:00+00') = 'RIP-2/27', '31/12 23:30 UTC è già 2027 a Roma');
  perform pg_temp.check(optyker_private.next_repair_reference('2028-01-01 08:00+01') = 'RIP-1/28', 'RIP-1/28');

  -- Lettura
  r := pg_temp.api('get', jsonb_build_object('client_id', c1, 'sheet_id', rep1));
  perform pg_temp.check(r ->> 'ok' = 'true' and r #>> '{data,id}' = rep1::text and (r #>> '{state,editable}')::boolean, 'get della riparazione');
  r := pg_temp.api('get', jsonb_build_object('client_id', c2, 'sheet_id', rep1));
  perform pg_temp.check(r ->> 'error' = 'Riparazione non trovata per questo cliente.', 'get con cliente sbagliato rifiutato');

  -- Correzione: concorrenza e nuovo prezzo nel carrello (selezione e prezzo finale di cassa conservati)
  update public.optyker_client_carts set items = (select jsonb_agg(case when x ->> 'variant_id' = 'client_cart:' || rep1_order::text
           then x || '{"selected":false,"department":2}'::jsonb else x end) from jsonb_array_elements(items) x) where client_id = c1;
  r := pg_temp.api('save', jsonb_build_object('client_id', c1, 'sheet_id', rep1, 'expected_updated_at', '2020-01-01T00:00:00Z',
         'lavori', '[{"description":"Saldatura ponte","price":30}]'::jsonb));
  perform pg_temp.check(r ->> 'error' like 'La riparazione è stata modificata nel frattempo%', 'correzione su versione vecchia rifiutata');
  select * into s from public.optyker_sheets where id = rep1;
  r := pg_temp.api('save', jsonb_build_object('client_id', c1, 'sheet_id', rep1, 'expected_updated_at', s.updated_at,
         'frame', jsonb_build_object('brand', 'Persol'), 'lavori', '[{"description":"Saldatura ponte","price":"30,00"}]'::jsonb));
  perform pg_temp.check(r ->> 'ok' = 'true', 'correzione salvata: ' || coalesce(r ->> 'error', ''));
  line := pg_temp.cart_line(c1, rep1_order);
  perform pg_temp.check((line ->> 'price')::numeric = 30 and line ->> 'selected' = 'false' and line ->> 'department' = '2',
                        'carrello aggiornato a 30, selezione e IVA conservate');
  perform pg_temp.check((select payload ->> 'summary_text' from public.optyker_work_orders where id = rep1_order) like '%Saldatura ponte € 30,00%'
                        and (select payload ->> 'edited_by' from public.optyker_work_orders where id = rep1_order) = 'TEST OPERATORE',
                        'busta aggiornata con i nuovi lavori');
  perform pg_temp.check((select reference_code from public.optyker_sheets where id = rep1) = 'RIP-1/' || yy, 'riferimento invariato');

  -- Consegna senza scontrino: rifiuti
  r := pg_temp.deliver(jsonb_build_object('client_id', c1, 'request_id', gen_random_uuid(),
         'lines', jsonb_build_array(jsonb_build_object('variant_id', 'client_cart:' || rep1_order, 'quantity', 1))));
  perform pg_temp.check(r ->> 'error' like '«Riparazione occhiale · RIP-1/%» costa € 30,00: senza scontrino si consegnano solo voci a € 0,00. Usa Incassa.',
                        'voce a € 30 rifiutata: ' || coalesce(r ->> 'error', ''));
  r := pg_temp.deliver(jsonb_build_object('client_id', c1, 'request_id', gen_random_uuid(),
         'lines', jsonb_build_array(jsonb_build_object('variant_id', 'gid://shopify/ProductVariant/1', 'quantity', 1))));
  perform pg_temp.check(r ->> 'error' like 'La consegna senza scontrino vale solo per buste, LAC e riparazioni%', 'articolo di magazzino rifiutato');
  r := pg_temp.deliver(jsonb_build_object('client_id', c1, 'request_id', gen_random_uuid(), 'expected_cart_updated_at', '2020-01-01T00:00:00Z',
         'lines', jsonb_build_array(jsonb_build_object('variant_id', 'client_cart:' || rep2_order, 'quantity', 1))));
  perform pg_temp.check(r ->> 'error' = 'Il carrello è cambiato: ricarica la Cassa e riprova.', 'carrello cambiato rifiutato');
  r := pg_temp.deliver(jsonb_build_object('client_id', c1, 'lines', jsonb_build_array(jsonb_build_object('variant_id', 'client_cart:' || rep2_order))));
  perform pg_temp.check(r ->> 'error' = 'Riferimento della consegna mancante: riprova.', 'riferimento della richiesta obbligatorio');
  r := pg_temp.deliver(jsonb_build_object('client_id', c2, 'request_id', gen_random_uuid(),
         'lines', jsonb_build_array(jsonb_build_object('variant_id', 'client_cart:' || rep2_order))));
  perform pg_temp.check(r ->> 'error' = 'Il carrello del cliente è vuoto: ricarica la Cassa.', 'carrello di un altro cliente rifiutato');
  perform pg_temp.check((select count(*) from public.optyker_pos_sales) = 0, 'nessuna vendita creata dai rifiuti');

  -- Consegna senza scontrino della riparazione a € 0
  r := pg_temp.deliver(jsonb_build_object('client_id', c1, 'request_id', 'd1111111-1111-4111-8111-111111111111',
         'expected_cart_updated_at', (select updated_at from public.optyker_client_carts where client_id = c1),
         'lines', jsonb_build_array(jsonb_build_object('variant_id', 'client_cart:' || rep2_order, 'quantity', 1))));
  perform pg_temp.check(r ->> 'ok' = 'true' and (r #>> '{data,orders_completed}')::int = 1 and r #>> '{data,already}' = 'false',
                        'consegna registrata: ' || coalesce(r ->> 'error', ''));
  v_sale := (r #>> '{data,sale,id}')::uuid;
  perform pg_temp.check((select count(*) from public.optyker_pos_sales where id = v_sale and status = 'completed' and total = 0 and paid_amount = 0
                          and due_amount = 0 and payment_method = 'none' and delivered_at is not null and data ->> 'no_receipt' = 'true'
                          and data ->> 'client_cart_consumed' = 'true' and data #>> '{lines,0,product_type}' = 'Riparazione occhiale') = 1,
                        'vendita a zero già consegnata, senza scontrino');
  perform pg_temp.check((select count(*) from public.optyker_pos_payments) = 0, 'nessun pagamento registrato');
  perform pg_temp.check((select count(*) from public.optyker_pos_sale_items i where i.sale_id = v_sale and unit_price = 0 and quantity = 1
                          and data ->> 'no_receipt' = 'true') = 1, 'riga della vendita a zero');
  perform pg_temp.check(pg_temp.cart_line(c1, rep2_order) is null and pg_temp.cart_line(c1, rep1_order) is not null,
                        'la riparazione consegnata esce dal carrello, l''altra resta');
  select * into w from public.optyker_work_orders where id = rep2_order;
  perform pg_temp.check(w.status = 'completato' and w.manual_status_by = 'TEST OPERATORE' and w.payload ->> 'delivered_without_receipt' = 'true'
                        and w.payload ->> 'delivery_sale_id' = v_sale::text, 'busta passata a Consegnato');
  perform pg_temp.check(r #>> '{data,client_cart,client_id}' = c1::text
                        and jsonb_array_length(r #> '{data,client_cart,items}') = jsonb_array_length(pg_temp.cart(c1)), 'carrello aggiornato restituito');

  -- Stessa richiesta ripetuta: nessuna seconda vendita
  r := pg_temp.deliver(jsonb_build_object('client_id', c1, 'request_id', 'd1111111-1111-4111-8111-111111111111',
         'lines', jsonb_build_array(jsonb_build_object('variant_id', 'client_cart:' || rep2_order, 'quantity', 1))));
  perform pg_temp.check(r ->> 'ok' = 'true' and r #>> '{data,already}' = 'true' and r #>> '{data,sale,id}' = v_sale::text
                        and (select count(*) from public.optyker_pos_sales) = 1, 'richiesta ripetuta: stessa consegna');

  -- La riparazione consegnata non si corregge più e non rientra nel carrello
  select * into s from public.optyker_sheets where id = rep2;
  r := pg_temp.api('save', jsonb_build_object('client_id', c1, 'sheet_id', rep2, 'expected_updated_at', s.updated_at,
         'lavori', '[{"description":"Regolazione","price":5}]'::jsonb));
  perform pg_temp.check(r ->> 'error' = 'Riparazione già consegnata.' and pg_temp.cart_line(c1, rep2_order) is null,
                        'riparazione consegnata: correzione rifiutata');
  update public.optyker_sheets set data = data || '{"notes":"modifica esterna"}' where id = rep2;
  perform pg_temp.check(pg_temp.cart_line(c1, rep2_order) is not null,
                        'controprova: una modifica alla scheda fuori dalle due API rimette la voce (comportamento esistente del trigger)');
  update public.optyker_client_carts set items = (select coalesce(jsonb_agg(x), '[]') from jsonb_array_elements(items) x
           where x ->> 'variant_id' <> 'client_cart:' || rep2_order) where client_id = c1;

  -- Prezzo finale scritto in cassa: 0 vale come consegna senza scontrino
  update public.optyker_client_carts set items = (select jsonb_agg(case when x ->> 'variant_id' = 'client_cart:' || rep1_order::text
           then x || '{"unit_price_override":0}'::jsonb else x end) from jsonb_array_elements(items) x) where client_id = c1;
  -- …ma non se la voce è già in una vendita (acconto aperto)
  insert into public.optyker_pos_sales (client_id, status, total, paid_amount, due_amount, data)
  values (c1, 'open_balance', 30, 10, 20, jsonb_build_object('lines', jsonb_build_array(jsonb_build_object('variant_id', 'client_cart:' || rep1_order, 'quantity', 1))));
  r := pg_temp.deliver(jsonb_build_object('client_id', c1, 'request_id', gen_random_uuid(),
         'lines', jsonb_build_array(jsonb_build_object('variant_id', 'client_cart:' || rep1_order, 'quantity', 1))));
  perform pg_temp.check(r ->> 'error' like '«Riparazione occhiale · RIP-1/%» è già in una vendita registrata: consegnala con il pulsante Consegna.',
                        'voce con acconto: si consegna da Consegna');
  r := pg_temp.api('get', jsonb_build_object('client_id', c1, 'sheet_id', rep1));
  perform pg_temp.check(r #>> '{state,editable}' = 'false' and r #>> '{state,reason}' like 'Riparazione già passata in cassa%',
                        'riparazione con acconto non più modificabile');
  delete from public.optyker_pos_sales where status = 'open_balance';
  r := pg_temp.deliver(jsonb_build_object('client_id', c1, 'request_id', gen_random_uuid(),
         'lines', jsonb_build_array(jsonb_build_object('variant_id', 'client_cart:' || rep1_order, 'quantity', 1))));
  perform pg_temp.check(r ->> 'ok' = 'true' and pg_temp.cart_line(c1, rep1_order) is null, 'prezzo finale 0 in cassa: consegna senza scontrino');

  -- Busta LAC a costo zero (OD 0,00): carrello a 0 e consegna senza scontrino
  insert into public.optyker_sheets (client_id, sheet_type, title, data, reference_code, document_type)
  values (c2, 'lac', 'Busta LAC', '{"lacState":{"document":"Busta","odProductName":"Lente prova","odCost":"0,00","osCost":""}}', '901B26', 'Busta')
  returning id into lac_sheet;
  insert into public.optyker_work_orders (reference_code, client_id, source_sheet_id, order_type, status, payload, created_by)
  values ('901B26', c2, lac_sheet, 'lac_busta', 'da_fare', '{}', 'TEST OPERATORE') returning id into lac_order;
  perform pg_temp.check((pg_temp.cart_line(c2, lac_order) ->> 'price')::numeric = 0
                        and pg_temp.cart_line(c2, lac_order) ->> 'title' = 'Lenti a contatto · 901B26', 'busta LAC a € 0 nel carrello');
  r := pg_temp.deliver(jsonb_build_object('client_id', c2, 'request_id', gen_random_uuid(),
         'lines', jsonb_build_array(jsonb_build_object('variant_id', 'client_cart:' || lac_order, 'quantity', 1))));
  perform pg_temp.check(r ->> 'ok' = 'true' and pg_temp.cart_line(c2, lac_order) is null
                        and (select status from public.optyker_work_orders where id = lac_order) = 'completato'
                        and (select data #>> '{lines,0,product_type}' from public.optyker_pos_sales where id = (r #>> '{data,sale,id}')::uuid)
                            = 'Lenti a contatto su ordinazione', 'busta LAC a zero consegnata senza scontrino');

  -- Busta occhiali: importo invariato (pricing.total)
  insert into public.optyker_sheets (client_id, sheet_type, title, data, reference_code, document_type)
  values (c2, 'eyewear_job', 'Busta occhiali', '{"mode":"job","pricing":{"total":250}}', 'BU-OC-2026-000901', 'Busta') returning id into lac_sheet;
  insert into public.optyker_work_orders (reference_code, client_id, source_sheet_id, order_type, status, payload, created_by)
  values ('BU-OC-2026-000901', c2, lac_sheet, 'eyewear_busta', 'da_fare', '{}', 'TEST OPERATORE') returning id into lac_order;
  perform pg_temp.check((pg_temp.cart_line(c2, lac_order) ->> 'price')::numeric = 250
                        and pg_temp.cart_line(c2, lac_order) ->> 'title' = 'Occhiale · BU-OC-2026-000901', 'busta occhiali: carrello come prima');

  -- Laboratorio: avviso WhatsApp «pronto» anche per le riparazioni
  r := optyker_private.lab_ready_info(rep1_order);
  perform pg_temp.check((r ->> 'can_send')::boolean and r ->> 'preview' like '%il tuo occhiale è pronto%', 'avviso pronto disponibile per la riparazione');
  r := optyker_private.lab_ready_info(lac_order);
  perform pg_temp.check(r ->> 'block_reason' = 'Il cliente non ha un numero di cellulare in anagrafica.', 'regole dell''avviso invariate');
  r2 := pg_temp.api('save', jsonb_build_object('client_id', c1, 'lavori', '[{"description":"Cerniera","price":12}]'::jsonb));
  p := date_trunc('day', now()) + interval '10 hours';
  update public.optyker_work_orders set status = 'pronto_consegna', status_since = p - interval '2 minutes'
   where id = (r2 #>> '{order,id}')::uuid;
  insert into public.optyker_wa_ready_requests (work_order_id, requested_at, requested_by)
  values ((r2 #>> '{order,id}')::uuid, p - interval '1 minute', 'TEST');
  select count(*) into n from public.optyker_wa_due_ready(p)
   where client_id = c1 and params = '["il tuo occhiale è pronto"]'::jsonb;
  perform pg_temp.check(n = 1, 'automazione WhatsApp: la riparazione pronta e confermata è in coda');
end $$;

select 'riparazioni e consegna senza scontrino: tutte le prove superate';
