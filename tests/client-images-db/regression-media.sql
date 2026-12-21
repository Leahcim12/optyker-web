-- Galleria: video e file (migrazione *_client_media) con dati sintetici, dopo le prove delle immagini.
-- L'archivio Storage è simulato da storage.objects: «caricare» un file qui vuol dire inserirne la riga.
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
$$;

\set c1 '11111111-1111-4111-8111-111111111111'
\set c4 '44444444-4444-4444-8444-444444444444'
\set c5 '55555555-5555-4555-8555-555555555555'
insert into public.optyker_clients (id, name, surname) values (:'c4', 'Video', 'Sintetico'), (:'c5', 'Altro', 'Sintetico');

-- Archivio e immagini già presenti --------------------------------------------------------------------------
select pg_temp.check(public = false and file_size_limit = 52428800, 'archivio privato da 50 MB')
  from storage.buckets where id = 'optyker-client-media';
select pg_temp.check((r -> 'data' ->> 'total')::int = 2 and r -> 'data' -> 'counts' = '{"image": 2}'::jsonb
                     and r -> 'data' -> 'items' -> 0 ->> 'kind' = 'image' and r -> 'data' -> 'items' -> 0 ? 'thumb_base64',
                     'le immagini caricate prima restano, con il tipo «image»')
  from (select pg_temp.api('list', jsonb_build_object('client_id', :'c1')) r) x;
select pg_temp.check(not has_function_privilege('anon', 'public.optyker_client_media_api(text,text,text,jsonb)', 'execute')
                     and not has_function_privilege('authenticated', 'public.optyker_client_media_api(text,text,text,jsonb)', 'execute')
                     and has_function_privilege('service_role', 'public.optyker_client_media_api(text,text,text,jsonb)', 'execute'),
                     'video e file solo dalla funzione del server (service_role)');
select pg_temp.check((r ->> 'auth')::boolean = false, 'password errata rifiutata anche per video e file')
  from (select public.optyker_client_media_api('Test Operatore', 'sbagliata', 'prepare', jsonb_build_object('client_id', :'c4')) r) x;
select pg_temp.check(r ->> 'error' = 'Apri prima il cliente.', 'cliente obbligatorio')
  from (select pg_temp.media('prepare', jsonb_build_object('kind', 'video')) r) x;

-- Video: preparazione, invio all'archivio, conferma -----------------------------------------------------------
select r -> 'data' -> 'item' ->> 'id' as v1, r -> 'data' ->> 'storage_path' as v1path, r as prep
  from (select pg_temp.media('prepare', jsonb_build_object(
          'client_id', :'c4', 'kind', 'video', 'file_name', 'C:\clip\Lampada a fessura.MOV', 'mime_type', 'video/quicktime',
          'size_bytes', 10485760, 'duration', 12.345, 'width', 1920, 'height', 1080,
          'thumb_base64', pg_temp.b64(pg_temp.jpeg(200)), 'note', '  fluoresceina   OD ')) r) x \gset
select pg_temp.check((:'prep'::jsonb ->> 'ok')::boolean and :'v1path' = :'c4' || '/' || :'v1' || '.mov'
                     and :'prep'::jsonb -> 'data' -> 'item' ->> 'kind' = 'video'
                     and :'prep'::jsonb -> 'data' -> 'item' ->> 'file_name' = 'C_clip_Lampada a fessura.MOV'
                     and (:'prep'::jsonb -> 'data' -> 'item' ->> 'duration_seconds')::numeric = 12.35
                     and :'prep'::jsonb -> 'data' -> 'item' ->> 'note' = 'fluoresceina OD'
                     and :'prep'::jsonb -> 'data' -> 'stale_paths' = '[]'::jsonb,
                     'video preparato: percorso cliente/id.mov, nome senza cartelle, durata e nota');
