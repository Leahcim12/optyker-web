-- Cassa 20261207: una chiusura senza risposta dal PC cassa non blocca più la cassa.
-- Caso del 05/12/2026: il PC cassa ha preso la chiusura delle 19:43 ed è stato spento prima di
-- rispondere. Il comando è rimasto «claimed», l'operazione «pending» per sempre: nessuna apertura,
-- nessuna chiusura e, con il blocco stampa del 23/11, nessuno scontrino il giorno dopo.
-- Ora «Verifica esito» trasforma il comando senza risposta in «da verificare» (Sì/No sulla Z stampata)
-- e un comando mai preso dal PC in «scaduto». Non viene mai inviato nulla alla RCH.
-- Cambia solo optyker_cash_session_finish (base: 20261011091406, uguale alla produzione).

create or replace function public.optyker_cash_session_finish(p_request_id uuid) returns jsonb
language plpgsql set search_path='' as $$
declare op public.optyker_cash_session_operations;cmd public.optyker_rch_remote_commands;old public.optyker_cash_closures;result public.optyker_cash_closures;
 v jsonb;totals jsonb;session_totals jsonb;inp jsonb;report jsonb;t timestamptz;new_command uuid;expected numeric;oc numeric;oq numeric;manual_printed boolean;
begin
 perform pg_advisory_xact_lock(hashtextextended('optyker-cash-sessions-main',0));
 select * into op from public.optyker_cash_session_operations where id=p_request_id for update;
 if not found then raise exception 'Operazione cassa non trovata';end if;
 if op.state<>'pending' then return jsonb_build_object('operation_id',op.id,'state',op.state,'error',op.error,'data',public.optyker_cash_session_state(op.business_date));end if;
 if op.kind<>'close' then raise exception 'Operazione non valida';end if;
 if op.command_id is not null then
  select * into cmd from public.optyker_rch_remote_commands where id=op.command_id;
  -- OPTYKER_CASH_STALE_COMMAND_20261207: a command nobody answers no longer keeps the cash register
  -- «in corso» for ever (PC cassa switched off or connector stopped during the closure). Nothing is
  -- ever resent. A queued command the PC never took is expired: it never reached the RCH. A command
  -- the PC took without answering becomes uncertain, so the operator checks the printed Z on the RCH
  -- (optyker_cash_session_resolve). It is dated when the PC took it, so a Z confirmed later counts
  -- for the day it was really printed. Margin: five minutes after the claim (slowest Z so far: 67 s).
  if cmd.state='queued' and cmd.expires_at<=now() then
   -- Alias c: «result» is also a variable of this function.
   update public.optyker_rch_remote_commands c set state='expired',error=coalesce(nullif(c.error,''),'Il PC cassa non ha preso il comando in tempo: nessuna chiusura RCH eseguita, puoi ripeterla.'),updated_at=clock_timestamp()
    where c.id=cmd.id and c.state='queued';
   select * into cmd from public.optyker_rch_remote_commands where id=op.command_id;
  elsif cmd.state='claimed' and clock_timestamp()>greatest(coalesce(cmd.expires_at,cmd.requested_at),coalesce(cmd.claimed_at,cmd.requested_at)+interval '5 minutes') then
   update public.optyker_rch_remote_commands c set state='completed',completed_at=coalesce(c.claimed_at,c.requested_at),
    error='Il PC cassa non ha risposto al comando: esito da verificare sulla RCH, nessuna ripetizione automatica.',
    result=coalesce(c.result,'{}'::jsonb)||jsonb_build_object('ok',false,'state','uncertain','error','Il PC cassa non ha risposto al comando: esito da verificare sulla RCH, nessuna ripetizione automatica.',
     'staleClaim',jsonb_build_object('detected_at',clock_timestamp(),'claimed_at',c.claimed_at,'expires_at',c.expires_at,'source','optyker_cash_session_finish')),
    updated_at=clock_timestamp()
    where c.id=cmd.id and c.state='claimed';
   select * into cmd from public.optyker_rch_remote_commands where id=op.command_id;
  end if;
  manual_printed:=coalesce(cmd.kind='daily_closure',false) and coalesce((cmd.result#>>'{manualVerification,executed}')='true',false);
  if cmd.state in ('failed','expired') then
   update public.optyker_cash_session_operations set state='failed',error=coalesce(nullif(cmd.error,''),'Comando RCH non eseguito') where id=op.id;
   return jsonb_build_object('operation_id',op.id,'state','failed','error',coalesce(nullif(cmd.error,''),'Comando RCH non eseguito'));
  end if;
  if cmd.state<>'completed' then return jsonb_build_object('operation_id',op.id,'state','pending');end if;
  if not manual_printed and (cmd.result->>'state'='uncertain' or coalesce((cmd.result->>'ok')::boolean,false) is not true) then
   update public.optyker_cash_session_operations set state='attention',error='Esito RCH non confermato: nessuna ripetizione automatica. Verifica il registratore.' where id=op.id;
   return jsonb_build_object('operation_id',op.id,'state','attention','error','Esito RCH non confermato: non ripetere il comando.');
  end if;
  if cmd.kind='restore_reg' then
   if (cmd.result->>'mode') is distinct from 'REG' then raise exception 'Ritorno REG non confermato';end if;
   if op.business_date<>(now() at time zone 'Europe/Rome')::date then
    update public.optyker_cash_session_operations set state='failed',error='Giornata cambiata: chiusura fiscale non inviata.' where id=op.id;
    return jsonb_build_object('operation_id',op.id,'state','failed','error','Giornata cambiata: chiusura fiscale non inviata.');
   end if;
   insert into public.optyker_rch_remote_commands(kind,serial,state,requested_by,expires_at,payload) values('daily_closure','72IV6003831','queued',op.operator_username,clock_timestamp()+interval '120 seconds',jsonb_build_object('business_date',op.business_date,'cash_session_request',op.id,'source','cash_repeat_sessions')) returning id into new_command;
   update public.optyker_cash_session_operations set command_id=new_command,snapshot=snapshot||jsonb_build_object('restore_command_id',cmd.id) where id=op.id;
   return jsonb_build_object('operation_id',op.id,'state','pending');
  end if;
  if cmd.kind<>'daily_closure' or ((cmd.result->>'dailyClosureExecuted') is distinct from 'true' and not manual_printed) then raise exception 'Chiusura fiscale non confermata';end if;
 end if;
 select * into old from public.optyker_cash_closures where register_code='main' and business_date=op.business_date for update;
 if coalesce(old.closed_at::text,'')<>coalesce(op.snapshot->>'previous_closed_at','') then
  update public.optyker_cash_session_operations set state='attention',error='Una chiusura precedente è cambiata: riepilogo da verificare, nessun reinvio.' where id=op.id;
  return jsonb_build_object('operation_id',op.id,'state','attention','error','Riepilogo modificato da un altro accesso. Nessun reinvio.');
 end if;
 v:=op.snapshot->'preview';totals:=v#>'{session,daily_totals}';session_totals:=v#>'{session,totals}';inp:=op.input;t:=clock_timestamp();
 oc:=coalesce((v#>>'{session,opening,opening_cash}')::numeric,0);oq:=coalesce((v#>>'{session,opening,opening_checks}')::numeric,0);expected:=(v#>>'{session,cash_expected}')::numeric;
 report:=session_totals||jsonb_build_object('sequence_no',op.sequence_no,'closed_at',t,'operator_username',op.operator_username,'opening_cash',oc,'opening_checks',oq,'cash_expected',expected,'cash_counted',inp->'cash_counted','checks_counted',inp->'checks_counted','cash_difference',(inp->>'cash_counted')::numeric-expected,'next_opening_cash',(inp->>'cash_counted')::numeric-(inp->>'bank_deposit_cash')::numeric-(inp->>'safe_deposit_cash')::numeric,'next_opening_checks',(inp->>'checks_counted')::numeric-(inp->>'bank_deposit_checks')::numeric-(inp->>'safe_deposit_checks')::numeric,'fiscal_closure',coalesce((inp->>'fiscal')::boolean,false),'command_id',op.command_id)
   ||case when coalesce(manual_printed,false) then jsonb_build_object('fiscal_confirmation','manual','manual_verification',cmd.result->'manualVerification') else '{}'::jsonb end;
 if old.id is not null then
  insert into public.optyker_cash_session_operations(id,business_date,kind,state,sequence_no,operator_username,legacy_key,snapshot,created_at,completed_at)
  select gen_random_uuid(),op.business_date,'legacy_close','completed',1,old.operator_username,'legacy:'||old.id,jsonb_build_object('closure',to_jsonb(old),'preserved_original',true),old.closed_at,old.closed_at
  where not exists(select 1 from public.optyker_cash_session_operations where business_date=op.business_date and kind in ('close','legacy_close') and state='completed');
 end if;
 insert into public.optyker_cash_closures(register_code,business_date,operator_username,opening_cash,opening_checks,cash_expected,cash_counted,checks_counted,cash_difference,card_total,bank_total,other_total,total_collected,payments_count,sales_count,pending_total,pending_count,turnover_total,receipts_total,receipts_count,invoice_payments_total,bank_deposit_cash,bank_deposit_checks,safe_deposit_cash,safe_deposit_checks,next_opening_cash,next_opening_checks,notes,snapshot,closed_at)
 values('main',op.business_date,op.operator_username,coalesce(old.opening_cash,oc),coalesce(old.opening_checks,oq),expected,(inp->>'cash_counted')::numeric,(inp->>'checks_counted')::numeric,coalesce(old.cash_difference,0)+(inp->>'cash_counted')::numeric-expected,
 (totals->>'card_total')::numeric,(totals->>'bank_total')::numeric,(totals->>'other_total')::numeric,(totals->>'total_collected')::numeric,(totals->>'payments_count')::int,(totals->>'sales_count')::int,(totals->>'pending_total')::numeric,(totals->>'pending_count')::int,(totals->>'turnover_total')::numeric,(totals->>'receipts_total')::numeric,(totals->>'receipts_count')::int,(totals->>'invoice_payments_total')::numeric,
 coalesce(old.bank_deposit_cash,0)+(inp->>'bank_deposit_cash')::numeric,coalesce(old.bank_deposit_checks,0)+(inp->>'bank_deposit_checks')::numeric,coalesce(old.safe_deposit_cash,0)+(inp->>'safe_deposit_cash')::numeric,coalesce(old.safe_deposit_checks,0)+(inp->>'safe_deposit_checks')::numeric,(report->>'next_opening_cash')::numeric,(report->>'next_opening_checks')::numeric,inp->>'notes',jsonb_build_object('cumulative',totals,'session',report,'request_id',op.id,'cutoff',op.created_at),t)
 on conflict(register_code,business_date) do update set operator_username=excluded.operator_username,cash_expected=excluded.cash_expected,cash_counted=excluded.cash_counted,checks_counted=excluded.checks_counted,cash_difference=excluded.cash_difference,card_total=excluded.card_total,bank_total=excluded.bank_total,other_total=excluded.other_total,total_collected=excluded.total_collected,payments_count=excluded.payments_count,sales_count=excluded.sales_count,pending_total=excluded.pending_total,pending_count=excluded.pending_count,turnover_total=excluded.turnover_total,receipts_total=excluded.receipts_total,receipts_count=excluded.receipts_count,invoice_payments_total=excluded.invoice_payments_total,bank_deposit_cash=excluded.bank_deposit_cash,bank_deposit_checks=excluded.bank_deposit_checks,safe_deposit_cash=excluded.safe_deposit_cash,safe_deposit_checks=excluded.safe_deposit_checks,next_opening_cash=excluded.next_opening_cash,next_opening_checks=excluded.next_opening_checks,notes=excluded.notes,snapshot=excluded.snapshot,closed_at=excluded.closed_at returning * into result;
 update public.optyker_cash_session_operations set state='completed',completed_at=t,snapshot=snapshot||jsonb_build_object('closure',report,'daily_summary',to_jsonb(result)) where id=op.id;
 return jsonb_build_object('operation_id',op.id,'state','completed','data',public.optyker_cash_session_state(op.business_date));
end;$$;

revoke all on function public.optyker_cash_session_finish(uuid) from public,anon,authenticated;
grant execute on function public.optyker_cash_session_finish(uuid) to service_role;
