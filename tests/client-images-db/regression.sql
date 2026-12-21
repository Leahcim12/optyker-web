-- Galleria immagini: prove sulla migrazione 20261221114735_client_images con dati sintetici (valide anche dopo la
-- migrazione dei video e file, che per nota ed eliminazione risponde «Voce non trovata per questo cliente.»).
-- Ogni chiamata è una transazione a sé, come in produzione; ogni controllo fallito interrompe lo script
-- (psql -v ON_ERROR_STOP=1).
\set ON_ERROR_STOP 1
set client_min_messages = warning;

create or replace function pg_temp.check(ok boolean, what text) returns text language plpgsql as $$
begin
  if ok is not true then raise exception 'FALLITO: %', what; end if;
  return 'ok · ' || what;
end $$;
create or replace function pg_temp.api(action text, payload jsonb) returns jsonb language sql as $$
  select public.optyker_client_images_api('Test Operatore', 'password-di-prova', action, payload)
$$;
create or replace function pg_temp.b64(b bytea) returns text language sql immutable as $$
  select replace(encode(b, 'base64'), E'\n', '')
$$;
create or replace function pg_temp.jpeg(n integer) returns bytea language sql as $$
  select '\xffd8ffe000104a464946'::bytea || decode(repeat('a5', n), 'hex')
$$;

\set c1 '11111111-1111-4111-8111-111111111111'
\set c2 '22222222-2222-4222-8222-222222222222'
\set c3 '33333333-3333-4333-8333-333333333333'

-- Accesso ------------------------------------------------------------------------------------------------
select pg_temp.check((r ->> 'ok')::boolean = false and (r ->> 'auth')::boolean = false, 'password errata rifiutata')
  from (select public.optyker_client_images_api('Test Operatore', 'sbagliata', 'list',
                 jsonb_build_object('client_id', :'c1')) r) x;
select pg_temp.check(failed_login_count = 1, 'tentativo errato contato come al login')
  from public.optyker_operator_profiles where username = 'Test Operatore';
select pg_temp.check((r ->> 'ok')::boolean and (r -> 'data' ->> 'total')::int = 0 and r -> 'data' -> 'items' = '[]'::jsonb,
                     'galleria vuota per un cliente senza immagini')
  from (select pg_temp.api('list', jsonb_build_object('client_id', :'c1')) r) x;
select pg_temp.check(failed_login_count = 0, 'accesso riuscito azzera i tentativi')
  from public.optyker_operator_profiles where username = 'Test Operatore';
select pg_temp.check(r ->> 'error' = 'Apri prima il cliente.', 'cliente obbligatorio')
  from (select pg_temp.api('list', '{}'::jsonb) r) x;
select pg_temp.check(r ->> 'error' = 'Apri prima il cliente.', 'dati della richiesta non oggetto')
  from (select pg_temp.api('list', '[1,2]'::jsonb) r) x;
select pg_temp.check(r ->> 'error' = 'Apri prima il cliente.', 'cliente inesistente')
  from (select pg_temp.api('list', '{"client_id":"99999999-9999-4999-8999-999999999999"}'::jsonb) r) x;
select pg_temp.check(r ->> 'error' = 'Apri prima il cliente.', 'identificativo del cliente non valido')
  from (select pg_temp.api('list', jsonb_build_object('client_id', 'x''); drop table public.optyker_clients; --')) r) x;
select pg_temp.check(r ->> 'error' = 'Azione non riconosciuta.', 'azione sconosciuta')
  from (select pg_temp.api('delete_all', jsonb_build_object('client_id', :'c1')) r) x;

-- Caricamento -------------------------------------------------------------------------------------------
select r -> 'data' ->> 'id' as img1, r as up1
  from (select pg_temp.api('upload', jsonb_build_object(
          'client_id', :'c1',
          'data_base64', 'data:image/jpeg;base64,' || pg_temp.b64(pg_temp.jpeg(2000)),
          'thumb_base64', pg_temp.b64(pg_temp.jpeg(100)),
          'file_name', 'C:\foto\IMG_0001.HEIC',
          'note', E'  Topografia\tOD \n prima   dell''applicazione  ',
          'width', 2560, 'height', '1920')) r) x \gset
select pg_temp.check((:'up1'::jsonb ->> 'ok')::boolean, 'JPEG caricato');
select pg_temp.check(mime_type = 'image/jpeg' and size_bytes = 2010 and width = 2560 and height = 1920
                     and file_name = 'C_foto_IMG_0001.jpg' and note = 'Topografia OD prima dell''applicazione'
                     and created_by = 'Test Operatore' and removed_at is null,
                     'metadati puliti: formato dai byte, nome senza percorso, nota su una riga, operatore')
  from public.optyker_client_images where id = :'img1';
