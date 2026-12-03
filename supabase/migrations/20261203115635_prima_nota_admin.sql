-- Prima nota (Amministrazione › Prima nota): incassi giorno per giorno divisi per metodo di pagamento.
--   * Optyker (dal 12/09/2026): pagamenti di cassa (optyker_pos_payments) per giorno di registrazione (ora di Roma);
--     i pagamenti misti sono divisi secondo payment_breakdown, i pagamenti annullati (importo 0) non contano.
--   * Focus (fino al 12/09/2026): totale di ogni sessione di cassa importata (optyker_focus_movements,
--     cash_session). Focus non ha esportato la divisione per metodo: resta un totale del giorno.
--   * Riporto: progressivi dall'inizio dell'anno fino al giorno prima del periodo richiesto.
--   * Cassa contanti: fondo, contati, cassaforte e banca dalle chiusure di cassa (optyker_cash_closures).
-- Solo lettura. Eseguibile soltanto dal service role, cioè dall'API optyker-prima-nota-api con il token di Amministrazione.

create or replace function optyker_private.prima_nota_method(p_method text)
returns text
language sql
immutable
set search_path = pg_catalog
as $$
  select case lower(btrim(coalesce(p_method, '')))
    when 'cash' then 'cash' when 'contanti' then 'cash'
    when 'card' then 'card' when 'carta' then 'card' when 'pos' then 'card' when 'bancomat' then 'card'
    when 'pagodil' then 'pagodil'
    when 'pagolight' then 'pagolight'
    when 'alma' then 'alma'
    when 'bank' then 'bank' when 'transfer' then 'bank' when 'bonifico' then 'bank'
    else 'other'
  end
$$;

revoke all on function optyker_private.prima_nota_method(text) from public, anon, authenticated;

create or replace function public.optyker_prima_nota(p_from date, p_to date, p_movements boolean default false)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, optyker_private, pg_temp
as $$
declare
  v_year date;
  v_a timestamptz;
  v_b timestamptz;
  v_first date;
  v_last date;
  v_out jsonb;
