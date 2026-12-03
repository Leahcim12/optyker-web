-- Prima nota: public.optyker_prima_nota su dati sintetici (nessun dato reale).
-- Giorno di Roma, pagamenti misti con e senza dettaglio completo, annullati, metodi sconosciuti, storico Focus,
-- riporto dal 1° gennaio, cassa contanti dalle chiusure, movimenti e permessi.
set timezone = 'UTC';

insert into optyker_clients values ('11111111-1111-4111-8111-111111111111', 'Mario', 'PROVA');
insert into optyker_pos_sales values ('22222222-2222-4222-8222-222222222222', '{"lines":[{"title":"Occhiale · PROVA-1"},{"title":"Astuccio"}]}');
insert into optyker_billing_invoices values ('33333333-3333-4333-8333-333333333333', '7/26');

-- Focus: totale del giorno (le sessioni a zero e i corrispettivi non contano).
insert into optyker_focus_movements (movement_type, movement_at, total_amount) values
  ('cash_session', '2026-03-10 08:00+00', 1000),
  ('cash_session', '2026-06-01 08:00+00', 0),
  ('cash_session', '2026-09-12 08:00+00', 300),
  ('daily_receipts', '2026-03-10 00:00+00', 999);

insert into optyker_pos_payments (id, sale_id, client_id, operator_username, payment_stage, payment_method, amount, invoice_requested, billing_invoice_id, data, created_at) values
  -- passaggio da Focus: stesso giorno della sessione Focus
  ('a0000000-0000-4000-8000-000000000001', null, null, 'OP', 'balance', 'card', 100, false, null, '{}', '2026-09-12 08:30+00'),
  -- 22:30 UTC = 23:30 a Roma (ora solare dal 25/10): resta il 31/10
  ('a0000000-0000-4000-8000-000000000002', null, null, 'OP', 'balance', 'cash', 40, false, null, '{}', '2026-10-31 22:30+00'),
  -- misto con dettaglio completo (anche in testo con la virgola)
  ('a0000000-0000-4000-8000-000000000003', '22222222-2222-4222-8222-222222222222', '11111111-1111-4111-8111-111111111111', 'OP', 'delivery_balance', 'mixed', 2250, true,
   '33333333-3333-4333-8333-333333333333', '{"payment_breakdown":{"cash":450,"card":"1.800,00"},"mixed_payment_note":"450 + 1800"}', '2026-11-07 17:00+00'),
  -- misto con dettaglio parziale: 40 € non coperti vanno in «Altro»
  ('a0000000-0000-4000-8000-000000000004', null, null, 'OP', 'balance', 'mixed', 100, false, null, '{"payment_breakdown":{"cash":60}}', '2026-11-07 17:10+00'),
  -- annullato: importo 0 e voided
  ('a0000000-0000-4000-8000-000000000005', null, null, 'OP', 'balance', 'pagodil', 0, false, null, '{"voided":true}', '2026-11-08 10:00+00'),
  -- 23:30 UTC del 30/11 = 00:30 del 1/12 a Roma: dicembre
  ('a0000000-0000-4000-8000-000000000006', null, null, 'OP', 'balance', 'pagodil', 1500, false, null, '{}', '2026-11-30 23:30+00'),
  ('a0000000-0000-4000-8000-000000000007', null, null, 'OP', 'deposit', 'transfer', 200, false, null, '{}', '2026-11-08 10:05+00'),
  ('a0000000-0000-4000-8000-000000000008', null, null, 'OP', 'balance', 'satispay', 30, false, null, '{}', '2026-11-08 10:06+00');

insert into optyker_fiscal_jobs (payment_id, operation, state, document_number) values
  ('a0000000-0000-4000-8000-000000000003', 'sale', 'completed', '1300-0004'),
  ('a0000000-0000-4000-8000-000000000004', 'sale', 'cancelled', '1300-0005');

insert into optyker_cash_closures (business_date, opening_cash, cash_expected, cash_counted, cash_difference, safe_deposit_cash, bank_deposit_cash, next_opening_cash, operator_username) values
  ('2026-10-31', 70, 110, 110, 0, 40, 0, 70, 'OP'),
  ('2026-11-07', 70, 580, 575, -5, 505, 0, 70, 'OP'),
  ('2026-11-09', 70, 70, 70, 0, 0, 0, 70, 'OP');
insert into optyker_cash_openings (business_date, opening_cash, operator_username) values
  ('2026-11-07', 70, 'OP'),
  ('2026-11-08', 70, 'OP');

do $$
declare
  j jsonb := public.optyker_prima_nota('2026-11-01', '2026-11-30', true);
  d jsonb;
  m jsonb;