select pg_temp.check(:'up1'::jsonb -> 'data' ->> 'thumb_base64' = pg_temp.b64(pg_temp.jpeg(100))
                     and not (:'up1'::jsonb -> 'data' ? 'data_base64'), 'risposta con miniatura e senza immagine intera');
select pg_temp.check(content = pg_temp.jpeg(2000) and thumb = pg_temp.jpeg(100), 'byte salvati senza alterazioni')
  from public.optyker_client_image_files where image_id = :'img1';

select r -> 'data' ->> 'id' as img2
  from (select pg_temp.api('upload', jsonb_build_object(
          'client_id', :'c1',
          'data_base64', pg_temp.b64('\x89504e470d0a1a0a0000000d49484452'::bytea),
          'thumb_base64', pg_temp.b64(pg_temp.jpeg(50)),
          'width', -5, 'height', 'abc')) r) x \gset
select pg_temp.check(mime_type = 'image/png' and file_name = 'Immagine.png' and width is null and height is null and note = '',
                     'PNG senza nome: nome predefinito, dimensioni non valide ignorate')
  from public.optyker_client_images where id = :'img2';

select r -> 'data' ->> 'id' as img3
  from (select pg_temp.api('upload', jsonb_build_object(
          'client_id', :'c1',
          'data_base64', pg_temp.b64('\x524946460000000057454250565038'::bytea),
          'thumb_base64', pg_temp.b64(pg_temp.jpeg(50)),
          'file_name', 'occhiale scelto.webp', 'width', 30000)) r) x \gset
select pg_temp.check(mime_type = 'image/webp' and file_name = 'occhiale scelto.webp' and width is null, 'WebP riconosciuto')
  from public.optyker_client_images where id = :'img3';

select pg_temp.check(r ->> 'error' = 'Formato non supportato: carica una foto JPG, PNG o WebP.', 'PDF rifiutato')
  from (select pg_temp.api('upload', jsonb_build_object('client_id', :'c1',
          'data_base64', pg_temp.b64('%PDF-1.7 sintetico'::bytea), 'thumb_base64', pg_temp.b64(pg_temp.jpeg(10)))) r) x;
select pg_temp.check(r ->> 'error' = 'Immagine vuota o non leggibile.', 'base64 non valido rifiutato')
  from (select pg_temp.api('upload', jsonb_build_object('client_id', :'c1',
          'data_base64', '***non base64***', 'thumb_base64', pg_temp.b64(pg_temp.jpeg(10)))) r) x;
select pg_temp.check(r ->> 'error' = 'Immagine vuota o non leggibile.', 'immagine mancante rifiutata')
  from (select pg_temp.api('upload', jsonb_build_object('client_id', :'c1', 'thumb_base64', pg_temp.b64(pg_temp.jpeg(10)))) r) x;
select pg_temp.check(r ->> 'error' = 'Immagine troppo grande: massimo 5 MB.', 'oltre 5 MB rifiutata')
  from (select pg_temp.api('upload', jsonb_build_object('client_id', :'c1',
          'data_base64', pg_temp.b64(pg_temp.jpeg(5242880)), 'thumb_base64', pg_temp.b64(pg_temp.jpeg(10)))) r) x;
select pg_temp.check(r ->> 'error' = 'Anteprima dell''immagine non valida: riprova.', 'miniatura mancante rifiutata')
  from (select pg_temp.api('upload', jsonb_build_object('client_id', :'c1', 'data_base64', pg_temp.b64(pg_temp.jpeg(10)))) r) x;
select pg_temp.check(r ->> 'error' = 'Anteprima dell''immagine non valida: riprova.', 'miniatura troppo grande rifiutata')
  from (select pg_temp.api('upload', jsonb_build_object('client_id', :'c1',
          'data_base64', pg_temp.b64(pg_temp.jpeg(10)), 'thumb_base64', pg_temp.b64(pg_temp.jpeg(307200)))) r) x;
select pg_temp.check(r ->> 'error' = 'Anteprima dell''immagine non valida: riprova.', 'miniatura non immagine rifiutata')
  from (select pg_temp.api('upload', jsonb_build_object('client_id', :'c1',
          'data_base64', pg_temp.b64(pg_temp.jpeg(10)), 'thumb_base64', pg_temp.b64('%PDF'::bytea))) r) x;
select pg_temp.check(count(*) = 3, 'nessuna riga creata dai caricamenti rifiutati')
  from public.optyker_client_images where client_id = :'c1';

