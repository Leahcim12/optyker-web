-- Clienti › Galleria: anche video e file (PDF, referti, documenti…) oltre alle immagini.
--
-- Le immagini restano come prima (ridotte nella pagina, file nel database, optyker_client_images_api).
-- Video e file vanno nell'archivio privato «optyker-client-media» dello Storage, fino a 50 MB l'uno: la funzione
-- optyker-client-media controlla l'operatore con optyker_client_media_api (solo service_role), poi dà alla pagina un
-- indirizzo firmato per inviare il file direttamente all'archivio e, a invio finito, verifica che il file ci sia
-- davvero (storage.objects). Per vederli o scaricarli dà indirizzi firmati validi un'ora. La miniatura dei video
-- (un fotogramma preparato nella pagina) resta nel database come quella delle immagini.
-- Programmi e pagine web (exe, bat, js, html, svg…) non si caricano.

insert into storage.buckets (id, name, public, file_size_limit)
values ('optyker-client-media', 'optyker-client-media', false, 52428800)
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit;

alter table public.optyker_client_images
  add column if not exists kind text not null default 'image',
  add column if not exists status text not null default 'ready',
  add column if not exists storage_path text,
  add column if not exists duration_seconds numeric(9, 2);

alter table public.optyker_client_images drop constraint if exists optyker_client_images_mime_check;
alter table public.optyker_client_images drop constraint if exists optyker_client_images_size_check;
alter table public.optyker_client_images drop constraint if exists optyker_client_images_kind_check;
alter table public.optyker_client_images drop constraint if exists optyker_client_images_status_check;
alter table public.optyker_client_images drop constraint if exists optyker_client_images_storage_check;
alter table public.optyker_client_images drop constraint if exists optyker_client_images_duration_check;
alter table public.optyker_client_images
  add constraint optyker_client_images_kind_check check (kind in ('image', 'video', 'file')),
  add constraint optyker_client_images_status_check check (status in ('pending', 'ready')),
  add constraint optyker_client_images_mime_check check (
    (kind = 'image' and mime_type in ('image/jpeg', 'image/png', 'image/webp'))
    or (kind <> 'image' and char_length(mime_type) between 3 and 120)),
  add constraint optyker_client_images_size_check check (
    size_bytes between 1 and (case when kind = 'image' then 5242880 else 52428800 end)),
  add constraint optyker_client_images_storage_check check ((kind = 'image') = (storage_path is null)),
  add constraint optyker_client_images_duration_check check (duration_seconds is null or duration_seconds between 0 and 86400);
comment on table public.optyker_client_images is
  'Galleria del cliente: immagini (file in optyker_client_image_files), video e file (archivio Storage optyker-client-media, storage_path). Accesso solo tramite optyker_client_images_api e la funzione optyker-client-media.';

create unique index if not exists optyker_client_images_storage_path_idx
  on public.optyker_client_images (storage_path) where storage_path is not null;