begin
  if j->>'first_day' <> '2026-03-10' or j->>'last_day' <> '2026-12-01' or j->>'optyker_start' <> '2026-09-12' or j->>'focus_end' <> '2026-09-12' then
    raise exception 'Prima nota: limiti del periodo errati: %', j - 'days' - 'movements';
  end if;
  if jsonb_array_length(j->'days') <> 3 then raise exception 'Prima nota: giorni di novembre attesi 3: %', j->'days'; end if;

  select x into d from jsonb_array_elements(j->'days') x where x->>'d' = '2026-11-07';
  if (d->>'cash')::numeric <> 510 or (d->>'card')::numeric <> 1800 or (d->>'other')::numeric <> 40 or (d->>'total')::numeric <> 2350
     or (d->>'n')::int <> 2 or (d->'desk'->>'closed')::boolean is not true or (d->'desk'->>'safe')::numeric <> 505 or (d->'desk'->>'diff')::numeric <> -5 then
    raise exception 'Prima nota: 07/11 errato: %', d;
  end if;
  select x into d from jsonb_array_elements(j->'days') x where x->>'d' = '2026-11-08';
  if (d->>'bank')::numeric <> 200 or (d->>'other')::numeric <> 30 or (d->>'pagodil')::numeric <> 0 or (d->>'total')::numeric <> 230
     or (d->>'n')::int <> 2 or (d->'desk'->>'closed')::boolean is not false or (d->'desk'->>'open')::numeric <> 70 then
    raise exception 'Prima nota: 08/11 errato (annullato, bonifico, metodo sconosciuto, apertura): %', d;
  end if;
  select x into d from jsonb_array_elements(j->'days') x where x->>'d' = '2026-11-09';
  if (d->>'total')::numeric <> 0 or (d->'desk'->>'closed')::boolean is not true then
    raise exception 'Prima nota: giorno con sola chiusura errato: %', d;
  end if;

  d := j->'carry';
  if (d->>'legacy')::numeric <> 1300 or (d->>'card')::numeric <> 100 or (d->>'cash')::numeric <> 40 or (d->>'year')::int <> 2026
     or d->>'from' <> '2026-01-01' or d->>'to' <> '2026-10-31' then
    raise exception 'Prima nota: riporto errato: %', d;
  end if;
  if j->'fund_in'->>'date' <> '2026-10-31' or (j->'fund_in'->>'cash')::numeric <> 70 then
    raise exception 'Prima nota: fondo riportato errato: %', j->'fund_in';
  end if;

  if jsonb_array_length(j->'movements') <> 4 then raise exception 'Prima nota: movimenti attesi 4: %', j->'movements'; end if;
  m := j->'movements'->0;
  if m->>'client' <> 'PROVA Mario' or m->>'receipt' <> '1300-0004' or m->>'invoice' <> '7/26' or m->>'items' <> 'Occhiale · PROVA-1 · Astuccio'
     or m->>'note' <> '450 + 1800' or (m->'parts'->>'cash')::numeric <> 450 or (m->'parts'->>'card')::numeric <> 1800 or m->>'stage' <> 'delivery_balance' then
    raise exception 'Prima nota: movimento misto errato: %', m;
  end if;
  m := j->'movements'->1;
  if (m->'parts'->>'cash')::numeric <> 60 or (m->'parts'->>'other')::numeric <> 40 or m->>'receipt' is not null then
    raise exception 'Prima nota: misto parziale errato: %', m;
  end if;
  if exists (select 1 from jsonb_array_elements(j->'movements') x where x->>'id' = 'a0000000-0000-4000-8000-000000000005') then
    raise exception 'Prima nota: pagamento annullato tra i movimenti';
  end if;

  j := public.optyker_prima_nota('2026-12-01', '2026-12-31', false);
  if j->'movements' <> 'null'::jsonb and j->'movements' is not null then raise exception 'Prima nota: movimenti non richiesti presenti'; end if;
  select x into d from jsonb_array_elements(j->'days') x where x->>'d' = '2026-12-01';
  if (d->>'pagodil')::numeric <> 1500 then raise exception 'Prima nota: pagamento dopo mezzanotte a Roma non a dicembre: %', j->'days'; end if;
  d := j->'carry';
  if (d->>'cash')::numeric <> 550 or (d->>'card')::numeric <> 1900 or (d->>'other')::numeric <> 70 or (d->>'bank')::numeric <> 200 or (d->>'legacy')::numeric <> 1300 then
    raise exception 'Prima nota: riporto a dicembre errato: %', d;
  end if;

  -- Gennaio: nessun riporto; periodo su più anni: riporto solo dell'anno del primo giorno.
  j := public.optyker_prima_nota('2026-01-01', '2026-01-31', false);
  if (j->'carry'->>'legacy')::numeric <> 0 or jsonb_array_length(j->'days') <> 0 then raise exception 'Prima nota: gennaio errato: %', j; end if;
  j := public.optyker_prima_nota('2026-03-01', '2027-02-28', false);
  if jsonb_array_length(j->'days') <> 7 or (select sum((x->>'total')::numeric) from jsonb_array_elements(j->'days') x) <> 1000 + 300 + 100 + 40 + 2350 + 230 + 0 + 1500 then
    raise exception 'Prima nota: periodo lungo errato: %', j->'days';
  end if;

  begin
    perform public.optyker_prima_nota('2026-11-30', '2026-11-01', false);
    raise exception 'Prima nota: periodo invertito accettato';
  exception when raise_exception then
    if sqlerrm not like 'Periodo non valido%' then raise; end if;
  end;

  if has_function_privilege('anon', 'public.optyker_prima_nota(date, date, boolean)', 'execute')
     or has_function_privilege('authenticated', 'public.optyker_prima_nota(date, date, boolean)', 'execute')
     or not has_function_privilege('service_role', 'public.optyker_prima_nota(date, date, boolean)', 'execute') then
    raise exception 'Prima nota: permessi della funzione errati';
  end if;
end $$;

select 'Prima nota DB: giorni di Roma, misti, annullati, Focus, riporto, cassa, movimenti e permessi OK' as result;
