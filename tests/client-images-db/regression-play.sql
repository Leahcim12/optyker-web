-- Galleria: versione per la visione dei video che il browser non sa riprodurre (migrazione *_client_media_play),
-- con dati sintetici, dopo le prove di immagini, video e file. L'archivio Storage è simulato da storage.objects.
-- Ogni controllo fallito interrompe lo script (psql -v ON_ERROR_STOP=1).
\set ON_ERROR_STOP 1
set client_min_messages = warning;

create or replace function pg_temp.check(ok boolean, what text) returns text language plpgsql as $$
begin
  if ok is not true then raise exception 'FALLITO: %', what; end if;
  return 'ok · ' || what;
end $$;
create or replace function pg_temp.media(action text, payload jsonb) returns jsonb language sql as $$
  select public.optyker_client_media_api('Test Operatore', 'password-di-prova', action, payload)
$$;
create or replace function pg_temp.api(action text, payload jsonb) returns jsonb language sql as $$
  select public.optyker_client_images_api('Test Operatore', 'password-di-prova', action, payload)
$$;
create or replace function pg_temp.b64(b bytea) returns text language sql immutable as $$
  select replace(encode(b, 'base64'), E'\n', '')
$$;
create or replace function pg_temp.jpeg(n integer) returns bytea language sql as $$
  select '\xffd8ffe000104a464946'::bytea || decode(repeat('a5', n), 'hex')
$$;
create or replace function pg_temp.arrive(path text, size bigint, mime text) returns void language sql as $$
  insert into storage.objects (bucket_id, name, metadata)
  values ('optyker-client-media', path, jsonb_build_object('size', size, 'mimetype', mime, 'cacheControl', 'max-age=3600'))
  on conflict do nothing
$$;

\set c6 '66666666-6666-4666-8666-666666666666'
\set c7 '77777777-7777-4777-8777-777777777777'
insert into public.optyker_clients (id, name, surname) values (:'c6', 'Avi', 'Sintetico'), (:'c7', 'Altra', 'Sintetica');

-- Un video AVI caricato come oggi: il browser non ne ha letto durata, dimensioni né fotogramma.
select r -> 'data' -> 'item' ->> 'id' as avi, r -> 'data' ->> 'storage_path' as avi_path
  from (select pg_temp.media('prepare', jsonb_build_object('client_id', :'c6', 'kind', 'video', 'file_name', 'Lampada 09235394.avi',
          'mime_type', 'video/avi', 'size_bytes', 18769148)) r) x \gset
select pg_temp.arrive(:'avi_path', 18769148, 'video/avi');
select pg_temp.check((pg_temp.media('finish', jsonb_build_object('client_id', :'c6', 'id', :'avi')) ->> 'ok')::boolean, 'AVI caricato');
select pg_temp.check((r -> 'data' -> 'items' -> 0 ->> 'play_ready')::boolean = false and r -> 'data' -> 'items' -> 0 ->> 'duration_seconds' is null,
                     'AVI in galleria, ancora senza versione per la visione')
  from (select pg_temp.api('list', jsonb_build_object('client_id', :'c6')) r) x;
select pg_temp.check(r -> 'data' ->> 'play_path' is null, 'apertura: nessuna versione per la visione ancora')
  from (select pg_temp.media('open', jsonb_build_object('client_id', :'c6', 'id', :'avi')) r) x;

-- Preparazione: percorso fisso accanto all'originale, solo per i video pronti del cliente giusto.
select pg_temp.check((r ->> 'ok')::boolean and r -> 'data' ->> 'play_path' = :'c6' || '/' || :'avi' || '.play.mp4', 'percorso della versione per la visione')
  from (select pg_temp.media('prepare_play', jsonb_build_object('client_id', :'c6', 'id', :'avi')) r) x;
select pg_temp.check(r ->> 'error' = 'Video non trovato per questo cliente.', 'versione per la visione bloccata con un altro cliente')
  from (select pg_temp.media('prepare_play', jsonb_build_object('client_id', :'c7', 'id', :'avi')) r) x;
select r -> 'data' -> 'item' ->> 'id' as pdf, r -> 'data' ->> 'storage_path' as pdf_path
  from (select pg_temp.media('prepare', jsonb_build_object('client_id', :'c6', 'kind', 'file', 'file_name', 'referto.pdf',
          'mime_type', 'application/pdf', 'size_bytes', 2000)) r) x \gset
select pg_temp.check(r ->> 'error' = 'Video non trovato per questo cliente.', 'solo per i video (non per i file)')
  from (select pg_temp.media('prepare_play', jsonb_build_object('client_id', :'c6', 'id', :'pdf')) r) x;
select r -> 'data' -> 'item' ->> 'id' as pend
  from (select pg_temp.media('prepare', jsonb_build_object('client_id', :'c6', 'kind', 'video', 'file_name', 'in viaggio.avi',
          'mime_type', 'video/avi', 'size_bytes', 5000)) r) x \gset
select pg_temp.check(r ->> 'error' = 'Video non trovato per questo cliente.', 'solo per i video già caricati (non in caricamento)')
  from (select pg_temp.media('prepare_play', jsonb_build_object('client_id', :'c6', 'id', :'pend')) r) x;