-- Video e file: solo la miniatura (se c'è) sta nel database.
alter table public.optyker_client_image_files alter column content drop not null;
alter table public.optyker_client_image_files alter column thumb drop not null;

-- Numero (anche decimale) tra p_min e p_max, arrotondato al centesimo; null se mancante o non valido.
create or replace function optyker_private.client_image_num(p jsonb, p_min numeric, p_max numeric)
returns numeric language plpgsql immutable set search_path = pg_catalog as $$
declare
  v numeric;
begin
  if p is null or jsonb_typeof(p) not in ('number', 'string') then
    return null;
  end if;
  v := round((p #>> '{}')::numeric, 2);
  if v is null or v < p_min or v > p_max then
    return null;
  end if;
  return v;
exception when others then
  return null;
end $$;

-- Estensioni che non si caricano: programmi, script e pagine web.
create or replace function optyker_private.client_media_blocked(p_ext text, p_mime text)
returns boolean language sql immutable set search_path = pg_catalog as $$
  select coalesce(p_ext, '') in ('exe', 'msi', 'msp', 'bat', 'cmd', 'com', 'scr', 'pif', 'cpl', 'dll', 'sys', 'drv', 'ocx',
           'vbs', 'vbe', 'js', 'jse', 'mjs', 'cjs', 'wsf', 'wsh', 'ws', 'ps1', 'psm1', 'psd1', 'sh', 'bash', 'zsh', 'csh',
           'jar', 'apk', 'aab', 'ipa', 'app', 'dmg', 'pkg', 'deb', 'rpm', 'run', 'bin', 'html', 'htm', 'xhtml', 'shtml',
           'mht', 'mhtml', 'svg', 'svgz', 'php', 'asp', 'aspx', 'jsp', 'cgi', 'pl', 'py', 'rb', 'hta', 'lnk', 'reg', 'msc',
           'gadget', 'url', 'webloc', 'desktop', 'scf', 'inf', 'chm', 'appx', 'msix', 'xbap', 'application')
      or lower(coalesce(p_mime, '')) in ('text/html', 'application/xhtml+xml', 'image/svg+xml', 'application/javascript',
           'text/javascript', 'application/x-msdownload', 'application/x-msdos-program', 'application/x-sh',
           'application/x-executable', 'application/java-archive', 'application/vnd.android.package-archive')
$$;

-- Una voce della galleria per la pagina, con la miniatura (base64) se richiesta; mai il file intero.
create or replace function optyker_private.client_image_json(p_id uuid, p_thumb boolean)
returns jsonb language sql stable set search_path = public, pg_temp as $$
  select jsonb_build_object(
           'id', i.id, 'client_id', i.client_id, 'kind', i.kind, 'note', i.note, 'file_name', i.file_name,
           'mime_type', i.mime_type, 'width', i.width, 'height', i.height, 'size_bytes', i.size_bytes,
           'duration_seconds', i.duration_seconds,
           'created_at', i.created_at, 'created_by', i.created_by,
           'updated_at', i.updated_at, 'updated_by', i.updated_by)
         || case when p_thumb then jsonb_build_object('thumb_base64',
              (select replace(encode(f.thumb, 'base64'), E'\n', '')
                 from public.optyker_client_image_files f where f.image_id = i.id and f.thumb is not null))
            else '{}'::jsonb end
    from public.optyker_client_images i
   where i.id = p_id
$$;

-- API della galleria per la pagina (anon, con le credenziali dell'operatore). Azioni (sempre con client_id):
--   list   {kind?, offset?, limit?}  → {total, counts, offset, limit, items[] con thumb_base64}; solo voci pronte
--   get    {id}                      → immagine intera (data_base64); video e file passano da optyker-client-media
--   upload {data_base64, thumb_base64, file_name?, note?, width?, height?} → nuova immagine
--   update {id, note}                → voce aggiornata (immagini, video e file)
--   remove {id, confirm: true}       → {id}; resta come copia di recupero
create or replace function public.optyker_client_images_api(
  p_username text,
  p_password text,
  p_action text,
  p_payload jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, optyker_private, pg_temp
as $$
declare
  c_uuid constant text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
  v_payload jsonb := case when jsonb_typeof(p_payload) = 'object' then p_payload else '{}'::jsonb end;
  v_action text := lower(btrim(coalesce(p_action, '')));
  v_login jsonb;
  v_user text;
  v_client uuid;
  v_id uuid;
  v_kind text;
  v_bytes bytea;
  v_thumb bytea;
  v_mime text;
  v_name text;
  v_limit integer;
  v_offset integer;
  v_total integer;
  v_counts jsonb;
  v_items jsonb;
begin
  v_login := public.optyker_staff_login_internal(p_username, p_password);
  if coalesce((v_login ->> 'ok')::boolean, false) is not true then
    return jsonb_build_object('ok', false, 'auth', false, 'error', coalesce(v_login ->> 'error', 'Operatore non autorizzato'));
  end if;
  v_user := coalesce(nullif(btrim(v_login ->> 'username'), ''), upper(btrim(coalesce(p_username, ''))));

  begin
    if coalesce(v_payload ->> 'client_id', '') ~ c_uuid then
      v_client := (v_payload ->> 'client_id')::uuid;
    end if;
    if v_client is null or not exists (select 1 from public.optyker_clients c where c.id = v_client) then
      return jsonb_build_object('ok', false, 'error', 'Apri prima il cliente.');
    end if;
    if coalesce(v_payload ->> 'id', '') ~ c_uuid then
      v_id := (v_payload ->> 'id')::uuid;
    end if;

    if v_action = 'list' then
      v_kind := lower(btrim(coalesce(v_payload ->> 'kind', '')));
      if v_kind not in ('image', 'video', 'file') then
        v_kind := null;
      end if;
      v_limit := coalesce(optyker_private.client_image_int(v_payload -> 'limit', 1, 120), 60);
      v_offset := coalesce(optyker_private.client_image_int(v_payload -> 'offset', 0, 100000), 0);
      select coalesce(jsonb_object_agg(x.kind, x.n), '{}'::jsonb) into v_counts
        from (select i.kind, count(*) as n
                from public.optyker_client_images i
               where i.client_id = v_client and i.removed_at is null and i.status = 'ready'
               group by i.kind) x;
      v_total := case when v_kind is null
                      then (select coalesce(sum(value::int), 0) from jsonb_each_text(v_counts))
                      else coalesce((v_counts ->> v_kind)::int, 0) end;
      select coalesce(jsonb_agg(optyker_private.client_image_json(x.id, true) order by x.created_at desc, x.id desc), '[]'::jsonb)
        into v_items
        from (select i.id, i.created_at
                from public.optyker_client_images i
               where i.client_id = v_client and i.removed_at is null and i.status = 'ready'
                 and (v_kind is null or i.kind = v_kind)
               order by i.created_at desc, i.id desc
               limit v_limit offset v_offset) x;
      return jsonb_build_object('ok', true, 'data', jsonb_build_object(
        'total', v_total, 'counts', v_counts, 'kind', v_kind, 'offset', v_offset, 'limit', v_limit, 'items', v_items));

    elsif v_action = 'get' then
      select f.content into v_bytes
        from public.optyker_client_images i
        join public.optyker_client_image_files f on f.image_id = i.id
       where i.id = v_id and i.client_id = v_client and i.removed_at is null and i.status = 'ready' and i.kind = 'image';
      if v_bytes is null then
        return jsonb_build_object('ok', false, 'error', 'Immagine non trovata per questo cliente.');
      end if;
      return jsonb_build_object('ok', true, 'data', optyker_private.client_image_json(v_id, false)
        || jsonb_build_object('data_base64', replace(encode(v_bytes, 'base64'), E'\n', '')));

    elsif v_action = 'upload' then
      -- Un caricamento alla volta per cliente: il limite di 1000 voci resta esatto.
      perform pg_advisory_xact_lock(hashtextextended('optyker_client_images:' || v_client::text, 0));
      if (select count(*) from public.optyker_client_images i
           where i.client_id = v_client and i.removed_at is null) >= 1000 then
        return jsonb_build_object('ok', false, 'error',
          'Questo cliente ha già 1000 voci in galleria: elimina quelle che non servono prima di caricarne altre.');
      end if;
      v_bytes := optyker_private.client_image_bytes(v_payload ->> 'data_base64');
      if v_bytes is null or octet_length(v_bytes) = 0 then
        return jsonb_build_object('ok', false, 'error', 'Immagine vuota o non leggibile.');
      end if;
      if octet_length(v_bytes) > 5242880 then
        return jsonb_build_object('ok', false, 'error', 'Immagine troppo grande: massimo 5 MB.');
      end if;
      v_mime := optyker_private.client_image_mime(v_bytes);
      if v_mime is null then
        return jsonb_build_object('ok', false, 'error', 'Formato non supportato: carica una foto JPG, PNG o WebP.');
      end if;
      v_thumb := optyker_private.client_image_bytes(v_payload ->> 'thumb_base64');
      if v_thumb is null or octet_length(v_thumb) = 0 or octet_length(v_thumb) > 307200
         or optyker_private.client_image_mime(v_thumb) is null then
        return jsonb_build_object('ok', false, 'error', 'Anteprima dell''immagine non valida: riprova.');
      end if;
      v_name := optyker_private.client_image_text(
        regexp_replace(coalesce(v_payload ->> 'file_name', ''), '[\\/:*?"<>|]+', '_', 'g'), 120);
      v_name := btrim(regexp_replace(v_name, '\.[A-Za-z0-9]{1,5}$', ''));
      if v_name = '' then
        v_name := 'Immagine';
      end if;
      v_name := v_name || '.' || case v_mime when 'image/png' then 'png' when 'image/webp' then 'webp' else 'jpg' end;
      insert into public.optyker_client_images (client_id, note, file_name, mime_type, width, height, size_bytes, created_by)
      values (v_client,
              optyker_private.client_image_text(v_payload ->> 'note', 300),
              v_name,
              v_mime,
              optyker_private.client_image_int(v_payload -> 'width', 1, 20000),
              optyker_private.client_image_int(v_payload -> 'height', 1, 20000),
              octet_length(v_bytes),
              v_user)
      returning id into v_id;
      insert into public.optyker_client_image_files (image_id, content, thumb) values (v_id, v_bytes, v_thumb);
      return jsonb_build_object('ok', true, 'data', optyker_private.client_image_json(v_id, true));

    elsif v_action in ('update', 'remove') then
      perform 1
         from public.optyker_client_images i
        where i.id = v_id and i.client_id = v_client and i.removed_at is null and i.status = 'ready'
          for update;
      if not found then
        return jsonb_build_object('ok', false, 'error', 'Voce non trovata per questo cliente.');
      end if;
      if v_action = 'update' then
        update public.optyker_client_images
           set note = optyker_private.client_image_text(v_payload ->> 'note', 300),
               updated_at = now(),
               updated_by = v_user
         where id = v_id;
        return jsonb_build_object('ok', true, 'data', optyker_private.client_image_json(v_id, false));
      end if;
      if lower(coalesce(v_payload ->> 'confirm', '')) not in ('true', '1') then
        return jsonb_build_object('ok', false, 'error', 'Conferma esplicita richiesta.');
      end if;
      update public.optyker_client_images
         set removed_at = now(), removed_by = v_user
       where id = v_id;
      return jsonb_build_object('ok', true, 'data', jsonb_build_object('id', v_id));
    end if;

    return jsonb_build_object('ok', false, 'error', 'Azione non riconosciuta.');
  exception when others then
    return jsonb_build_object('ok', false, 'error', sqlerrm);
  end;
end
$$;

-- Video e file (solo service_role, cioè la funzione optyker-client-media). Azioni (sempre con client_id):
--   prepare {kind: video|file, file_name, mime_type, size_bytes, note?, width?, height?, duration?, thumb_base64?}
--           → {item, storage_path, stale_paths}: voce «in caricamento»; la funzione firma l'invio all'archivio
--   finish  {id} → la voce diventa visibile se il file è davvero nell'archivio (dimensione e tipo controllati)
--   open    {id} → {storage_path, file_name, mime_type, kind}: la funzione firma gli indirizzi per vedere e scaricare
--   abort   {id} → {storage_path}: invio non riuscito, la voce «in caricamento» sparisce
create or replace function public.optyker_client_media_api(
  p_username text,
  p_password text,
  p_action text,
  p_payload jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, optyker_private, pg_temp
as $$
declare
  c_uuid constant text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
  c_bucket constant text := 'optyker-client-media';
  c_max constant bigint := 52428800;
  c_video_ext constant text[] := array['mp4', 'm4v', 'mov', 'qt', 'webm', 'mkv', 'avi', '3gp', '3g2', 'mts', 'm2ts', 'wmv',
                                       'mpg', 'mpeg', 'ogv'];
  v_payload jsonb := case when jsonb_typeof(p_payload) = 'object' then p_payload else '{}'::jsonb end;
  v_action text := lower(btrim(coalesce(p_action, '')));
  v_login jsonb;
  v_user text;
  v_client uuid;
  v_id uuid;
  v_kind text;
  v_name text;
  v_ext text;
  v_mime text;
  v_size bigint;
  v_thumb bytea;
  v_path text;
  v_stale text[];
  v_meta jsonb;
  r public.optyker_client_images%rowtype;
begin
  v_login := public.optyker_staff_login_internal(p_username, p_password);
  if coalesce((v_login ->> 'ok')::boolean, false) is not true then
    return jsonb_build_object('ok', false, 'auth', false, 'error', coalesce(v_login ->> 'error', 'Operatore non autorizzato'));
  end if;
  v_user := coalesce(nullif(btrim(v_login ->> 'username'), ''), upper(btrim(coalesce(p_username, ''))));

  begin
    if coalesce(v_payload ->> 'client_id', '') ~ c_uuid then
      v_client := (v_payload ->> 'client_id')::uuid;
    end if;
    if v_client is null or not exists (select 1 from public.optyker_clients c where c.id = v_client) then
      return jsonb_build_object('ok', false, 'error', 'Apri prima il cliente.');
    end if;
    if coalesce(v_payload ->> 'id', '') ~ c_uuid then
      v_id := (v_payload ->> 'id')::uuid;
    end if;

    if v_action = 'prepare' then
      v_kind := lower(btrim(coalesce(v_payload ->> 'kind', '')));
      if v_kind not in ('video', 'file') then
        return jsonb_build_object('ok', false, 'error', 'Tipo di caricamento non valido.');
      end if;
      perform pg_advisory_xact_lock(hashtextextended('optyker_client_images:' || v_client::text, 0));
      -- Invii mai finiti da più di un giorno: via dall'elenco, e la funzione toglie i loro file dall'archivio.
      with gone as (
        delete from public.optyker_client_images i
         where i.client_id = v_client and i.status = 'pending' and i.created_at < now() - interval '1 day'
        returning i.storage_path)
      select array_agg(storage_path) into v_stale from gone;
      if (select count(*) from public.optyker_client_images i
           where i.client_id = v_client and i.removed_at is null) >= 1000 then
        return jsonb_build_object('ok', false, 'error',
          'Questo cliente ha già 1000 voci in galleria: elimina quelle che non servono prima di caricarne altre.');
      end if;
      v_size := optyker_private.client_image_int(v_payload -> 'size_bytes', 1, 2147483647);
      if v_size is null then
        return jsonb_build_object('ok', false, 'error', 'File vuoto o non leggibile.');
      end if;
      if v_size > c_max then
        return jsonb_build_object('ok', false, 'error', 'File troppo grande: massimo 50 MB.');
      end if;
      v_name := optyker_private.client_image_text(
        regexp_replace(coalesce(v_payload ->> 'file_name', ''), '[\\/:*?"<>|]+', '_', 'g'), 120);
      v_ext := lower(coalesce(substring(v_name from '\.([A-Za-z0-9]{1,8})$'), ''));
      v_mime := lower(btrim(coalesce(v_payload ->> 'mime_type', '')));
      if v_mime !~ '^[a-z0-9][a-z0-9.+-]*/[a-z0-9][a-z0-9.+-]*$' or char_length(v_mime) > 120 then
        v_mime := 'application/octet-stream';
      end if;
      if optyker_private.client_media_blocked(v_ext, v_mime) then
        return jsonb_build_object('ok', false, 'error', 'Questo tipo di file non si può caricare (programmi, script e pagine web).');
      end if;
      if v_kind = 'video' and v_mime !~ '^video/' and not (v_ext = any (c_video_ext)) then
        return jsonb_build_object('ok', false, 'error', 'Il file non sembra un video.');
      end if;
      if v_name = '' or v_name ~ '^\.' then
        v_name := case v_kind when 'video' then 'Video' else 'File' end || case when v_ext <> '' then '.' || v_ext else '' end;
      end if;
      v_thumb := optyker_private.client_image_bytes(v_payload ->> 'thumb_base64');
      if v_thumb is not null and (octet_length(v_thumb) > 307200 or optyker_private.client_image_mime(v_thumb) is null) then
        v_thumb := null;
      end if;
      v_id := gen_random_uuid();
      v_path := v_client::text || '/' || v_id::text || case when v_ext <> '' then '.' || v_ext else '' end;
      insert into public.optyker_client_images (id, client_id, kind, status, storage_path, note, file_name, mime_type,
                                                width, height, duration_seconds, size_bytes, created_by)
      values (v_id, v_client, v_kind, 'pending', v_path,
              optyker_private.client_image_text(v_payload ->> 'note', 300),
              v_name, v_mime,
              optyker_private.client_image_int(v_payload -> 'width', 1, 20000),
              optyker_private.client_image_int(v_payload -> 'height', 1, 20000),
              case when v_kind = 'video' then optyker_private.client_image_num(v_payload -> 'duration', 0, 86400) end,
              v_size, v_user);
      if v_thumb is not null then
        insert into public.optyker_client_image_files (image_id, content, thumb) values (v_id, null, v_thumb);
      end if;
      return jsonb_build_object('ok', true, 'data', jsonb_build_object(
        'item', optyker_private.client_image_json(v_id, true),
        'storage_path', v_path,
        'stale_paths', coalesce(to_jsonb(v_stale), '[]'::jsonb)));

    elsif v_action = 'finish' then
      select * into r
        from public.optyker_client_images i
       where i.id = v_id and i.client_id = v_client and i.status = 'pending' and i.removed_at is null
         for update;
      if not found then
        return jsonb_build_object('ok', false, 'error', 'Caricamento non trovato: riprova.');
      end if;
      select o.metadata into v_meta
        from storage.objects o
       where o.bucket_id = c_bucket and o.name = r.storage_path;
      if v_meta is null then
        return jsonb_build_object('ok', false, 'retry', true, 'error', 'Il file non è ancora arrivato nell''archivio: riprova.');
      end if;
      v_size := optyker_private.client_image_int(v_meta -> 'size', 1, 2147483647);
      v_mime := lower(btrim(coalesce(v_meta ->> 'mimetype', '')));
      if v_size is null or v_size > c_max or optyker_private.client_media_blocked(
           lower(coalesce(substring(r.file_name from '\.([A-Za-z0-9]{1,8})$'), '')), v_mime) then
        delete from public.optyker_client_images where id = r.id;
        return jsonb_build_object('ok', false, 'delete_path', r.storage_path,
          'error', case when v_size is null then 'File vuoto o non leggibile.'
                        when v_size > c_max then 'File troppo grande: massimo 50 MB.'
                        else 'Questo tipo di file non si può caricare (programmi, script e pagine web).' end);
      end if;
      update public.optyker_client_images
         set status = 'ready',
             size_bytes = v_size,
             mime_type = case when v_mime ~ '^[a-z0-9][a-z0-9.+-]*/[a-z0-9][a-z0-9.+-]*$' and char_length(v_mime) <= 120
                                   and v_mime <> 'application/octet-stream' then v_mime else r.mime_type end
       where id = r.id;
      return jsonb_build_object('ok', true, 'data', optyker_private.client_image_json(r.id, true));

    elsif v_action = 'open' then
      select * into r
        from public.optyker_client_images i
       where i.id = v_id and i.client_id = v_client and i.status = 'ready' and i.removed_at is null
         and i.kind in ('video', 'file');
      if not found then
        return jsonb_build_object('ok', false, 'error', 'File non trovato per questo cliente.');
      end if;
      return jsonb_build_object('ok', true, 'data', jsonb_build_object(
        'storage_path', r.storage_path, 'file_name', r.file_name, 'mime_type', r.mime_type, 'kind', r.kind));

    elsif v_action = 'abort' then
      delete from public.optyker_client_images i
       where i.id = v_id and i.client_id = v_client and i.status = 'pending'
      returning i.storage_path into v_path;
      return jsonb_build_object('ok', true, 'data', jsonb_build_object('storage_path', v_path));
    end if;

    return jsonb_build_object('ok', false, 'error', 'Azione non riconosciuta.');
  exception when others then
    return jsonb_build_object('ok', false, 'error', sqlerrm);
  end;
end
$$;

revoke all on function optyker_private.client_image_num(jsonb, numeric, numeric) from public, anon, authenticated;
revoke all on function optyker_private.client_media_blocked(text, text) from public, anon, authenticated;
revoke all on function optyker_private.client_image_json(uuid, boolean) from public, anon, authenticated;
revoke all on function public.optyker_client_images_api(text, text, text, jsonb) from public;
grant execute on function public.optyker_client_images_api(text, text, text, jsonb) to anon, authenticated, service_role;
revoke all on function public.optyker_client_media_api(text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.optyker_client_media_api(text, text, text, jsonb) to service_role;
