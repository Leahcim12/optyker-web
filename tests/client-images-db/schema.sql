-- Galleria immagini: schema minimo per provare la migrazione su un PostgreSQL vuoto, con soli dati sintetici.
-- optyker_staff_login_internal è la stessa funzione del database (blocco dopo 5 tentativi errati).
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin; end if;
end $$;

create schema if not exists extensions;
create extension if not exists pgcrypto schema extensions;
create schema if not exists optyker_private;
-- Archivio Storage ridotto all'essenziale: elenco degli archivi e dei file con i loro metadati.
create schema if not exists storage;
create table if not exists storage.buckets (
  id text primary key, name text not null, public boolean not null default false,
  file_size_limit bigint, allowed_mime_types text[], created_at timestamptz default now(), updated_at timestamptz default now());
create table if not exists storage.objects (
  id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets(id), name text not null,
  metadata jsonb, created_at timestamptz default now(), unique (bucket_id, name));
grant usage on schema public to anon, authenticated, service_role;

create table public.optyker_clients (
  id uuid primary key default gen_random_uuid(),
  name text not null default '',
  surname text not null default ''
);

create table public.optyker_operator_profiles (
  username text primary key,
  password_hash text,
  locked_until timestamptz,
  failed_login_count integer not null default 0,
  updated_at timestamptz not null default now()
);

CREATE OR REPLACE FUNCTION public.optyker_staff_login_internal(p_username text, p_password text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
declare
  v_user text := upper(regexp_replace(trim(coalesce(p_username,'')), '\\s+', ' ', 'g'));
  v_display_user text;
  v_hash text;
  v_locked timestamptz;
  v_failed integer;
begin
  select username,password_hash,locked_until,failed_login_count
  into v_display_user,v_hash,v_locked,v_failed
  from public.optyker_operator_profiles
  where upper(username)=v_user
  for update;

  if not found then
    return jsonb_build_object('ok',false,'error','Credenziali non valide');
  end if;
  if coalesce(v_hash,'')='' then
    return jsonb_build_object('ok',false,'needs_password',true,'error','Password da configurare');
  end if;
  if v_locked is not null and v_locked>now() then
    return jsonb_build_object('ok',false,'error','Troppi tentativi. Riprova più tardi');
  end if;

  if extensions.crypt(coalesce(p_password,''),v_hash)=v_hash then
    update public.optyker_operator_profiles
       set failed_login_count=0,locked_until=null,updated_at=now()
     where upper(username)=v_user;
    return jsonb_build_object('ok',true,'username',v_display_user);
  end if;

  v_failed:=coalesce(v_failed,0)+1;
  update public.optyker_operator_profiles
     set failed_login_count=v_failed,
         locked_until=case when v_failed>=5 then now()+interval '10 minutes' else null end,
         updated_at=now()
   where upper(username)=v_user;

  return jsonb_build_object('ok',false,'error',
    case when v_failed>=5 then 'Troppi tentativi. Accesso bloccato per 10 minuti'
         else 'Credenziali non valide' end);
end;
$function$;

insert into public.optyker_operator_profiles (username, password_hash)
values ('Test Operatore', extensions.crypt('password-di-prova', extensions.gen_salt('bf', 4))),
       ('Secondo Operatore', extensions.crypt('altra-password', extensions.gen_salt('bf', 4)));

insert into public.optyker_clients (id, name, surname) values
  ('11111111-1111-4111-8111-111111111111', 'Cliente', 'Sintetico'),
  ('22222222-2222-4222-8222-222222222222', 'Altro', 'Sintetico'),
  ('33333333-3333-4333-8333-333333333333', 'Da eliminare', 'Sintetico');