select pg_temp.check(status = 'pending' and kind = 'video' and storage_path = :'v1path', 'video «in caricamento» nel database')
  from public.optyker_client_images where id = :'v1';
select pg_temp.check((r -> 'data' ->> 'total')::int = 0, 'un video in caricamento non compare in galleria')
  from (select pg_temp.api('list', jsonb_build_object('client_id', :'c4')) r) x;
select pg_temp.check((r ->> 'retry')::boolean and r ->> 'error' like 'Il file non è ancora arrivato%', 'conferma senza file nell''archivio: da ripetere')
  from (select pg_temp.media('finish', jsonb_build_object('client_id', :'c4', 'id', :'v1')) r) x;
select pg_temp.arrive(:'v1path', 10400000, 'video/quicktime');
select pg_temp.check((r ->> 'ok')::boolean and (r -> 'data' ->> 'size_bytes')::bigint = 10400000
                     and r -> 'data' ->> 'mime_type' = 'video/quicktime' and r -> 'data' ? 'thumb_base64'
                     and r -> 'data' ->> 'thumb_base64' = pg_temp.b64(pg_temp.jpeg(200)),
                     'video confermato con la dimensione vera dell''archivio e la sua miniatura')
  from (select pg_temp.media('finish', jsonb_build_object('client_id', :'c4', 'id', :'v1')) r) x;
select pg_temp.check(r ->> 'error' = 'Caricamento non trovato: riprova.', 'conferma ripetuta: già fatta')
  from (select pg_temp.media('finish', jsonb_build_object('client_id', :'c4', 'id', :'v1')) r) x;
select pg_temp.check((r -> 'data' ->> 'total')::int = 1 and r -> 'data' -> 'counts' = '{"video": 1}'::jsonb
                     and r -> 'data' -> 'items' -> 0 ->> 'kind' = 'video', 'video visibile in galleria')
  from (select pg_temp.api('list', jsonb_build_object('client_id', :'c4')) r) x;
select pg_temp.check(r ->> 'error' = 'Immagine non trovata per questo cliente.', 'un video non si legge come immagine dal database')
  from (select pg_temp.api('get', jsonb_build_object('client_id', :'c4', 'id', :'v1')) r) x;
select pg_temp.check(r -> 'data' ->> 'storage_path' = :'v1path' and r -> 'data' ->> 'kind' = 'video'
                     and r -> 'data' ->> 'file_name' = 'C_clip_Lampada a fessura.MOV', 'apertura del video per il cliente giusto')
  from (select pg_temp.media('open', jsonb_build_object('client_id', :'c4', 'id', :'v1')) r) x;
select pg_temp.check(r ->> 'error' = 'File non trovato per questo cliente.', 'apertura bloccata con un altro cliente')
  from (select pg_temp.media('open', jsonb_build_object('client_id', :'c5', 'id', :'v1')) r) x;

-- File: PDF senza miniatura, nome e tipo mancanti ---------------------------------------------------------------
select r -> 'data' -> 'item' ->> 'id' as f1, r -> 'data' ->> 'storage_path' as f1path
  from (select pg_temp.media('prepare', jsonb_build_object(
          'client_id', :'c4', 'kind', 'file', 'file_name', 'Referto oculista.pdf', 'mime_type', 'application/pdf',
          'size_bytes', 300000, 'duration', 99, 'thumb_base64', '%%% non base64')) r) x \gset
select pg_temp.arrive(:'f1path', 299999, 'application/pdf');
select pg_temp.check((r ->> 'ok')::boolean and r -> 'data' ->> 'kind' = 'file' and r -> 'data' -> 'thumb_base64' = 'null'::jsonb
                     and (r -> 'data' ->> 'size_bytes')::int = 299999 and r -> 'data' -> 'duration_seconds' = 'null'::jsonb,
                     'PDF caricato senza miniatura (quella non valida è ignorata) e senza durata')
  from (select pg_temp.media('finish', jsonb_build_object('client_id', :'c4', 'id', :'f1')) r) x;