-- Conferma: il file deve essere nell'archivio, MP4 e al massimo 50 MB.
select pg_temp.check((r ->> 'retry')::boolean and r ->> 'error' like 'La versione per la visione non è ancora arrivata%', 'conferma prima dell''invio: riprova')
  from (select pg_temp.media('finish_play', jsonb_build_object('client_id', :'c6', 'id', :'avi')) r) x;
select pg_temp.arrive(:'c6' || '/' || :'avi' || '.play.mp4', 9000, 'video/quicktime');
select pg_temp.check(r ->> 'delete_path' = :'c6' || '/' || :'avi' || '.play.mp4' and r ->> 'error' = 'Versione per la visione non valida.',
                     'versione non MP4 rifiutata e da togliere dall''archivio')
  from (select pg_temp.media('finish_play', jsonb_build_object('client_id', :'c6', 'id', :'avi')) r) x;
update storage.objects set metadata = jsonb_build_object('size', 52428801, 'mimetype', 'video/mp4')
 where name = :'c6' || '/' || :'avi' || '.play.mp4';
select pg_temp.check(r ->> 'error' = 'Versione per la visione troppo grande: massimo 50 MB.', 'versione oltre 50 MB rifiutata')
  from (select pg_temp.media('finish_play', jsonb_build_object('client_id', :'c6', 'id', :'avi')) r) x;
update storage.objects set metadata = jsonb_build_object('size', 3200000, 'mimetype', 'video/mp4')
 where name = :'c6' || '/' || :'avi' || '.play.mp4';
select r as done from (select pg_temp.media('finish_play', jsonb_build_object('client_id', :'c6', 'id', :'avi',
          'duration', 14.98, 'width', 1280, 'height', 720, 'thumb_base64', pg_temp.b64(pg_temp.jpeg(300)))) r) x \gset
select pg_temp.check((:'done'::jsonb ->> 'ok')::boolean and (:'done'::jsonb -> 'data' ->> 'play_ready')::boolean
                     and (:'done'::jsonb -> 'data' ->> 'duration_seconds')::numeric = 14.98
                     and (:'done'::jsonb -> 'data' ->> 'width')::int = 1280 and :'done'::jsonb -> 'data' ->> 'thumb_base64' <> '',
                     'versione per la visione pronta: durata, dimensioni e miniatura completate');
select pg_temp.check(play_path = :'c6' || '/' || :'avi' || '.play.mp4' and play_size = 3200000 and storage_path = :'avi_path'
                     and mime_type = 'video/avi' and size_bytes = 18769148,
                     'l''originale AVI resta com''è, accanto alla versione per la visione')
  from public.optyker_client_images where id = :'avi';
select pg_temp.check(r -> 'data' ->> 'play_path' = :'c6' || '/' || :'avi' || '.play.mp4' and r -> 'data' ->> 'storage_path' = :'avi_path',
                     'apertura: originale e versione per la visione')
  from (select pg_temp.media('open', jsonb_build_object('client_id', :'c6', 'id', :'avi')) r) x;
select pg_temp.check((r -> 'data' -> 'items' -> 0 ->> 'play_ready')::boolean and r -> 'data' -> 'items' -> 0 ? 'thumb_base64'
                     and r -> 'data' -> 'items' -> 0 ->> 'thumb_base64' <> '', 'galleria: video pronto da vedere, con la miniatura')
  from (select pg_temp.api('list', jsonb_build_object('client_id', :'c6', 'kind', 'video')) r) x;

-- Una seconda conferma non cambia ciò che il browser aveva già letto (durata, dimensioni, miniatura).
select pg_temp.check((r -> 'data' ->> 'duration_seconds')::numeric = 14.98 and (r -> 'data' ->> 'width')::int = 1280,
                     'seconda conferma: dati già presenti non sovrascritti')
  from (select pg_temp.media('finish_play', jsonb_build_object('client_id', :'c6', 'id', :'avi', 'duration', 99, 'width', 640)) r) x;

-- Versione sostituita da una non valida: la voce smette di usarla.
update storage.objects set metadata = jsonb_build_object('size', 3200000, 'mimetype', 'application/octet-stream')
 where name = :'c6' || '/' || :'avi' || '.play.mp4';
select pg_temp.check(r ->> 'delete_path' is not null, 'versione sostituita non valida rifiutata')
  from (select pg_temp.media('finish_play', jsonb_build_object('client_id', :'c6', 'id', :'avi')) r) x;
select pg_temp.check(play_path is null and play_size is null, 'la voce non punta a una versione tolta')
  from public.optyker_client_images where id = :'avi';

-- Permessi e vincoli.
select pg_temp.check(not has_function_privilege('anon', 'public.optyker_client_media_api(text,text,text,jsonb)', 'execute'),
                     'versione per la visione solo dalla funzione del server');
do $$ declare c text; begin
  insert into public.optyker_client_images (client_id, kind, mime_type, size_bytes, file_name, play_path, play_size)
  values ('77777777-7777-4777-8777-777777777777', 'image', 'image/jpeg', 10, 'x.jpg', 'x.play.mp4', 10);
  raise exception 'FALLITO: versione per la visione accettata su un''immagine';
exception when check_violation then
  get stacked diagnostics c = constraint_name;
  if c <> 'optyker_client_images_play_check' then raise exception 'FALLITO: vincolo inatteso %', c; end if;
end $$;
select 'ok · versione per la visione solo sui video';

select 'Galleria versione per la visione: tutte le prove superate';
