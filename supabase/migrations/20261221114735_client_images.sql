-- Clienti › Immagini: galleria di immagini del cliente (foto, referti, topografie, fondo oculare…).
--
-- La pagina riduce ogni foto prima di inviarla (lato lungo al massimo 2560 px, JPEG, senza i dati EXIF come la
-- posizione GPS) e prepara la miniatura (400 px). Qui si controllano il formato reale (primi byte), le dimensioni
-- e il cliente. I file stanno in una tabella separata, mai letta dagli elenchi: tutto passa da una sola RPC,
-- optyker_client_images_api, con le credenziali dell'operatore come le altre API Optyker
-- (optyker_staff_login_internal: blocco dopo 5 tentativi errati). Niente Storage e niente Edge Function.
-- «Elimina» toglie l'immagine dalla galleria; il file resta come copia di recupero (removed_at, removed_by).
-- Con il cliente si eliminano anche le sue immagini (come schede e consensi).

create table if not exists public.optyker_client_images (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.optyker_clients(id) on delete cascade,
  note text not null default '',
  file_name text not null default '',
  mime_type text not null,
  width integer,
  height integer,
  size_bytes integer not null,
  created_at timestamptz not null default now(),
  created_by text not null default '',
  updated_at timestamptz,
  updated_by text,
  removed_at timestamptz,
  removed_by text,
  constraint optyker_client_images_mime_check check (mime_type in ('image/jpeg', 'image/png', 'image/webp')),
  constraint optyker_client_images_note_check check (char_length(note) <= 300),
  constraint optyker_client_images_name_check check (char_length(file_name) <= 160),
  constraint optyker_client_images_size_check check (size_bytes between 1 and 5242880),
  constraint optyker_client_images_dims_check check ((width is null or width between 1 and 20000)
                                                     and (height is null or height between 1 and 20000))
);
comment on table public.optyker_client_images is
  'Galleria immagini del cliente (metadati). Il file è in optyker_client_image_files; accesso solo tramite optyker_client_images_api.';

create index if not exists optyker_client_images_client_idx
  on public.optyker_client_images (client_id, created_at desc, id desc)
  where removed_at is null;

create table if not exists public.optyker_client_image_files (
  image_id uuid primary key references public.optyker_client_images(id) on delete cascade,
  content bytea not null,
  thumb bytea not null
);
-- JPEG, PNG e WebP sono già compressi: nessun tentativo di compressione in TOAST.
alter table public.optyker_client_image_files alter column content set storage external;
alter table public.optyker_client_image_files alter column thumb set storage external;
comment on table public.optyker_client_image_files is
  'File delle immagini dei clienti (immagine ridotta e miniatura). Mai letta dagli elenchi.';

alter table public.optyker_client_images enable row level security;
alter table public.optyker_client_image_files enable row level security;
revoke all on table public.optyker_client_images from public, anon, authenticated;
revoke all on table public.optyker_client_image_files from public, anon, authenticated;
grant select, insert, update, delete on table public.optyker_client_images to service_role;
grant select, insert, update, delete on table public.optyker_client_image_files to service_role;

-- Base64 (anche con il prefisso data:…;base64,) in byte; null se non è base64 valido.
create or replace function optyker_private.client_image_bytes(p text)
returns bytea language plpgsql immutable set search_path = pg_catalog as $$
begin
  if p is null or btrim(p) = '' then
    return null;
  end if;
  return decode(regexp_replace(p, '^data:[^,]*,', ''), 'base64');
exception when others then
  return null;
end $$;

-- Formato reale dai primi byte: JPEG, PNG o WebP; null per tutto il resto (PDF, HEIC, testo…).
create or replace function optyker_private.client_image_mime(p bytea)
returns text language sql immutable set search_path = pg_catalog as $$
  select case
    when octet_length(p) >= 3 and substring(p from 1 for 3) = '\xffd8ff'::bytea then 'image/jpeg'
    when octet_length(p) >= 8 and substring(p from 1 for 8) = '\x89504e470d0a1a0a'::bytea then 'image/png'
    when octet_length(p) >= 12 and substring(p from 1 for 4) = '\x52494646'::bytea
         and substring(p from 9 for 4) = '\x57454250'::bytea then 'image/webp'
  end
$$;

-- Testo di una riga (nota, nome del file): niente caratteri di controllo, spazi compattati, lunghezza massima.
create or replace function optyker_private.client_image_text(p text, p_max integer)
returns text language sql immutable set search_path = pg_catalog as $$
  select left(btrim(regexp_replace(regexp_replace(coalesce(p, ''), '[[:cntrl:]]+', ' ', 'g'), '\s+', ' ', 'g')), p_max)
$$;