select r -> 'data' -> 'item' ->> 'id' as f2, r -> 'data' ->> 'storage_path' as f2path, r -> 'data' -> 'item' as f2item
  from (select pg_temp.media('prepare', jsonb_build_object('client_id', :'c4', 'kind', 'file', 'file_name', '',
          'mime_type', '', 'size_bytes', '1234')) r) x \gset
select pg_temp.check(:'f2item'::jsonb ->> 'file_name' = 'File' and :'f2item'::jsonb ->> 'mime_type' = 'application/octet-stream'
                     and :'f2path' = :'c4' || '/' || :'f2', 'file senza nome né tipo: «File», tipo generico, percorso senza estensione');
select pg_temp.arrive(:'f2path', 1234, 'application/octet-stream');
select pg_temp.check((r ->> 'ok')::boolean and r -> 'data' ->> 'mime_type' = 'application/octet-stream', 'tipo generico conservato')
  from (select pg_temp.media('finish', jsonb_build_object('client_id', :'c4', 'id', :'f2')) r) x;
select pg_temp.check((r -> 'data' ->> 'total')::int = 3 and r -> 'data' -> 'counts' = '{"file": 2, "video": 1}'::jsonb, 'conteggi per tipo')
  from (select pg_temp.api('list', jsonb_build_object('client_id', :'c4')) r) x;
select pg_temp.check((r -> 'data' ->> 'total')::int = 2 and r -> 'data' ->> 'kind' = 'file'
                     and jsonb_array_length(r -> 'data' -> 'items') = 2
                     and r -> 'data' -> 'items' -> 0 ->> 'kind' = 'file', 'filtro per tipo: solo i file')
  from (select pg_temp.api('list', jsonb_build_object('client_id', :'c4', 'kind', 'file')) r) x;
select pg_temp.check((r -> 'data' ->> 'total')::int = 3 and r -> 'data' -> 'kind' = 'null'::jsonb, 'tipo sconosciuto: tutto')
  from (select pg_temp.api('list', jsonb_build_object('client_id', :'c4', 'kind', 'tutto')) r) x;

-- Rifiuti ---------------------------------------------------------------------------------------------------
select pg_temp.check(r ->> 'error' like 'Questo tipo di file non si può caricare%', 'programmi rifiutati (.exe)')
  from (select pg_temp.media('prepare', jsonb_build_object('client_id', :'c4', 'kind', 'file', 'file_name', 'setup.EXE',
          'mime_type', 'application/octet-stream', 'size_bytes', 10)) r) x;
select pg_temp.check(r ->> 'error' like 'Questo tipo di file non si può caricare%', 'pagine web rifiutate (.html)')
  from (select pg_temp.media('prepare', jsonb_build_object('client_id', :'c4', 'kind', 'file', 'file_name', 'pagina.html',
          'mime_type', 'text/html', 'size_bytes', 10)) r) x;
select pg_temp.check(r ->> 'error' like 'Questo tipo di file non si può caricare%', 'tipo html dichiarato su un .pdf rifiutato')
  from (select pg_temp.media('prepare', jsonb_build_object('client_id', :'c4', 'kind', 'file', 'file_name', 'finto.pdf',
          'mime_type', 'text/html', 'size_bytes', 10)) r) x;
select pg_temp.check(r ->> 'error' like 'Questo tipo di file non si può caricare%', 'svg rifiutato')
  from (select pg_temp.media('prepare', jsonb_build_object('client_id', :'c4', 'kind', 'file', 'file_name', 'logo.svg',
          'mime_type', 'image/svg+xml', 'size_bytes', 10)) r) x;
select pg_temp.check(r ->> 'error' = 'File troppo grande: massimo 50 MB.', 'oltre 50 MB rifiutato')
  from (select pg_temp.media('prepare', jsonb_build_object('client_id', :'c4', 'kind', 'video', 'file_name', 'lungo.mp4',
          'mime_type', 'video/mp4', 'size_bytes', 52428801)) r) x;