-- Elenco e lettura -------------------------------------------------------------------------------------
select pg_temp.check((r -> 'data' ->> 'total')::int = 3 and jsonb_array_length(r -> 'data' -> 'items') = 3
                     and r -> 'data' -> 'items' -> 0 ->> 'id' = :'img3' and r -> 'data' -> 'items' -> 2 ->> 'id' = :'img1'
                     and r -> 'data' -> 'items' -> 2 ? 'thumb_base64' and not (r -> 'data' -> 'items' -> 2 ? 'data_base64'),
                     'elenco dal più recente, con miniature e senza file interi')
  from (select pg_temp.api('list', jsonb_build_object('client_id', :'c1')) r) x;
select pg_temp.check((r -> 'data' ->> 'total')::int = 3 and jsonb_array_length(r -> 'data' -> 'items') = 1
                     and r -> 'data' -> 'items' -> 0 ->> 'id' = :'img1' and (r -> 'data' ->> 'limit')::int = 2,
                     'elenco a pagine (limit e offset)')
  from (select pg_temp.api('list', jsonb_build_object('client_id', :'c1', 'limit', 2, 'offset', 2)) r) x;
select pg_temp.check((r -> 'data' ->> 'limit')::int = 60 and (r -> 'data' ->> 'offset')::int = 0, 'pagina predefinita se i valori non sono validi')
  from (select pg_temp.api('list', jsonb_build_object('client_id', :'c1', 'limit', 0, 'offset', -4)) r) x;
select pg_temp.check((r -> 'data' ->> 'total')::int = 0, 'le immagini di un cliente non compaiono negli altri')
  from (select pg_temp.api('list', jsonb_build_object('client_id', :'c2')) r) x;
select pg_temp.check(r -> 'data' ->> 'data_base64' = pg_temp.b64(pg_temp.jpeg(2000)) and r -> 'data' ->> 'note' = 'Topografia OD prima dell''applicazione',
                     'immagine intera letta per il cliente giusto')
  from (select pg_temp.api('get', jsonb_build_object('client_id', :'c1', 'id', :'img1')) r) x;
select pg_temp.check(r ->> 'error' = 'Immagine non trovata per questo cliente.', 'lettura bloccata con un altro cliente')
  from (select pg_temp.api('get', jsonb_build_object('client_id', :'c2', 'id', :'img1')) r) x;
select pg_temp.check(r ->> 'error' = 'Immagine non trovata per questo cliente.', 'immagine senza identificativo')
  from (select pg_temp.api('get', jsonb_build_object('client_id', :'c1')) r) x;

-- Nota ------------------------------------------------------------------------------------------------
select pg_temp.check((r ->> 'ok')::boolean and char_length(r -> 'data' ->> 'note') = 300 and r -> 'data' ->> 'updated_by' = 'Test Operatore',
                     'nota aggiornata, al massimo 300 caratteri')
  from (select public.optyker_client_images_api('test operatore', 'password-di-prova', 'update',
          jsonb_build_object('client_id', :'c1', 'id', :'img2', 'note', repeat('x', 400))) r) x;
select pg_temp.check(r ->> 'error' in ('Immagine non trovata per questo cliente.', 'Voce non trovata per questo cliente.'), 'nota bloccata con un altro cliente')
  from (select pg_temp.api('update', jsonb_build_object('client_id', :'c2', 'id', :'img2', 'note', 'no')) r) x;

-- Eliminazione ---------------------------------------------------------------------------------------
select pg_temp.check(r ->> 'error' = 'Conferma esplicita richiesta.', 'eliminazione senza conferma rifiutata')
  from (select pg_temp.api('remove', jsonb_build_object('client_id', :'c1', 'id', :'img2')) r) x;
select pg_temp.check(r ->> 'error' in ('Immagine non trovata per questo cliente.', 'Voce non trovata per questo cliente.'), 'eliminazione bloccata con un altro cliente')
  from (select pg_temp.api('remove', jsonb_build_object('client_id', :'c2', 'id', :'img2', 'confirm', true)) r) x;
select pg_temp.check((r ->> 'ok')::boolean and r -> 'data' ->> 'id' = :'img2', 'immagine eliminata con conferma')
  from (select pg_temp.api('remove', jsonb_build_object('client_id', :'c1', 'id', :'img2', 'confirm', true)) r) x;
select pg_temp.check((r -> 'data' ->> 'total')::int = 2 and not (r -> 'data' -> 'items' @> jsonb_build_array(jsonb_build_object('id', :'img2'))),
                     'immagine eliminata fuori dalla galleria')
  from (select pg_temp.api('list', jsonb_build_object('client_id', :'c1')) r) x;