-- Numero intero tra p_min e p_max (dimensioni, pagina dell'elenco); null se mancante o non valido.
create or replace function optyker_private.client_image_int(p jsonb, p_min integer, p_max integer)
returns integer language plpgsql immutable set search_path = pg_catalog as $$
declare
  v numeric;
begin
  if p is null or jsonb_typeof(p) not in ('number', 'string') then
    return null;
  end if;
  v := (p #>> '{}')::numeric;
  if v is null or v <> trunc(v) or v < p_min or v > p_max then
    return null;
  end if;
  return v::integer;
exception when others then
  return null;
end $$;

-- Una voce della galleria per la pagina, con la miniatura (base64) se richiesta; mai il file intero.
create or replace function optyker_private.client_image_json(p_id uuid, p_thumb boolean)
returns jsonb language sql stable set search_path = public, pg_temp as $$
  select jsonb_build_object(
           'id', i.id, 'client_id', i.client_id, 'note', i.note, 'file_name', i.file_name,
           'mime_type', i.mime_type, 'width', i.width, 'height', i.height, 'size_bytes', i.size_bytes,
           'created_at', i.created_at, 'created_by', i.created_by,
           'updated_at', i.updated_at, 'updated_by', i.updated_by)
         || case when p_thumb then jsonb_build_object('thumb_base64',
              (select replace(encode(f.thumb, 'base64'), E'\n', '')
                 from public.optyker_client_image_files f where f.image_id = i.id))
            else '{}'::jsonb end
    from public.optyker_client_images i
   where i.id = p_id
$$;

-- API della galleria. Azioni (sempre con client_id del cliente aperto):
--   list   {offset?, limit?}                                   → {total, offset, limit, items[] con thumb_base64}
--   get    {id}                                                → voce con data_base64 (immagine intera)
--   upload {data_base64, thumb_base64, file_name?, note?, width?, height?} → voce con thumb_base64
--   update {id, note}                                          → voce aggiornata
--   remove {id, confirm: true}                                 → {id}; l'immagine resta come copia di recupero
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
  v_bytes bytea;
  v_thumb bytea;
  v_mime text;
  v_name text;
  v_limit integer;
  v_offset integer;
  v_total integer;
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
      v_limit := coalesce(optyker_private.client_image_int(v_payload -> 'limit', 1, 120), 60);
      v_offset := coalesce(optyker_private.client_image_int(v_payload -> 'offset', 0, 100000), 0);
      select count(*) into v_total
        from public.optyker_client_images i
       where i.client_id = v_client and i.removed_at is null;
      select coalesce(jsonb_agg(optyker_private.client_image_json(x.id, true) order by x.created_at desc, x.id desc), '[]'::jsonb)
        into v_items
        from (select i.id, i.created_at
                from public.optyker_client_images i
               where i.client_id = v_client and i.removed_at is null
               order by i.created_at desc, i.id desc
               limit v_limit offset v_offset) x;
      return jsonb_build_object('ok', true, 'data', jsonb_build_object(
        'total', v_total, 'offset', v_offset, 'limit', v_limit, 'items', v_items));

    elsif v_action = 'get' then
      select f.content into v_bytes
        from public.optyker_client_images i
        join public.optyker_client_image_files f on f.image_id = i.id
       where i.id = v_id and i.client_id = v_client and i.removed_at is null;
      if v_bytes is null then
        return jsonb_build_object('ok', false, 'error', 'Immagine non trovata per questo cliente.');
      end if;
      return jsonb_build_object('ok', true, 'data', optyker_private.client_image_json(v_id, false)
        || jsonb_build_object('data_base64', replace(encode(v_bytes, 'base64'), E'\n', '')));

    elsif v_action = 'upload' then
      -- Un caricamento alla volta per cliente: il limite di 1000 immagini resta esatto.
      perform pg_advisory_xact_lock(hashtextextended('optyker_client_images:' || v_client::text, 0));
      if (select count(*) from public.optyker_client_images i
           where i.client_id = v_client and i.removed_at is null) >= 1000 then
        return jsonb_build_object('ok', false, 'error',
          'Questo cliente ha già 1000 immagini: elimina quelle che non servono prima di caricarne altre.');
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
        where i.id = v_id and i.client_id = v_client and i.removed_at is null
          for update;
      if not found then
        return jsonb_build_object('ok', false, 'error', 'Immagine non trovata per questo cliente.');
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

revoke all on function optyker_private.client_image_bytes(text) from public, anon, authenticated;
revoke all on function optyker_private.client_image_mime(bytea) from public, anon, authenticated;
revoke all on function optyker_private.client_image_text(text, integer) from public, anon, authenticated;
revoke all on function optyker_private.client_image_int(jsonb, integer, integer) from public, anon, authenticated;
revoke all on function optyker_private.client_image_json(uuid, boolean) from public, anon, authenticated;
revoke all on function public.optyker_client_images_api(text, text, text, jsonb) from public;
grant execute on function public.optyker_client_images_api(text, text, text, jsonb) to anon, authenticated, service_role;