begin
  if p_from is null or p_to is null or p_to < p_from then
    raise exception 'Periodo non valido';
  end if;
  if p_to - p_from > 4000 then
    raise exception 'Periodo troppo lungo';
  end if;
  -- Il riporto parte dal 1° gennaio dell'anno del primo giorno richiesto.
  v_year := make_date(extract(year from p_from)::int, 1, 1);
  v_a := v_year::timestamp at time zone 'Europe/Rome';
  v_b := (p_to + 1)::timestamp at time zone 'Europe/Rome';

  select least(
           (select min((p.created_at at time zone 'Europe/Rome')::date) from optyker_pos_payments p where p.amount <> 0),
           (select min((m.movement_at at time zone 'Europe/Rome')::date) from optyker_focus_movements m
             where m.movement_type = 'cash_session' and m.total_amount <> 0)),
         greatest(
           (select max((p.created_at at time zone 'Europe/Rome')::date) from optyker_pos_payments p where p.amount <> 0),
           (select max((m.movement_at at time zone 'Europe/Rome')::date) from optyker_focus_movements m
             where m.movement_type = 'cash_session' and m.total_amount <> 0))
    into v_first, v_last;

  with pay as (
    select p.id, p.sale_id, p.client_id, p.created_at, p.payment_method, p.payment_stage, p.amount, p.operator_username,
           p.invoice_requested, p.billing_invoice_id, p.note, p.data,
           (p.created_at at time zone 'Europe/Rome')::date d
      from optyker_pos_payments p
     where p.created_at >= v_a and p.created_at < v_b
       and coalesce(p.data->>'voided', '') <> 'true'
  ), br as (
    -- Pagamenti misti: una parte per ogni voce del dettaglio (es. {"cash": 450, "card": 1800}).
    select pay.id, pay.d, k.key, optyker_private.invoice_num(k.value) amount
      from pay cross join lateral jsonb_each(
             case when jsonb_typeof(pay.data->'payment_breakdown') = 'object' then pay.data->'payment_breakdown' else '{}'::jsonb end) k
     where pay.payment_method = 'mixed'
  ), parts as (
    select br.id, br.d, optyker_private.prima_nota_method(br.key) method, br.amount from br
    union all
    -- Quota di un pagamento misto non coperta dal dettaglio (o misto senza dettaglio): «Altro».
    select pay.id, pay.d, 'other', pay.amount - coalesce((select sum(b.amount) from br b where b.id = pay.id), 0)
      from pay where pay.payment_method = 'mixed'
    union all
    select pay.id, pay.d, optyker_private.prima_nota_method(pay.payment_method), pay.amount
      from pay where coalesce(pay.payment_method, '') <> 'mixed'
  ), pt as (
    select id, d, method, round(sum(amount), 2) amount
      from parts group by id, d, method
    having abs(sum(amount)) >= 0.005
  ), day_pay as (
    select d,
           coalesce(sum(amount) filter (where method = 'cash'), 0) cash,
           coalesce(sum(amount) filter (where method = 'card'), 0) card,
           coalesce(sum(amount) filter (where method = 'pagodil'), 0) pagodil,
           coalesce(sum(amount) filter (where method = 'pagolight'), 0) pagolight,
           coalesce(sum(amount) filter (where method = 'alma'), 0) alma,
           coalesce(sum(amount) filter (where method = 'bank'), 0) bank,
           coalesce(sum(amount) filter (where method = 'other'), 0) other,
           count(distinct id)::int n
      from pt group by d
  ), leg as (
    select (m.movement_at at time zone 'Europe/Rome')::date d, round(sum(m.total_amount), 2) total
      from optyker_focus_movements m
     where m.movement_type = 'cash_session' and m.movement_at >= v_a and m.movement_at < v_b
     group by 1
    having round(sum(m.total_amount), 2) <> 0
  ), desk as (
    select c.business_date d, jsonb_build_object(
             'open', c.opening_cash, 'expected', c.cash_expected, 'counted', c.cash_counted, 'diff', c.cash_difference,
             'safe', c.safe_deposit_cash, 'bank', c.bank_deposit_cash, 'next', c.next_opening_cash,
             'operator', c.operator_username, 'closed', true) info
      from optyker_cash_closures c
     where c.register_code = 'main' and c.business_date between p_from and p_to
    union all
    select o.business_date, jsonb_build_object('open', o.opening_cash, 'operator', o.operator_username, 'closed', false)
      from optyker_cash_openings o
     where o.register_code = 'main' and o.business_date between p_from and p_to
       and not exists (select 1 from optyker_cash_closures c
                        where c.register_code = 'main' and c.business_date = o.business_date)
  ), days as (
    select d from day_pay where d between p_from and p_to
    union select d from leg where d between p_from and p_to
    union select d from desk where (info->>'closed')::boolean
  ), day_rows as (
    select x.d,
           coalesce(p.cash, 0) cash, coalesce(p.card, 0) card, coalesce(p.pagodil, 0) pagodil,
           coalesce(p.pagolight, 0) pagolight, coalesce(p.alma, 0) alma, coalesce(p.bank, 0) bank,
           coalesce(p.other, 0) other, coalesce(l.total, 0) legacy, coalesce(p.n, 0) n, k.info desk
      from days x
      left join day_pay p on p.d = x.d
      left join leg l on l.d = x.d
      left join desk k on k.d = x.d
  )
  select jsonb_build_object(
    'from', p_from,
    'to', p_to,
    'first_day', v_first,
    'last_day', v_last,
    'optyker_start', (select min((p.created_at at time zone 'Europe/Rome')::date) from optyker_pos_payments p where p.amount <> 0),
    'focus_end', (select max((m.movement_at at time zone 'Europe/Rome')::date) from optyker_focus_movements m
                   where m.movement_type = 'cash_session' and m.total_amount <> 0),
    'days', (select coalesce(jsonb_agg(jsonb_build_object(
                'd', r.d, 'cash', r.cash, 'card', r.card, 'pagodil', r.pagodil, 'pagolight', r.pagolight, 'alma', r.alma,
                'bank', r.bank, 'other', r.other, 'legacy', r.legacy,
                'total', r.cash + r.card + r.pagodil + r.pagolight + r.alma + r.bank + r.other + r.legacy,
                'n', r.n, 'desk', r.desk) order by r.d), '[]'::jsonb) from day_rows r),
    'carry', jsonb_build_object(
       'year', extract(year from p_from)::int,
       'from', v_year,
       'to', p_from - 1,
       'cash', (select coalesce(sum(cash), 0) from day_pay where d >= v_year and d < p_from),
       'card', (select coalesce(sum(card), 0) from day_pay where d >= v_year and d < p_from),
       'pagodil', (select coalesce(sum(pagodil), 0) from day_pay where d >= v_year and d < p_from),
       'pagolight', (select coalesce(sum(pagolight), 0) from day_pay where d >= v_year and d < p_from),
       'alma', (select coalesce(sum(alma), 0) from day_pay where d >= v_year and d < p_from),
       'bank', (select coalesce(sum(bank), 0) from day_pay where d >= v_year and d < p_from),
       'other', (select coalesce(sum(other), 0) from day_pay where d >= v_year and d < p_from),
       'legacy', (select coalesce(sum(total), 0) from leg where d >= v_year and d < p_from)),
    'fund_in', (select jsonb_build_object('date', c.business_date, 'cash', c.next_opening_cash)
                  from optyker_cash_closures c
                 where c.register_code = 'main' and c.business_date < p_from
                 order by c.business_date desc limit 1),
    'movements', case when coalesce(p_movements, false) then (
       select coalesce(jsonb_agg(jsonb_build_object(
                'id', pay.id,
                'at', pay.created_at,
                'd', pay.d,
                'method', pay.payment_method,
                'parts', (select jsonb_object_agg(t.method, t.amount) from pt t where t.id = pay.id),
                'stage', pay.payment_stage,
                'amount', round(pay.amount, 2),
                'client', nullif(btrim(coalesce(c.surname, '') || ' ' || coalesce(c.name, '')), ''),
                'operator', pay.operator_username,
                'receipt', (select j.document_number from optyker_fiscal_jobs j
                             where j.payment_id = pay.id and j.operation = 'sale' and j.state = 'completed'
                               and coalesce(j.document_number, '') <> ''
                             order by j.updated_at desc limit 1),
                'invoice', case
                             when pay.billing_invoice_id is not null then coalesce(
                               (select nullif(btrim(i.invoice_number), '') from optyker_billing_invoices i where i.id = pay.billing_invoice_id),
                               'richiesta')
                             when pay.invoice_requested then 'richiesta' end,
                'items', (select left(string_agg(nullif(btrim(l->>'title'), ''), ' · '), 200)
                            from optyker_pos_sales s
                            cross join lateral jsonb_array_elements(
                              case when jsonb_typeof(s.data->'lines') = 'array' then s.data->'lines' else '[]'::jsonb end) l
                           where s.id = pay.sale_id),
                'note', nullif(concat_ws(' · ', nullif(btrim(pay.note), ''), nullif(btrim(pay.data->>'mixed_payment_note'), '')), '')
              ) order by pay.created_at), '[]'::jsonb)
         from pay
         left join optyker_clients c on c.id = pay.client_id
        where pay.d between p_from and p_to
          and exists (select 1 from pt t where t.id = pay.id)
    ) end
  ) into v_out;

  return v_out;
end $$;

revoke all on function public.optyker_prima_nota(date, date, boolean) from public, anon, authenticated;
grant execute on function public.optyker_prima_nota(date, date, boolean) to service_role;
