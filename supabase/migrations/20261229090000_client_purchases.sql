-- Clienti › Ordini: storico degli acquisti in negozio (vendite registrate dal carrello della Cassa, comprese quelle
-- importate dal vecchio gestionale) e voci che sono adesso nel carrello del cliente.
--
-- Sola lettura: nessuna vendita, pagamento, scontrino o carrello viene modificato. Accesso con le credenziali
-- dell'operatore come le altre API Optyker (optyker_staff_login_internal: blocco dopo 5 tentativi errati).
-- Restano fuori le vendite unite a un'altra (status merged) e quelle tolte dalla cronologia della Cassa
-- (optyker_pos_history_visibility). Le vendite annullate ci sono, ma non entrano nei totali.
create or replace function public.optyker_client_purchases_api(
  p_username text,
  p_password text,
  p_client_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_login jsonb;
  v_sales jsonb;
  v_cart jsonb;
  v_totals jsonb;
begin
  v_login := public.optyker_staff_login_internal(p_username, p_password);
  if coalesce((v_login ->> 'ok')::boolean, false) is not true then
    return jsonb_build_object('ok', false, 'auth', false, 'error', coalesce(v_login ->> 'error', 'Operatore non autorizzato'));
  end if;
  if p_client_id is null or not exists (select 1 from public.optyker_clients c where c.id = p_client_id) then
    return jsonb_build_object('ok', false, 'error', 'Apri prima il cliente.');
  end if;

  with visible as (
    select s.*, s.status = 'cancelled' as voided
      from public.optyker_pos_sales s
     where s.client_id = p_client_id
       and s.status <> 'merged'
       and not exists (select 1 from public.optyker_pos_history_visibility h
                        where h.sale_id = s.id and h.hidden_at is not null)
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', v.id,
           'date', v.created_at,
           'name', coalesce(v.shopify_order_name, ''),
           'operator', coalesce(v.operator_username, ''),
           'voided', v.voided,
           'legacy', coalesce(v.data ->> 'source', '') = 'focus_bludata',
           'delivered_at', v.delivered_at,
           'total', coalesce(v.total, 0),
           'discount', coalesce(v.discount_total, 0),
           'paid', coalesce(v.paid_amount, 0),
           'due', coalesce(v.due_amount, 0),
           'method', coalesce(v.payment_method, ''),
           'receipts', (select coalesce(jsonb_agg(j.document_number order by j.created_at), '[]'::jsonb)
                          from public.optyker_fiscal_jobs j
                         where j.sale_id = v.id and j.operation = 'sale' and j.state = 'completed'
                           and j.document_number is not null),
           'payments', (select coalesce(jsonb_agg(jsonb_build_object(
                                 'date', p.created_at, 'stage', p.payment_stage, 'method', p.payment_method, 'amount', p.amount)
                                 order by p.created_at), '[]'::jsonb)
                          from public.optyker_pos_payments p
                         where p.sale_id = v.id and p.amount <> 0),
           'items', case
             when exists (select 1 from public.optyker_pos_sale_items i where i.sale_id = v.id) then
               (select jsonb_agg(jsonb_build_object(
                         'title', i.title, 'variant', i.variant_title, 'quantity', i.quantity,
                         'unit_price', i.unit_price, 'total', i.total) order by i.created_at, i.id)
                  from public.optyker_pos_sale_items i where i.sale_id = v.id)
             else jsonb_build_array(jsonb_build_object(
                    'title', coalesce(nullif(btrim(v.data ->> 'description'), ''),
                                      nullif(btrim(v.data ->> 'legacy_supply_type'), ''), 'Acquisto'),
                    'variant', '', 'quantity', 1, 'unit_price', v.total, 'total', v.total))
           end) order by v.created_at desc, v.id desc), '[]'::jsonb),
         jsonb_build_object(
           'count', count(*) filter (where not v.voided),
           'total', coalesce(sum(v.total) filter (where not v.voided), 0),
           'due', coalesce(sum(v.due_amount) filter (where not v.voided), 0))
    into v_sales, v_totals
    from visible v;

  -- Carrello di adesso: la voce resta lì fino alla consegna, quindi può essere già pagata (o avere un acconto).
  select coalesce(jsonb_agg(jsonb_build_object(
           'title', coalesce(x.item ->> 'title', ''),
           'variant', coalesce(x.item ->> 'variant_title', ''),
           'quantity', coalesce(x.item -> 'quantity', '1'::jsonb),
           'unit_price', case when jsonb_typeof(x.item -> 'unit_price_override') = 'number'
                              then x.item -> 'unit_price_override' else coalesce(x.item -> 'price', '0'::jsonb) end,
           'state', (select case when s.due_amount > 0 then 'deposit' else 'paid' end
                       from public.optyker_pos_sale_items i
                       join public.optyker_pos_sales s on s.id = i.sale_id
                      where s.client_id = p_client_id
                        and i.shopify_variant_id = x.item ->> 'variant_id'
                        and coalesce(i.shopify_variant_id, '') <> ''
                        and s.status not in ('cancelled', 'merged')
                        and s.delivered_at is null
                      order by s.created_at desc limit 1)) order by x.n), '[]'::jsonb)
    into v_cart
    from public.optyker_client_carts c
    cross join lateral jsonb_array_elements(case when jsonb_typeof(c.items) = 'array' then c.items else '[]'::jsonb end)
      with ordinality as x(item, n)
   where c.client_id = p_client_id;

  return jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'client_id', p_client_id, 'totals', v_totals, 'sales', v_sales, 'cart', v_cart));
end
$$;

revoke all on function public.optyker_client_purchases_api(text, text, uuid) from public;
grant execute on function public.optyker_client_purchases_api(text, text, uuid) to anon, authenticated, service_role;