select pg_temp.check(r ->> 'error' = 'Immagine non trovata per questo cliente.', 'immagine eliminata non più leggibile')
  from (select pg_temp.api('get', jsonb_build_object('client_id', :'c1', 'id', :'img2')) r) x;
select pg_temp.check(r ->> 'error' in ('Immagine non trovata per questo cliente.', 'Voce non trovata per questo cliente.'), 'immagine eliminata non più modificabile')
  from (select pg_temp.api('update', jsonb_build_object('client_id', :'c1', 'id', :'img2', 'note', 'x')) r) x;
select pg_temp.check(i.removed_at is not null and i.removed_by = 'Test Operatore' and f.content is not null,
                     'copia di recupero conservata con chi l''ha eliminata')
  from public.optyker_client_images i join public.optyker_client_image_files f on f.image_id = i.id where i.id = :'img2';

-- Permessi ---------------------------------------------------------------------------------------------
set role anon;
do $$ begin
  perform 1 from public.optyker_client_images limit 1;
  raise exception 'FALLITO: anon legge la tabella delle immagini';
exception when insufficient_privilege then null;
end $$;
do $$ begin
  perform 1 from public.optyker_client_image_files limit 1;
  raise exception 'FALLITO: anon legge i file delle immagini';
exception when insufficient_privilege then null;
end $$;
do $$ begin
  perform optyker_private.client_image_json(gen_random_uuid(), true);
  raise exception 'FALLITO: anon usa le funzioni interne';
exception when insufficient_privilege then null;
end $$;
select pg_temp.check((public.optyker_client_images_api('Test Operatore', 'password-di-prova', 'list',
                       jsonb_build_object('client_id', '11111111-1111-4111-8111-111111111111')) -> 'data' ->> 'total')::int = 2,
                     'anon usa solo l''API, con le credenziali');
reset role;

-- Blocco dopo 5 tentativi errati ---------------------------------------------------------------------------
select count(*) from (
  select public.optyker_client_images_api('Secondo Operatore', 'sbagliata', 'list', jsonb_build_object('client_id', :'c1'))
    from generate_series(1, 5)) x;
select pg_temp.check(r ->> 'error' like 'Troppi tentativi%' and (r ->> 'auth')::boolean = false, 'operatore bloccato dopo 5 tentativi errati')
  from (select public.optyker_client_images_api('Secondo Operatore', 'altra-password', 'list',
          jsonb_build_object('client_id', :'c1')) r) x;

-- Limite di 1000 immagini per cliente ---------------------------------------------------------------------
with ins as (
  insert into public.optyker_client_images (client_id, mime_type, size_bytes, file_name)
  select :'c2'::uuid, 'image/jpeg', 3, 'x.jpg' from generate_series(1, 1000)
  returning id)
insert into public.optyker_client_image_files (image_id, content, thumb)
select id, '\xffd8ff'::bytea, '\xffd8ff'::bytea from ins;
select pg_temp.check(r ->> 'error' like 'Questo cliente ha già 1000 immagini%' or r ->> 'error' like 'Questo cliente ha già 1000 voci%', 'oltre 1000 immagini per cliente rifiutate')
  from (select pg_temp.api('upload', jsonb_build_object('client_id', :'c2',
          'data_base64', pg_temp.b64(pg_temp.jpeg(10)), 'thumb_base64', pg_temp.b64(pg_temp.jpeg(10)))) r) x;
update public.optyker_client_images set removed_at = now(), removed_by = 'prova'
 where id = (select id from public.optyker_client_images where client_id = :'c2' limit 1);
select pg_temp.check((r ->> 'ok')::boolean, 'dopo un''eliminazione si carica di nuovo')
  from (select pg_temp.api('upload', jsonb_build_object('client_id', :'c2',
          'data_base64', pg_temp.b64(pg_temp.jpeg(10)), 'thumb_base64', pg_temp.b64(pg_temp.jpeg(10)))) r) x;

-- Cliente eliminato: via anche le sue immagini ----------------------------------------------------------
select pg_temp.check((r ->> 'ok')::boolean, 'immagine del cliente da eliminare')
  from (select pg_temp.api('upload', jsonb_build_object('client_id', :'c3',
          'data_base64', pg_temp.b64(pg_temp.jpeg(10)), 'thumb_base64', pg_temp.b64(pg_temp.jpeg(10)))) r) x;
delete from public.optyker_clients where id = :'c3';
select pg_temp.check(not exists (select 1 from public.optyker_client_images where client_id = :'c3')
                     and (select count(*) from public.optyker_client_image_files f
                           where not exists (select 1 from public.optyker_client_images i where i.id = f.image_id)) = 0,
                     'immagini e file eliminati con il cliente');

select 'Galleria immagini: tutte le prove superate';
