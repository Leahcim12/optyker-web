-- Clienti › Galleria: i video che il browser non sa riprodurre (AVI dei dispositivi, WMV, MPG…) si vedono in Optyker.
--
-- La pagina prepara una volta sola una versione per la visione (MP4 H.264) e la salva accanto all'originale
-- nell'archivio privato «optyker-client-media» (<cliente>/<id>.play.mp4): da lì in poi il video si apre subito, su
-- ogni dispositivo. L'originale resta com'è e si scarica con «Scarica».

alter table public.optyker_client_images
  add column if not exists play_path text,
  add column if not exists play_size integer;

alter table public.optyker_client_images drop constraint if exists optyker_client_images_play_check;
alter table public.optyker_client_images
  add constraint optyker_client_images_play_check check (
    play_path is null or (kind = 'video' and play_size between 1 and 52428800));

create unique index if not exists optyker_client_images_play_path_idx
  on public.optyker_client_images (play_path) where play_path is not null;

-- Una voce della galleria per la pagina, con la miniatura (base64) se richiesta; mai il file intero.
create or replace function optyker_private.client_image_json(p_id uuid, p_thumb boolean)
returns jsonb language sql stable set search_path = public, pg_temp as $$
  select jsonb_build_object(
           'id', i.id, 'client_id', i.client_id, 'kind', i.kind, 'note', i.note, 'file_name', i.file_name,
           'mime_type', i.mime_type, 'width', i.width, 'height', i.height, 'size_bytes', i.size_bytes,
           'duration_seconds', i.duration_seconds, 'play_ready', i.play_path is not null,
           'created_at', i.created_at, 'created_by', i.created_by,
           'updated_at', i.updated_at, 'updated_by', i.updated_by)
         || case when p_thumb then jsonb_build_object('thumb_base64',
              (select replace(encode(f.thumb, 'base64'), E'\n', '')
                 from public.optyker_client_image_files f where f.image_id = i.id and f.thumb is not null))
            else '{}'::jsonb end
    from public.optyker_client_images i
   where i.id = p_id
$$;

-- Video e file (solo service_role, cioè la funzione optyker-client-media). Azioni (sempre con client_id):
--   prepare {kind: video|file, file_name, mime_type, size_bytes, note?, width?, height?, duration?, thumb_base64?}
--           → {item, storage_path, stale_paths}: voce «in caricamento»; la funzione firma l'invio all'archivio
--   finish  {id} → la voce diventa visibile se il file è davvero nell'archivio (dimensione e tipo controllati)
--   open    {id} → {storage_path, file_name, mime_type, kind}: la funzione firma gli indirizzi per vedere e scaricare
--   abort   {id} → {storage_path}: invio non riuscito, la voce «in caricamento» sparisce
--   prepare_play {id} → {play_path}: la funzione firma l'invio della versione per la visione (MP4 preparato nella
--           pagina per i video che il browser non sa riprodurre: AVI, WMV, MPG…); il file si può sostituire
--   finish_play  {id, duration?, width?, height?, thumb_base64?} → la versione per la visione è nell'archivio (MP4, al
--           massimo 50 MB): la voce la usa; durata, dimensioni e miniatura completano quelle mancanti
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
  v_play text;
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
        'storage_path', r.storage_path, 'file_name', r.file_name, 'mime_type', r.mime_type, 'kind', r.kind,
        'play_path', r.play_path));

    elsif v_action in ('prepare_play', 'finish_play') then
      select * into r
        from public.optyker_client_images i
       where i.id = v_id and i.client_id = v_client and i.status = 'ready' and i.removed_at is null and i.kind = 'video'
         for update;
      if not found then
        return jsonb_build_object('ok', false, 'error', 'Video non trovato per questo cliente.');
      end if;
      v_play := v_client::text || '/' || r.id::text || '.play.mp4';
      if v_action = 'prepare_play' then
        return jsonb_build_object('ok', true, 'data', jsonb_build_object('play_path', v_play));
      end if;
      select o.metadata into v_meta
        from storage.objects o
       where o.bucket_id = c_bucket and o.name = v_play;
      if v_meta is null then
        return jsonb_build_object('ok', false, 'retry', true, 'error', 'La versione per la visione non è ancora arrivata nell''archivio: riprova.');
      end if;
      v_size := optyker_private.client_image_int(v_meta -> 'size', 1, 2147483647);
      v_mime := lower(btrim(coalesce(v_meta ->> 'mimetype', '')));
      if v_size is null or v_size > c_max or v_mime <> 'video/mp4' then
        update public.optyker_client_images set play_path = null, play_size = null where id = r.id and play_path = v_play;
        return jsonb_build_object('ok', false, 'delete_path', v_play,
          'error', case when v_size > c_max then 'Versione per la visione troppo grande: massimo 50 MB.'
                        else 'Versione per la visione non valida.' end);
      end if;
      update public.optyker_client_images
         set play_path = v_play,
             play_size = v_size,
             duration_seconds = coalesce(duration_seconds, optyker_private.client_image_num(v_payload -> 'duration', 0, 86400)),
             width = coalesce(width, optyker_private.client_image_int(v_payload -> 'width', 1, 20000)),
             height = coalesce(height, optyker_private.client_image_int(v_payload -> 'height', 1, 20000))
       where id = r.id;
      v_thumb := optyker_private.client_image_bytes(v_payload ->> 'thumb_base64');
      if v_thumb is not null and octet_length(v_thumb) between 1 and 307200 and optyker_private.client_image_mime(v_thumb) is not null then
        insert into public.optyker_client_image_files (image_id, content, thumb) values (r.id, null, v_thumb)
        on conflict (image_id) do update set thumb = coalesce(public.optyker_client_image_files.thumb, excluded.thumb);
      end if;
      return jsonb_build_object('ok', true, 'data', optyker_private.client_image_json(r.id, true));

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

revoke all on function optyker_private.client_image_json(uuid, boolean) from public, anon, authenticated;
revoke all on function public.optyker_client_media_api(text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.optyker_client_media_api(text, text, text, jsonb) to service_role;