select pg_temp.check(r ->> 'error' = 'File vuoto o non leggibile.', 'file vuoto rifiutato')
  from (select pg_temp.media('prepare', jsonb_build_object('client_id', :'c4', 'kind', 'file', 'file_name', 'vuoto.pdf',
          'mime_type', 'application/pdf', 'size_bytes', 0)) r) x;
select pg_temp.check(r ->> 'error' = 'Il file non sembra un video.', 'un testo non passa come video')
  from (select pg_temp.media('prepare', jsonb_build_object('client_id', :'c4', 'kind', 'video', 'file_name', 'appunti.txt',
          'mime_type', 'text/plain', 'size_bytes', 10)) r) x;
select pg_temp.check((r ->> 'ok')::boolean, 'video riconosciuto dall''estensione anche senza tipo (.mts)')
  from (select pg_temp.media('prepare', jsonb_build_object('client_id', :'c4', 'kind', 'video', 'file_name', 'camera.MTS',
          'mime_type', '', 'size_bytes', 10)) r) x;
select pg_temp.check(r ->> 'error' = 'Tipo di caricamento non valido.', 'le immagini non passano dall''archivio dei file')
  from (select pg_temp.media('prepare', jsonb_build_object('client_id', :'c4', 'kind', 'image', 'file_name', 'a.jpg',
          'mime_type', 'image/jpeg', 'size_bytes', 10)) r) x;

-- Conferma con un file diverso da quello dichiarato: rifiutato e tolto dall'archivio --------------------------------
select r -> 'data' -> 'item' ->> 'id' as f3, r -> 'data' ->> 'storage_path' as f3path
  from (select pg_temp.media('prepare', jsonb_build_object('client_id', :'c4', 'kind', 'file', 'file_name', 'esame.pdf',
          'mime_type', 'application/pdf', 'size_bytes', 100)) r) x \gset
select pg_temp.arrive(:'f3path', 100, 'text/html');
select pg_temp.check((r ->> 'ok')::boolean = false and r ->> 'delete_path' = :'f3path' and r ->> 'error' like 'Questo tipo di file%',
                     'pagina web spacciata per PDF: rifiutata, da togliere dall''archivio')
  from (select pg_temp.media('finish', jsonb_build_object('client_id', :'c4', 'id', :'f3')) r) x;
select pg_temp.check(not exists (select 1 from public.optyker_client_images where id = :'f3'), 'voce rifiutata eliminata');
select r -> 'data' -> 'item' ->> 'id' as f4, r -> 'data' ->> 'storage_path' as f4path
  from (select pg_temp.media('prepare', jsonb_build_object('client_id', :'c4', 'kind', 'video', 'file_name', 'clip.mp4',
          'mime_type', 'video/mp4', 'size_bytes', 100)) r) x \gset
select pg_temp.arrive(:'f4path', 60000000, 'video/mp4');
select pg_temp.check(r ->> 'error' = 'File troppo grande: massimo 50 MB.' and r ->> 'delete_path' = :'f4path',
                     'file arrivato più grande del limite: rifiutato')
  from (select pg_temp.media('finish', jsonb_build_object('client_id', :'c4', 'id', :'f4')) r) x;

