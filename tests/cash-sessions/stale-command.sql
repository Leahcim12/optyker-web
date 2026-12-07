\set ON_ERROR_STOP on
-- Synthetic data only. Runs after schema.sql, the cash session migrations, the print gate and
-- 20261207084212_cash_session_stale_command.sql.
-- Case of 05/12/2026: the PC cassa took the evening closure and was switched off before answering.
-- The closure stayed «in corso» for ever: no opening, no closure, no RCH printing the next day.
begin;
do $$
declare d date:=(now() at time zone 'Europe/Rome')::date;m jsonb;r jsonb;p jsonb;g jsonb;op uuid;cmd uuid;n int;
begin
 insert into fixture_day_flows values(d,100,40,60,2) on conflict(day) do update set total=excluded.total,cash=excluded.cash,card=excluded.card,n=excluded.n;
 insert into optyker_rch_connectors(active,serial,last_seen_at,last_status,connector_version) values(true,'72IV6003831',clock_timestamp(),'{"ok":true,"mode":"REG","idleState":"0","busy":0,"paperEnd":0,"coverOpen":0,"errorCode":0,"printerError":0}','2.2-daily-closure');
 m:=optyker_cash_session_state(d);
 r:=optyker_cash_session_change(gen_random_uuid(),d,'open','TEST',m#>>'{session,token}','{"opening_cash":70,"opening_checks":0,"notes":"fixture"}');assert r->>'state'='completed';
 p:='{"cash_counted":110,"checks_counted":0,"bank_deposit_cash":0,"bank_deposit_checks":0,"safe_deposit_cash":40,"safe_deposit_checks":0,"notes":"pc spento","fiscal":true}';

 -- 1. The PC takes the closure. While it can still be printing, nothing changes.
 m:=optyker_cash_session_state(d);op:=gen_random_uuid();
 r:=optyker_cash_session_change(op,d,'close','GIORGIA TEST',m#>>'{session,token}',p);assert r->>'state'='pending','closure queued';
 select command_id into cmd from optyker_cash_session_operations where id=op;
 update optyker_rch_remote_commands set state='claimed',claimed_at=clock_timestamp()-interval '1 minute' where id=cmd;
 r:=optyker_cash_session_finish(op);assert r->>'state'='pending','a closure taken a minute ago may still be printing';
 assert (select state from optyker_rch_remote_commands where id=cmd)='claimed','a running command is left alone';
 update optyker_rch_remote_commands set expires_at=clock_timestamp()-interval '10 seconds',claimed_at=clock_timestamp()-interval '3 minutes' where id=cmd;
 r:=optyker_cash_session_finish(op);assert r->>'state'='pending','expired but taken less than five minutes ago: still running';

 -- 2. No answer long after the PC took it: «da verificare», never resent, dated when it was taken.
 update optyker_rch_remote_commands set requested_at=clock_timestamp()-interval '2 days',expires_at=clock_timestamp()-interval '2 days'+interval '2 minutes',claimed_at=clock_timestamp()-interval '2 days'+interval '1 second' where id=cmd;
 r:=optyker_cash_session_finish(op);assert r->>'state'='attention',r::text;
 assert (select state from optyker_rch_remote_commands where id=cmd)='completed';
 assert (select result->>'state' from optyker_rch_remote_commands where id=cmd)='uncertain','outcome unknown';
 assert (select result->'staleClaim' is not null from optyker_rch_remote_commands where id=cmd),'marked as no answer';
 assert (select completed_at=claimed_at from optyker_rch_remote_commands where id=cmd),'dated when the PC took the command, not when it was noticed';
 assert (select count(*) from optyker_rch_remote_commands)=1,'nothing resent to the printer';
 m:=optyker_cash_session_state(d);
 assert m#>>'{session,pending,state}'='attention' and m#>>'{session,pending,command_outcome}'='uncertain','the cashier sees the closure to verify';
 r:=optyker_cash_session_finish(op);assert r->>'state'='attention','idempotent';
 -- A late answer of the PC cannot overwrite it: the relay completes only rows still «claimed».
 update optyker_rch_remote_commands set state='completed',result='{"ok":true}' where id=cmd and state='claimed';
 get diagnostics n=row_count;assert n=0;

 -- The opening stays available; a new closure waits for the verification.
 m:=optyker_cash_session_state(d-1);
 r:=optyker_cash_session_change(gen_random_uuid(),d-1,'open','TEST',m#>>'{session,token}','{"opening_cash":70,"opening_checks":0,"notes":"other day"}');assert r->>'state'='completed','opening allowed';
 m:=optyker_cash_session_state(d);
 begin perform optyker_cash_session_change(gen_random_uuid(),d,'close','TEST',m#>>'{session,token}',p);raise exception 'ATTENTION_NOT_BLOCKING';
 exception when others then assert sqlerrm like 'Una chiusura precedente ha un esito RCH da verificare%',sqlerrm;end;

 -- 3. The operator finds the printed Z: the summary is saved, no command sent.
 r:=optyker_cash_session_resolve(op,true,'MICHAEL TEST');assert r->>'state'='completed',r::text;
 assert (select result#>>'{manualVerification,executed}' from optyker_rch_remote_commands where id=cmd)='true';
 assert (select cash_counted from optyker_cash_closures where business_date=d)=110,'summary of the verified closure saved';
 assert (select count(*) from optyker_rch_remote_commands)=1,'resolution never sends a printer command';

 -- The verified Z counts for the day it was printed: today the RCH still needs its closure.
 g:=optyker_cash_print_gate('main',now());
 assert (g->>'last_closure_date')::date<d-1 and g->>'reason'='missing_closure' and (g->>'allowed')::boolean=false,g::text;

 -- 4. A closure the PC never took (PC off): after expiry it fails and can be repeated.
 m:=optyker_cash_session_state(d);
 r:=optyker_cash_session_change(gen_random_uuid(),d,'open','TEST',m#>>'{session,token}','{"opening_cash":70,"opening_checks":0,"notes":"reopen"}');assert r->>'state'='completed';
 m:=optyker_cash_session_state(d);op:=gen_random_uuid();
 r:=optyker_cash_session_change(op,d,'close','TEST',m#>>'{session,token}',jsonb_set(p,'{notes}','"mai presa"'));assert r->>'state'='pending','next fiscal closure allowed after the verification';
 select command_id into cmd from optyker_cash_session_operations where id=op;
 r:=optyker_cash_session_finish(op);assert r->>'state'='pending','queued, waiting for the PC';
 update optyker_rch_remote_commands set expires_at=clock_timestamp()-interval '1 second' where id=cmd;
 r:=optyker_cash_session_finish(op);assert r->>'state'='failed',r::text;
 assert r->>'error' like 'Il PC cassa non ha preso il comando%',r->>'error';
 assert (select state from optyker_rch_remote_commands where id=cmd)='expired';
 m:=optyker_cash_session_state(d);assert m#>'{session,pending}' is null or jsonb_typeof(m#>'{session,pending}')='null','nothing left in progress';
 r:=optyker_cash_session_change(gen_random_uuid(),d,'close','TEST',m#>>'{session,token}',jsonb_set(p,'{notes}','"retry"'));assert r->>'state'='pending','retry allowed: the expired command never reached the RCH';

 assert not has_function_privilege('anon','public.optyker_cash_session_finish(uuid)','EXECUTE');
 assert not has_function_privilege('authenticated','public.optyker_cash_session_finish(uuid)','EXECUTE');
 raise notice 'PASS stale command: running closure untouched, no answer -> da verificare (dated at the claim), never taken -> expired, no printer command';
end;$$;
rollback;