-- Invio annullato e invii mai finiti ----------------------------------------------------------------------------
select r -> 'data' -> 'item' ->> 'id' as f5, r -> 'data' ->> 'storage_path' as f5path
  from (select pg_temp.media('prepare', jsonb_build_object('client_id', :'c4', 'kind', 'file', 'file_name', 'annullato.docx',
          'mime_type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'size_bytes', 100)) r) x \gset
select pg_temp.media('abort', jsonb_build_object('client_id', :'c4', 'id', :'f5')) as ab \gset
select pg_temp.check(:'ab'::jsonb -> 'data' ->> 'storage_path' = :'f5path' and not exists (select 1 from public.optyker_client_images where id = :'f5'),
                     'invio annullato: voce tolta, percorso da liberare nell''archivio');
select pg_temp.check(r -> 'data' -> 'storage_path' = 'null'::jsonb, 'annullare due volte non fa nulla')
  from (select pg_temp.media('abort', jsonb_build_object('client_id', :'c4', 'id', :'f5')) r) x;
update public.optyker_client_images set created_at = now() - interval '2 days'
 where client_id = :'c4' and status = 'pending' and file_name = 'camera.MTS';
select pg_temp.media('prepare', jsonb_build_object('client_id', :'c4', 'kind', 'file', 'file_name', 'nuovo.pdf',
         'mime_type', 'application/pdf', 'size_bytes', 100)) as st \gset
select pg_temp.check(jsonb_array_length(:'st'::jsonb -> 'data' -> 'stale_paths') = 1
                     and :'st'::jsonb -> 'data' -> 'stale_paths' ->> 0 like :'c4' || '/%.mts'
                     and not exists (select 1 from public.optyker_client_images where file_name = 'camera.MTS'),
                     'invii mai finiti da più di un giorno: tolti, con i percorsi da liberare');

-- Nota ed eliminazione valgono anche per video e file ------------------------------------------------------------
select pg_temp.check((r ->> 'ok')::boolean and r -> 'data' ->> 'note' = 'Test di Schirmer', 'nota sul video')
  from (select pg_temp.api('update', jsonb_build_object('client_id', :'c4', 'id', :'v1', 'note', 'Test di Schirmer')) r) x;
select pg_temp.check((r ->> 'ok')::boolean, 'video eliminato con conferma')
  from (select pg_temp.api('remove', jsonb_build_object('client_id', :'c4', 'id', :'v1', 'confirm', true)) r) x;
select pg_temp.check(r ->> 'error' = 'File non trovato per questo cliente.', 'video eliminato: non si apre più')
  from (select pg_temp.media('open', jsonb_build_object('client_id', :'c4', 'id', :'v1')) r) x;
select pg_temp.check(removed_at is not null and storage_path = :'v1path', 'copia di recupero: il file resta nell''archivio')
  from public.optyker_client_images where id = :'v1';
select id as pend from public.optyker_client_images where client_id = :'c4' and status = 'pending' limit 1 \gset
select pg_temp.check(r ->> 'error' = 'Voce non trovata per questo cliente.', 'una voce in caricamento non si modifica dalla galleria')
  from (select pg_temp.api('update', jsonb_build_object('client_id', :'c4', 'id', :'pend', 'note', 'x')) r) x;

-- Le immagini funzionano come prima ------------------------------------------------------------------------------
select r -> 'data' ->> 'id' as img9
  from (select pg_temp.api('upload', jsonb_build_object('client_id', :'c4', 'data_base64', pg_temp.b64(pg_temp.jpeg(100)),
          'thumb_base64', pg_temp.b64(pg_temp.jpeg(20)), 'file_name', 'foto.jpg')) r) x \gset
select pg_temp.check(kind = 'image' and status = 'ready' and storage_path is null, 'nuova immagine: tipo «image», nel database')
  from public.optyker_client_images where id = :'img9';
select pg_temp.check(r -> 'data' ->> 'data_base64' = pg_temp.b64(pg_temp.jpeg(100)), 'immagine letta come prima')
  from (select pg_temp.api('get', jsonb_build_object('client_id', :'c4', 'id', :'img9')) r) x;
select pg_temp.check(r -> 'data' -> 'counts' = '{"file": 2, "image": 1}'::jsonb, 'conteggi aggiornati')
  from (select pg_temp.api('list', jsonb_build_object('client_id', :'c4')) r) x;

select 'Galleria video e file: tutte le prove superate';
