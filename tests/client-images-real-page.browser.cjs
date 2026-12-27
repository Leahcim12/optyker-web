/* Galleria del cliente sulla pagina reale della build (_site): Clienti › cliente › «Galleria» (immagini, video, file).
   Accesso operatore e API simulati (optyker_client_images_api, funzione optyker-client-media e archivio Storage in
   memoria, clienti sintetici): nessun cliente, file o dato reale viene letto o scritto.
   Uso: node tests/client-images-real-page.browser.cjs [_site]
   Variabili facoltative: IMAGES_ENGINE=webkit (motore di Safari), IMAGES_SCREENSHOTS (cartella per le immagini),
   CHROME_EXECUTABLE_PATH, SHOW_PAGE_ERRORS. */
const fs = require('fs'), os = require('os'), path = require('path'), zlib = require('zlib'), assert = require('node:assert/strict');
const playwright = require('playwright');

const ENGINE = process.env.IMAGES_ENGINE || 'chromium';
const SITE = path.resolve(process.argv[2] || '_site');
const SHOTS = process.env.IMAGES_SCREENSHOTS || '';
const A = 'c1111111-1111-4111-8111-111111111111', B = 'c2222222-2222-4222-8222-222222222222', C = 'c3333333-3333-4333-8333-333333333333';
const D = 'c4444444-4444-4444-8444-444444444444', E = 'c5555555-5555-4555-8555-555555555555';
const client = (id, name, surname, ref) => ({id, name, surname, phone: '3331234567', email: 'prova@example.com', reference_code: ref,
  reference_no: ref, birth: '1980-01-01', city: 'Lallio', created_at: '2026-11-01T09:00:00Z', updated_at: '2026-11-01T09:00:00Z'});
const CLIENTS = [client(A, 'MARIO', 'PROVA', '9001C'), client(B, 'LUCIA', 'ESEMPIO', '9002C'), client(C, 'ANNA', 'ARCHIVIO', '9003C'),
  client(D, 'PAOLO', 'FILMATO', '9004C'), client(E, 'GIULIA', 'LAMPADA', '9005C')];
const flat = (s) => String(s).replace(/\s+/g, ' ').trim();

/* ---------- Immagini sintetiche ---------- */
const CRC = (() => { const t = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (buf) => { let c = 0xffffffff; for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, data) {
  const len = Buffer.alloc(4), crc = Buffer.alloc(4), body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  len.writeUInt32BE(data.length); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function png(w, h, tint) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    const o = y * (w * 3 + 1);
    for (let x = 0; x < w; x++) { raw[o + 1 + x * 3] = (x * 255 / w) | 0; raw[o + 2 + x * 3] = (y * 255 / h) | 0; raw[o + 3 + x * 3] = tint; }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, {level: 1})), chunk('IEND', Buffer.alloc(0))]);
}
function jpegSize(buf) {
  if (buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  for (let i = 2; i + 9 < buf.length;) {
    if (buf[i] !== 0xff) return null;
    const m = buf[i + 1], len = buf.readUInt16BE(i + 2);
    if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return {height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7)};
    i += 2 + len;
  }
  return null;
}
const PNG_WIDE = png(3000, 2000, 160), PNG_TALL = png(900, 1350, 40), PNG_SMALL = png(640, 480, 220);
const CLIP = fs.readFileSync(path.join(__dirname, 'fixtures', 'clip-prova.webm'));
const AVI = fs.readFileSync(path.join(__dirname, 'fixtures', 'lampada-prova.avi')); // MJPEG 320×240, 2 s, come i dispositivi
// Tre pagine A4 con una scritta e un riquadro rosso; carattere non incorporato (Helvetica), come in molti referti.
const PDF = (() => {
  const objs = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[4 0 R 6 0 R 8 0 R]/Count 3>>', '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>'];
  for (let n = 1; n <= 3; n++) {
    const s = `1 0 0 rg 0 742 595 100 re f 0 g BT /F1 40 Tf 60 600 Td (Referto pagina ${n}) Tj ET`;
    objs.push(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Resources<</Font<</F1 3 0 R>>>>/Contents ${objs.length + 2} 0 R>>`, `<</Length ${s.length}>>stream\n${s}\nendstream`);
  }
  let out = '%PDF-1.4\n'; const at = [];
  objs.forEach((o, i) => { at.push(out.length); out += `${i + 1} 0 obj${o}endobj\n`; });
  const x = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + at.map((a) => String(a).padStart(10, '0') + ' 00000 n \n').join('') +
    `trailer<</Size ${objs.length + 1}/Root 1 0 R>>\nstartxref\n${x}\n%%EOF\n`;
  return Buffer.from(out);
})();
const XLSX = Buffer.concat([Buffer.from('PK\x03\x04'), Buffer.alloc(2000, 7)]);
const STORAGE = 'https://whgziwaegjzqsgcntesr.supabase.co/storage/v1';
// WebKit non mostra all'intercettazione i byte dei file dentro un FormData (solo campi, nome e tipo): l'archivio
// simulato tiene allora il file di prova con quel nome, come l'avrebbe ricevuto il server.
const SAMPLES = {'clip prova.webm': CLIP, 'referto.pdf': PDF, 'misure.xlsx': XLSX, 'Topografo 0001.avi': AVI};
const isMp4 = (b) => !!b && b.length > 12 && b.toString('latin1', 4, 8) === 'ftyp' && b.includes(Buffer.from('avc1'));
// Corpo multipart dell'invio all'archivio: il file e il suo tipo.
function multipartFile(buf, contentType) {
  const m = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType || '');
  if (!buf || !m) return null;
  const b = Buffer.from('--' + (m[1] || m[2]));
  const parts = [];
  for (let at = buf.indexOf(b); at >= 0;) { const next = buf.indexOf(b, at + b.length); if (next < 0) break; parts.push(buf.subarray(at + b.length + 2, next - 2)); at = next; }
  const fields = {};
  let file = null;
  for (const part of parts) {
    const sep = part.indexOf('\r\n\r\n'); if (sep < 0) continue;
    const head = part.subarray(0, sep).toString('utf8'), body = part.subarray(sep + 4), name = (/name="([^"]*)"/.exec(head) || [])[1];
    if (/filename=/i.test(head)) file = {body, type: ((/content-type:\s*([^\r\n]+)/i.exec(head) || [])[1] || '').trim(), name, filename: (/filename="([^"]*)"/.exec(head) || [])[1]};
    else fields[name] = body.toString('utf8');
  }
  return file && {...file, fields};
}

/* ---------- API simulata: stesse regole di optyker_client_images_api ---------- */
function fakeApi() {
  const rows = [], objects = {}, seen = {list: 0, kinds: [], get: 0, upload: [], update: [], remove: [], other: [], noBody: [],
    media: [], put: [], open: 0, putPlay: []};
  let failMediaNext = false;
  // Orari veri (oggi) per i caricamenti, giorni passati per le immagini già presenti.
  let clock = Date.now() - 3600000, past = Date.now(), n = 0, failNext = false;
  const tick = () => (clock = Math.max(clock + 1000, Date.now()));
  const item = (r, thumb) => {
    const x = {id: r.id, client_id: r.client_id, kind: r.kind || 'image', note: r.note, file_name: r.file_name, mime_type: r.mime_type || 'image/jpeg',
      width: r.width || null, height: r.height || null, size_bytes: r.size_bytes || r.content.length, duration_seconds: r.duration_seconds || null,
      play_ready: !!r.play_path,
      created_at: r.created_at, created_by: r.created_by, updated_at: r.updated_at || null, updated_by: r.updated_by || null};
    if (thumb) x.thumb_base64 = r.thumb ? r.thumb.toString('base64') : null;
    return x;
  };
  const seed = (cid, note, jpeg) => {
    const id = 'f' + String(++n).padStart(7, '0') + '-0000-4000-8000-000000000000';
    rows.push({id, client_id: cid, kind: 'image', note, file_name: 'seed.jpg', width: jpeg.width, height: jpeg.height, content: jpeg.content,
      thumb: jpeg.thumb, created_at: new Date(past -= 86400000 * 3).toISOString(), created_by: 'GIORGIA BONO'});
    return id;
  };
  // Video già nell'archivio, caricato quando il browser non ne sapeva leggere nulla (come l'AVI del cliente).
  const seedMedia = (cid, name, mime, body) => {
    const id = 's' + String(++n).padStart(7, '0') + '-0000-4000-8000-000000000000', ext = name.split('.').pop().toLowerCase();
    const row = {id, client_id: cid, kind: 'video', status: 'ready', storage_path: cid + '/' + id + '.' + ext, note: '', file_name: name,
      mime_type: mime, size_bytes: body.length, content: Buffer.alloc(0), thumb: null, created_at: new Date(past -= 86400000).toISOString(),
      created_by: 'GIORGIA BONO'};
    rows.push(row);
    objects[row.storage_path] = {body, type: mime};
    return id;
  };
  function handle(b) {
    if (failNext) { failNext = false; return {status: 404, body: {code: 'PGRST202', message: 'Could not find the function public.optyker_client_images_api'}}; }
    if (!b.p_username || !b.p_password) return {status: 200, body: {ok: false, auth: false, error: 'Credenziali non valide'}};
    const p = b.p_payload || {}, live = (cid) => rows.filter((r) => r.client_id === cid && !r.removed_at && r.status !== 'pending');
    if (!CLIENTS.some((c) => c.id === p.client_id)) return {status: 200, body: {ok: false, error: 'Apri prima il cliente.'}};
    const own = live(p.client_id).find((r) => r.id === p.id);
    switch (b.p_action) {
      case 'list': {
        seen.list++; seen.kinds.push(p.kind || '');
        const counts = {};
        for (const r of live(p.client_id)) counts[r.kind || 'image'] = (counts[r.kind || 'image'] || 0) + 1;
        const all = live(p.client_id).filter((r) => !p.kind || (r.kind || 'image') === p.kind).sort((x, y) => y.created_at.localeCompare(x.created_at));
        const off = p.offset || 0, lim = p.limit || 60;
        return {status: 200, body: {ok: true, data: {total: all.length, counts, kind: p.kind || null, offset: off, limit: lim,
          items: all.slice(off, off + lim).map((r) => item(r, true))}}};
      }
      case 'get':
        seen.get++;
        if (!own) return {status: 200, body: {ok: false, error: 'Immagine non trovata per questo cliente.'}};
        return {status: 200, body: {ok: true, data: {...item(own, false), data_base64: own.content.toString('base64')}}};
      case 'upload': {
        const content = Buffer.from(p.data_base64 || '', 'base64'), thumb = Buffer.from(p.thumb_base64 || '', 'base64');
        seen.upload.push({payload: p, content, thumb});
        if (content[0] !== 0xff || content[1] !== 0xd8) return {status: 200, body: {ok: false, error: 'Formato non supportato: carica una foto JPG, PNG o WebP.'}};
        const r = {id: 'u' + String(++n).padStart(7, '0') + '-0000-4000-8000-000000000000', client_id: p.client_id, kind: 'image', note: p.note || '',
          file_name: String(p.file_name || 'Immagine').replace(/\.[A-Za-z0-9]{1,5}$/, '') + '.jpg', width: p.width, height: p.height, content, thumb,
          created_at: new Date(tick()).toISOString(), created_by: 'MICHAEL MOLOGNI'};
        rows.push(r);
        return {status: 200, body: {ok: true, data: item(r, true)}};
      }
      case 'update':
        seen.update.push(p);
        if (!own) return {status: 200, body: {ok: false, error: 'Immagine non trovata per questo cliente.'}};
        own.note = String(p.note || '').slice(0, 300); own.updated_at = new Date(tick()).toISOString(); own.updated_by = 'MICHAEL MOLOGNI';
        return {status: 200, body: {ok: true, data: item(own, false)}};
      case 'remove':
        seen.remove.push(p);
        if (!own) return {status: 200, body: {ok: false, error: 'Immagine non trovata per questo cliente.'}};
        if (p.confirm !== true) return {status: 200, body: {ok: false, error: 'Conferma esplicita richiesta.'}};
        own.removed_at = new Date().toISOString();
        return {status: 200, body: {ok: true, data: {id: own.id}}};
      default:
        seen.other.push(b.p_action);
        return {status: 200, body: {ok: false, error: 'Azione non riconosciuta.'}};
    }
  }
  // Funzione optyker-client-media: stesse regole di optyker_client_media_api, indirizzi dell'archivio simulato.
  function media(b) {
    const p = b.payload || {};
    seen.media.push({action: b.action, payload: p, username: b.username, password: b.password});
    if (failMediaNext) { failMediaNext = false; return {status: 404, body: {code: 'NOT_FOUND', message: 'Requested function was not found'}}; }
    if (!b.username || !b.password) return {status: 401, body: {ok: false, auth: false, error: 'Credenziali non valide'}};
    if (!CLIENTS.some((c) => c.id === p.client_id)) return {status: 200, body: {ok: false, error: 'Apri prima il cliente.'}};
    const r = rows.find((x) => x.id === p.id && x.client_id === p.client_id);
    if (b.action === 'prepare') {
      if (/\.(exe|bat|js|html?|svg)$/i.test(p.file_name || '')) return {status: 200, body: {ok: false, error: 'Questo tipo di file non si può caricare (programmi, script e pagine web).'}};
      if (!(p.size_bytes > 0) || p.size_bytes > 52428800) return {status: 200, body: {ok: false, error: 'File troppo grande: massimo 50 MB.'}};
      const id = 'm' + String(++n).padStart(7, '0') + '-0000-4000-8000-000000000000', ext = ((/\.([A-Za-z0-9]{1,8})$/.exec(p.file_name || '') || [])[1] || '').toLowerCase();
      const row = {id, client_id: p.client_id, kind: p.kind, status: 'pending', storage_path: p.client_id + '/' + id + (ext ? '.' + ext : ''),
        note: '', file_name: p.file_name, mime_type: p.mime_type || 'application/octet-stream', width: p.width, height: p.height,
        duration_seconds: p.duration ? Math.round(p.duration * 100) / 100 : null, size_bytes: p.size_bytes, content: Buffer.alloc(0),
        thumb: p.thumb_base64 ? Buffer.from(p.thumb_base64, 'base64') : null, created_at: new Date(tick()).toISOString(), created_by: 'MICHAEL MOLOGNI'};
      rows.push(row);
      return {status: 200, body: {ok: true, data: {item: item(row, true), upload_url: STORAGE + '/object/upload/sign/optyker-client-media/' + row.storage_path + '?token=UP-' + id}}};
    }
    if (b.action === 'finish') {
      if (!r || r.status !== 'pending') return {status: 200, body: {ok: false, error: 'Caricamento non trovato: riprova.'}};
      const o = objects[r.storage_path];
      if (!o) return {status: 200, body: {ok: false, retry: true, error: 'Il file non è ancora arrivato nell\'archivio: riprova.'}};
      r.status = 'ready'; r.size_bytes = o.body.length || r.size_bytes;
      return {status: 200, body: {ok: true, data: item(r, true)}};
    }
    if (b.action === 'open') {
      seen.open++;
      if (!r || r.status !== 'ready' || r.removed_at) return {status: 200, body: {ok: false, error: 'File non trovato per questo cliente.'}};
      const url = STORAGE + '/object/sign/optyker-client-media/' + r.storage_path + '?token=GET-' + r.id;
      return {status: 200, body: {ok: true, data: {url, download_url: url + '&download=' + encodeURIComponent(r.file_name), expires_in: 3600,
        play_url: r.play_path ? STORAGE + '/object/sign/optyker-client-media/' + r.play_path + '?token=PLAY-' + r.id : null}}};
    }
    if (b.action === 'prepare_play' || b.action === 'finish_play') {
      if (!r || r.status !== 'ready' || r.kind !== 'video' || r.removed_at) return {status: 200, body: {ok: false, error: 'Video non trovato per questo cliente.'}};
      const play = r.client_id + '/' + r.id + '.play.mp4';
      if (b.action === 'prepare_play')
        return {status: 200, body: {ok: true, data: {play_path: play, upload_url: STORAGE + '/object/upload/sign/optyker-client-media/' + play + '?token=UPPLAY-' + r.id}}};
      const o = objects[play];
      if (!o) return {status: 200, body: {ok: false, retry: true, error: 'La versione per la visione non è ancora arrivata nell\'archivio: riprova.'}};
      if (o.type !== 'video/mp4' || (!o.body.length && !o.webkitHidden)) return {status: 200, body: {ok: false, delete_path: play, error: 'Versione per la visione non valida.'}};
      r.play_path = play; r.play_size = o.body.length;
      if (r.duration_seconds == null && p.duration) r.duration_seconds = Math.round(p.duration * 100) / 100;
      if (r.width == null && p.width) r.width = p.width;
      if (r.height == null && p.height) r.height = p.height;
      if (!r.thumb && p.thumb_base64) r.thumb = Buffer.from(p.thumb_base64, 'base64');
      return {status: 200, body: {ok: true, data: item(r, true)}};
    }
    if (b.action === 'abort') {
      const i = rows.findIndex((x) => x.id === p.id && x.status === 'pending');
      if (i >= 0) { delete objects[rows[i].storage_path]; rows.splice(i, 1); }
      return {status: 200, body: {ok: true, data: {}}};
    }
    return {status: 400, body: {ok: false, error: 'Azione non riconosciuta.'}};
  }
  return {rows, objects, seen, seed, seedMedia, handle, media, failOnce: () => { failNext = true; }, failMediaOnce: () => { failMediaNext = true; }};
}

// JPEG sintetici fatti dal browser stesso (immagine e miniatura), per le immagini già presenti nell'archivio.
async function makeJpeg(browser, w, h, hue, label) {
  const ctx = await browser.newContext(), page = await ctx.newPage();
  const out = await page.evaluate(([w, h, hue, label]) => {
    const draw = (cw, ch) => {
      const c = document.createElement('canvas'); c.width = cw; c.height = ch;
      const x = c.getContext('2d'), g = x.createRadialGradient(cw / 2, ch / 2, 10, cw / 2, ch / 2, Math.max(cw, ch) / 1.6);
      g.addColorStop(0, 'hsl(' + hue + ',80%,62%)'); g.addColorStop(1, 'hsl(' + (hue + 40) + ',70%,18%)');
      x.fillStyle = g; x.fillRect(0, 0, cw, ch);
      x.fillStyle = 'rgba(255,255,255,.85)'; x.font = 'bold ' + Math.round(ch / 9) + 'px sans-serif'; x.textAlign = 'center';
      x.fillText(label, cw / 2, ch / 2);
      return c.toDataURL('image/jpeg', 0.82).split(',')[1];
    };
    const s = Math.min(1, 400 / Math.max(w, h));
    return {content: draw(w, h), thumb: draw(Math.round(w * s), Math.round(h * s))};
  }, [w, h, hue, label]);
  await ctx.close();
  return {width: w, height: h, content: Buffer.from(out.content, 'base64'), thumb: Buffer.from(out.thumb, 'base64')};
}

async function login(page) {
  await page.goto('https://www.optyker.it/', {waitUntil: 'domcontentloaded'});
  const opts = await page.locator('#optykerLoginOperator option').evaluateAll((a) => a.map((o) => o.value).filter(Boolean));
  const op = opts.find((v) => /michael/i.test(v)) || opts[0];
  for (let i = 0; ; i++) {
    await page.selectOption('#optykerLoginOperator', ''); await page.selectOption('#optykerLoginOperator', op);
    try { await page.waitForSelector('#optykerAuthPassword', {state: 'visible', timeout: 6000}); break; } catch (e) { if (i === 3) throw e; }
  }
  await page.fill('#optykerAuthPassword', 'SYNTHETIC_PASSWORD'); await page.click('.optykerLoginButton');
  await page.waitForFunction(() => window.optykerAuthenticated === true);
  await page.waitForFunction(() => window.OPTYKER_CLIENT_IMAGES && window.OPTYKER_CLIENT_IMAGES.version === '20261227-media3');
}
async function openClient(page, id, label, touch) {
  await page.evaluate(() => window.showModule && window.showModule('clients'));
  // Barra del cliente precedente: il raccoglitore la ridisegna quando è pronto per il nuovo cliente.
  await page.evaluate(() => { const n = document.querySelector('#clientDossier .cdNav'); if (n) n.setAttribute('data-test-old', '1'); });
  const row = page.locator('#clientsPanel').getByText(label).first();
  if (touch) await row.tap(); else await row.click();
  await page.waitForFunction((cid) => window.clientCurrentId === cid, id);
  // Il raccoglitore ridisegna il nuovo cliente a partire dalle schede.
  await page.waitForFunction(() => document.getElementById('clientsPanel').dataset.cdPage === 'schede' && !document.getElementById('cdImages') &&
    !document.querySelector('#clientDossier .cdNav[data-test-old]'));
  await page.waitForSelector('#clientDossier button[data-cd-page="immagini"]', {state: 'visible'});
}
async function openImages(page, touch) {
  const b = page.locator('#clientDossier button[data-cd-page="immagini"]');
  if (touch) await b.tap(); else await b.click();
  await page.waitForSelector('#cdImages .ciGallery', {state: 'visible'});
  await page.waitForFunction(() => !document.querySelector('#cdImages .ciStatus'));
}
const tiles = (page) => page.locator('#cdImages .ciTile');
const meta = async (page) => flat(await page.locator('.ciViewer .ciVMeta span').innerText());
async function waitFull(page) { await page.waitForSelector('.ciViewer .ciVImg:not(.ciVBlur)', {state: 'visible'}); }
async function pickFiles(page, files) {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('#cdImages [data-ci-pick]')]);
  await chooser.setFiles(files);
}

(async () => {
  const html = fs.readFileSync(path.join(SITE, 'index.html'), 'utf8');
  assert.equal((html.match(/id="optykerClientImagesJs"/g) || []).length, 1, 'galleria caricata una volta');
  const src = html.match(/<script id="optykerClientImagesJs" defer src="\/(client-images\.[0-9a-f]{12}\.js)"><\/script>/);
  assert.ok(src && fs.existsSync(path.join(SITE, src[1])), 'file della galleria pubblicato con la sua impronta');
  assert.match(html, /client-dossier\.js\?v=20261221-media1/, 'raccoglitore con la sezione Galleria');
  for (const alias of ['gestionale-v2', 'gestionale-v3']) assert.equal(fs.readFileSync(path.join(SITE, alias, 'index.html'), 'utf8'), html);

  const browser = await playwright[ENGINE].launch({headless: true,
    ...(ENGINE === 'chromium' && process.env.CHROME_EXECUTABLE_PATH ? {executablePath: process.env.CHROME_EXECUTABLE_PATH} : {})});
  const errors = [], checks = [];
  const ok = (cond, label) => { assert.ok(cond, label); checks.push(label); };
  async function newPage(api, options) {
    const context = await browser.newContext({serviceWorkers: 'block', locale: 'it-IT', timezoneId: 'Europe/Rome', ...options});
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(String(e && e.stack || e)));
    await context.route('**/*', async (route) => {
      const req = route.request(), url = new URL(req.url());
      // WebKit passa da qui anche gli indirizzi blob: e data: delle foto scelte: restano al browser.
      if (!/^https?:$/.test(url.protocol)) return route.continue();
      const cors = {'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'content-type, authorization, apikey, x-upsert',
        'Access-Control-Allow-Methods': 'POST,GET,PUT,OPTIONS'};
      if (url.hostname.endsWith('supabase.co')) {
        if (req.method() === 'OPTIONS') return route.fulfill({status: 204, headers: cors});
        if (url.pathname === '/functions/v1/optyker-client-media') {
          let mb = {}; try { mb = req.postDataJSON() || {}; } catch (e) { mb = {}; }
          const r = api.media(mb);
          return route.fulfill({status: r.status, headers: cors, contentType: 'application/json', body: JSON.stringify(r.body)});
        }
        const up = url.pathname.match(/^\/storage\/v1\/object\/upload\/sign\/optyker-client-media\/(.+)$/);
        if (up && req.method() === 'PUT') {
          const h = req.headers(), raw = req.postDataBuffer(), part = multipartFile(raw, h['content-type']);
          const target = decodeURIComponent(up[1]), isPlay = /\.play\.mp4$/.test(target);
          const row = api.rows.find((x) => x.storage_path === target || x.client_id + '/' + x.id + '.play.mp4' === target);
          if (isPlay) {
            api.seen.putPlay.push({path: target, token: url.searchParams.get('token'), upsert: h['x-upsert'], bytes: part ? part.body.length : null,
              type: part && part.type, multipart: /multipart\/form-data/.test(h['content-type'] || '')});
            if (!row) return route.fulfill({status: 400, headers: cors, contentType: 'application/json', body: '{"error":"invalid token"}'});
            api.objects[target] = {body: part && part.body.length ? part.body : Buffer.alloc(0), type: (part && part.type) || 'application/octet-stream', webkitHidden: !(part && part.body.length)};
            return route.fulfill({status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify({Key: 'optyker-client-media/' + target})});
          }
          api.seen.put.push({path: decodeURIComponent(up[1]), token: url.searchParams.get('token'), apikey: h['apikey'], upsert: h['x-upsert'],
            auth: h['authorization'] || '', bytes: part ? part.body.length : null, type: part && part.type, cache: part && part.fields.cacheControl,
            multipart: /multipart\/form-data/.test(h['content-type'] || '')});
          await new Promise((r) => setTimeout(r, 300));
          if (!row) return route.fulfill({status: 400, headers: cors, contentType: 'application/json', body: '{"error":"invalid token"}'});
          api.objects[row.storage_path] = {body: part && part.body.length ? part.body : SAMPLES[row.file_name] || Buffer.alloc(row.size_bytes),
            type: (part && part.type) || row.mime_type};
          return route.fulfill({status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify({Key: 'optyker-client-media/' + row.storage_path})});
        }
        const get = url.pathname.match(/^\/storage\/v1\/object\/sign\/optyker-client-media\/(.+)$/);
        if (get) {
          const o = api.objects[decodeURIComponent(get[1])];
          if (!o) return route.fulfill({status: 404, headers: cors, body: '{"error":"not found"}'});
          const dl = url.searchParams.get('download');
          return route.fulfill({status: 200, headers: {...cors, ...(dl !== null ? {'Content-Disposition': 'attachment; filename="' + dl.replace(/"/g, '') + '"'} : {})},
            contentType: o.type || 'application/octet-stream', body: o.body});
        }
        let b = {}; try { b = req.postDataJSON() || {}; } catch (e) { b = {}; }
        const m = url.pathname.match(/\/rest\/v1\/rpc\/([a-z_]+)$/);
        if (m && m[1] === 'optyker_client_images_api') {
          if (!b.p_action) {
            const raw = req.postDataBuffer();
            try { b = raw ? JSON.parse(raw.toString('utf8')) : {}; } catch (e) { b = {}; }
            api.seen.noBody.push({method: req.method(), bytes: raw ? raw.length : null, header: req.headers()['content-length'] || ''});
          }
          const r = api.handle(b);
          return route.fulfill({status: r.status, headers: cors, contentType: 'application/json', body: JSON.stringify(r.body)});
        }
        let data = {ok: true, data: [], rows: [], clients: [], sheets: [], orders: [], messages: []};
        if (url.pathname.includes('optyker-staff-auth')) data = {ok: true, username: b.username || 'MICHAEL MOLOGNI', needs_password: false, has_email: true};
        if (m && m[1] === 'optyker_api' && b.p_action === 'list_clients') data = {ok: true, data: CLIENTS};
        if (m && m[1] === 'optyker_client_sheet_actions' && b.p_action === 'list') data = {ok: true, client_id: b.p_payload && b.p_payload.client_id, data: []};
        if (url.pathname.includes('/rest/v1/') && !url.pathname.includes('/rpc/')) data = [];
        return route.fulfill({status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify(data)});
      }
      if (['www.optyker.it', 'optyker.it'].includes(url.hostname)) {
        let rel = url.pathname.replace(/^\//, ''); if (!rel || rel.endsWith('/')) rel += 'index.html';
        const file = path.resolve(SITE, rel);
        if (file.startsWith(SITE + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile()) {
          return route.fulfill({status: 200, body: fs.readFileSync(file), contentType: ({'.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
            '.json': 'application/json', '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml', '.wasm': 'application/wasm'}[path.extname(file)] || 'application/octet-stream')});
        }
        return route.fulfill({status: 404, body: ''});
      }
      return route.fulfill({status: 204, body: ''});
    });
    return page;
  }
  const shot = async (page, name) => {
    if (!SHOTS) return;
    fs.mkdirSync(SHOTS, {recursive: true});
    await page.evaluate(() => { const g = document.querySelector('#clientDossier .cdNav'); if (g && !document.querySelector('.ciViewer')) window.scrollBy(0, g.getBoundingClientRect().top - 12); });
    await page.screenshot({path: path.join(SHOTS, ENGINE + '-' + name + '.png')});
  };

  let current = null, currentApi = null;
  const diagnose = async () => {
    try {
      const txt = current && !current.isClosed() ? await current.evaluate(() => ((document.querySelector('#cdImages') || document.querySelector('.ciViewer') || document.body).innerText || '').replace(/\s+/g, ' ').slice(0, 1500)) : '';
      const s = currentApi ? currentApi.seen : {};
      const info = {engine: ENGINE, page: txt, uploads: (s.upload || []).map((x) => ({name: x.payload.file_name, bytes: x.content.length})),
        media: (s.media || []).map((x) => x.action + ':' + (x.payload.file_name || x.payload.id || '')), put: s.put, open: s.open,
        noBody: s.noBody, list: s.list, get: s.get, errors: errors.map((e) => e.split('\n')[0]).slice(-8),
        mine: errors.filter((e) => /client-images|client-dossier|OPTYKER_CLIENT_IMAGES|\bci[A-Z]/.test(e)).map((e) => e.split('\n').slice(0, 4).join(' | ')).slice(-5)};
      console.error('DIAGNOSI ' + JSON.stringify(info));
      if (SHOTS && current && !current.isClosed()) { fs.mkdirSync(SHOTS, {recursive: true}); await current.screenshot({path: path.join(SHOTS, ENGINE + '-errore.png')}); }
      console.log('::error::' + ENGINE + ' ' + JSON.stringify(info).replace(/%/g, '%25').replace(/\r?\n/g, ' ').slice(0, 3000));
    } catch (e) { console.error('Diagnosi non riuscita', e); }
  };
  try {
    /* ---------- Computer (mouse e tastiera) ---------- */
    const lucia = await makeJpeg(browser, 1200, 900, 200, 'Lucia'), fondo = await makeJpeg(browser, 1600, 1200, 10, 'Fondo OS'),
      topo = await makeJpeg(browser, 1200, 1600, 120, 'Topografia');
    const api = fakeApi();
    api.seed(B, 'Foto della cliente Lucia: solo sua', lucia);
    for (let i = 1; i <= 62; i++) api.seed(C, 'Archivio ' + i, lucia); // «Archivio 1» è la più recente
    const page = await newPage(api, {viewport: {width: 1440, height: 1000}});
    current = page; currentApi = api;
    page.on('console', (msg) => { if (msg.type() === 'error') errors.push('console: ' + msg.text()); });
    await login(page);
    await openClient(page, A, 'PROVA MARIO');
    const nav = (await page.locator('#clientDossier .cdNav button').allInnerTexts()).map(flat);
    assert.deepEqual(nav, ['Anagrafica', 'Schede cliente', 'Ordini', 'Documenti', 'Galleria', 'Chat']);
    checks.push('«Galleria» nella barra del cliente, tra Documenti e Chat');

    // Server non ancora aggiornato: messaggio chiaro, poi «Aggiorna».
    api.failOnce();
    await page.click('#clientDossier button[data-cd-page="immagini"]');
    await page.waitForSelector('#cdImages .ciError');
    ok(/non è ancora attiva sul server/.test(await page.innerText('#cdImages .ciError')), 'messaggio se il server non ha ancora la galleria');
    await page.click('#cdImages [data-ci-refresh]');
    await page.waitForSelector('#cdImages .ciEmpty');
    ok(/Galleria vuota per PROVA MARIO/i.test(flat(await page.innerText('#cdImages .ciEmpty'))), 'galleria vuota con il nome del cliente');
    ok(/video \(fino a 50 MB\) e documenti come PDF/.test(await page.innerText('#cdImages .ciEmpty')), 'la galleria vuota dice che si caricano anche video e documenti');
    ok(await page.locator('#clientDossier button[data-cd-page="immagini"]').getAttribute('aria-current') === 'page', 'pulsante Galleria attivo');
    for (const id of ['clientAnagraficaSection', 'clientSheetsSection', 'clientInformativeSection', 'clientOnlineOrdersSection', 'clientChatSection'])
      assert.equal(await page.locator('#' + id).isVisible(), false, id + ' nascosta nella sezione Galleria');
    checks.push('altre sezioni del cliente nascoste');
    await shot(page, '1-pc-vuota');

    // Caricamento: due foto e un programma (che non si carica).
    await pickFiles(page, [{name: 'topografia OD.png', mimeType: 'image/png', buffer: PNG_WIDE},
      {name: 'occhiale scelto.png', mimeType: 'image/png', buffer: PNG_TALL},
      {name: 'setup.exe', mimeType: 'application/x-msdownload', buffer: Buffer.from('MZ programma di prova')}]);
    await page.waitForFunction(() => document.querySelectorAll('#cdImages .ciTile').length === 2, null, {timeout: 30000});
    await page.waitForSelector('#cdImages .ciUploads .ciUp-error');
    assert.equal(api.seen.upload.length, 2, 'due caricamenti, il programma resta nella pagina');
    ok(api.seen.media.length === 0 && api.seen.put.length === 0, 'programma fermato nella pagina: nessun invio all’archivio');
    const [wide, tall] = api.seen.upload;
    ok(wide.payload.client_id === A && tall.payload.client_id === A, 'foto inviate per il cliente aperto');
    assert.deepEqual(jpegSize(wide.content), {width: 2560, height: 1707});
    assert.deepEqual([wide.payload.width, wide.payload.height], [2560, 1707]);
    checks.push('foto grande ridotta a 2560 px sul lato lungo, in JPEG');
    assert.deepEqual(jpegSize(tall.content), {width: 900, height: 1350});
    checks.push('foto piccola non ingrandita');
    const th = jpegSize(wide.thumb);
    ok(th && th.width === 400 && th.height === 267 && wide.thumb.length < 300000, 'miniatura da 400 px');
    ok(!wide.content.subarray(0, 64).includes(Buffer.from('Exif')), 'nessun dato EXIF nella foto inviata');
    ok(wide.payload.file_name === 'topografia OD.png' && !('note' in wide.payload), 'nome del file originale, nessuna nota inventata');
    ok(/setup\.exe\s*Questo tipo di file non si può caricare \(programmi, script e pagine web\)/.test(await page.innerText('#cdImages .ciUploads')) &&
      await page.locator('#cdImages .ciUp-error [data-ci-retry]').count() === 0, 'programma segnalato, senza «Riprova»');
    ok(/Oggi · /.test(await page.innerText('#cdImages .ciDay h3')), 'immagini raggruppate sotto «Oggi»');
    ok(/^2 immagini/.test(await page.innerText('#cdImages .ciHead p')), 'conteggio delle immagini');
    assert.deepEqual((await page.locator('#cdImages [data-ci-filter]').allInnerTexts()).map(flat), ['Tutto 2', 'Immagini 2', 'Video 0', 'File 0']);
    checks.push('filtri con i numeri per tipo');
    ok(await page.evaluate(() => [...document.querySelectorAll('#cdImages .ciTile')].every((t) => {
      const a = t.getBoundingClientRect(), b = t.querySelector('img').getBoundingClientRect();
      return Math.abs(a.width - a.height) < 2 && b.width >= a.width - 3 && b.height >= a.height - 3;
    })), 'miniature quadrate, foto a tutta casella');
    await page.mouse.move(5, 5); await page.waitForTimeout(250);
    ok(await page.evaluate(() => { const b = document.querySelector('#cdImages [data-ci-pick]'); return getComputedStyle(b).backgroundColor === 'rgb(170, 23, 48)'; }),
      '«+ Carica» in evidenza');
    await page.click('#cdImages [data-ci-clear-uploads]');
    assert.equal(await page.locator('#cdImages .ciUploads').count(), 0);
    await shot(page, '2-pc-galleria');

    // Immagine grande: frecce, nota, ingrandimento, download.
    await tiles(page).first().click();
    await page.waitForSelector('.ciViewer', {state: 'visible'});
    await waitFull(page);
    ok((await meta(page)).startsWith('1 di 2'), 'immagine grande aperta dalla miniatura');
    ok(await page.evaluate(() => ['#moduleNav', '#clientDossier', '.optykerTopbar, header'].every((sel) => {
      const n = document.querySelector(sel); if (!n) return true;
      const r = n.getBoundingClientRect(), x = Math.min(Math.max(r.left + 10, 1), innerWidth - 2), y = Math.min(Math.max(r.top + 10, 1), innerHeight - 2);
      return !!document.elementFromPoint(x, y).closest('.ciViewer');
    })), 'immagine grande sopra tutta l’interfaccia, barra laterale compresa');
    assert.equal(api.seen.get, 0, 'la foto appena caricata non si scarica di nuovo');
    ok(await page.locator('.ciViewer [data-ci-close]').evaluate((n) => n === document.activeElement), 'fuoco sul pulsante Chiudi');
    const dl = page.locator('.ciViewer a[data-ci-download]');
    ok(/^PROVA MARIO - \d\d-\d\d-\d{4} - occhiale scelto\.jpg$/.test(await dl.getAttribute('download')), 'nome del file scaricato con cliente e data');
    if (ENGINE === 'chromium') {
      const [download] = await Promise.all([page.waitForEvent('download'), dl.click()]);
      const saved = await download.path();
      ok(saved && jpegSize(fs.readFileSync(saved)) && jpegSize(fs.readFileSync(saved)).width === 900, 'Scarica salva la foto');
    }
    await page.keyboard.press('ArrowRight');
    await waitFull(page);
    ok((await meta(page)).startsWith('2 di 2'), 'freccia destra: immagine successiva');
    await page.keyboard.press('ArrowRight');
    ok((await meta(page)).startsWith('2 di 2'), 'fine dell’elenco: nessun giro');
    await page.keyboard.press('ArrowLeft');
    ok((await meta(page)).startsWith('1 di 2'), 'freccia sinistra: immagine precedente');
    await page.click('.ciViewer [data-ci-next]');
    await waitFull(page);
    await page.click('.ciViewer .ciVImg');
    ok(await page.locator('.ciViewer .ciVStage.ciZoom').count() === 1, 'clic sull’immagine: grandezza reale');
    await page.click('.ciViewer .ciVImg');
    ok(await page.locator('.ciViewer .ciVStage.ciZoom').count() === 0, 'secondo clic: adattata allo schermo');
    await page.click('.ciViewer [data-ci-note]');
    ok(await page.locator('.ciViewer [data-ci-note-input]').evaluate((n) => n === document.activeElement), 'campo della nota pronto');
    await page.fill('.ciViewer [data-ci-note-input]', '  Topografia OD   prima dell’applicazione ');
    await page.keyboard.press('Escape');
    ok(await page.locator('.ciViewer').isVisible() && await page.locator('.ciViewer [data-ci-note-input]').count() === 0, 'Esc annulla la nota senza chiudere');
    assert.equal(api.seen.update.length, 0);
    await page.click('.ciViewer [data-ci-note]');
    await page.fill('.ciViewer [data-ci-note-input]', '  Topografia OD   prima dell’applicazione ');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.ciViewer .ciVNote:not(.ciVNoNote)');
    assert.equal(api.seen.update.length, 1);
    assert.equal(api.seen.update[0].note, 'Topografia OD prima dell’applicazione');
    ok(flat(await page.innerText('.ciViewer .ciVNote')) === 'Topografia OD prima dell’applicazione', 'nota salvata e mostrata');
    await shot(page, '3-pc-immagine');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.ciViewer', {state: 'detached'});
    ok(await page.evaluate(() => document.activeElement && document.activeElement.classList.contains('ciTile')), 'chiusa con Esc, fuoco sulla miniatura');
    ok(/Topografia OD prima/.test(await tiles(page).nth(1).innerText()), 'nota visibile sulla miniatura');
    ok(await page.evaluate(() => document.documentElement.style.overflow === ''), 'pagina di nuovo scorrevole');

    // Eliminazione con conferma: si passa all'altra immagine.
    await tiles(page).nth(1).click();
    await waitFull(page);
    page.once('dialog', (d) => { checks.push('conferma: ' + flat(d.message()).slice(0, 60)); d.dismiss(); });
    await page.click('.ciViewer [data-ci-delete]');
    assert.equal(api.seen.remove.length, 0, 'Annulla nella conferma: nessuna eliminazione');
    page.once('dialog', (d) => d.accept());
    await page.click('.ciViewer [data-ci-delete]');
    await page.waitForFunction(() => document.querySelectorAll('#cdImages .ciTile').length === 1);
    assert.equal(api.seen.remove.length, 1);
    ok(api.seen.remove[0].confirm === true && api.seen.remove[0].client_id === A, 'eliminazione inviata con conferma esplicita');
    ok((await meta(page)).startsWith('1 di 1'), 'dopo l’eliminazione si vede l’immagine rimasta');
    await page.click('.ciViewer [data-ci-close]');
    await page.waitForSelector('.ciViewer', {state: 'detached'});

    // Incolla (Ctrl+V) e trascinamento sulla galleria.
    if (ENGINE === 'chromium') {
      const small = PNG_SMALL.toString('base64');
      await page.evaluate((b64) => {
        const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)), dt = new DataTransfer();
        dt.items.add(new File([bytes], 'image.png', {type: 'image/png'}));
        document.dispatchEvent(new ClipboardEvent('paste', {clipboardData: dt, bubbles: true, cancelable: true}));
      }, small);
      await page.waitForFunction(() => document.querySelectorAll('#cdImages .ciTile').length === 2, null, {timeout: 20000});
      checks.push('immagine incollata con Ctrl+V');
      await page.evaluate((b64) => {
        const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)), dt = new DataTransfer();
        dt.items.add(new File([bytes], 'trascinata.png', {type: 'image/png'}));
        const host = document.getElementById('cdImages');
        host.dispatchEvent(new DragEvent('dragenter', {dataTransfer: dt, bubbles: true, cancelable: true}));
        window.__ciDragShown = !!document.querySelector('.ciGallery.ciDragOver');
        host.dispatchEvent(new DragEvent('drop', {dataTransfer: dt, bubbles: true, cancelable: true}));
      }, small);
      await page.waitForFunction(() => document.querySelectorAll('#cdImages .ciTile').length === 3, null, {timeout: 20000});
      ok(await page.evaluate(() => window.__ciDragShown && !document.querySelector('.ciGallery.ciDragOver')), 'trascinamento: riquadro «Rilascia qui» e caricamento');
      assert.equal(api.seen.upload.at(-1).payload.file_name, 'trascinata.png');
    }

    // Un altro cliente vede solo le sue immagini; la foto grande si scarica dal server.
    const before = api.seen.get;
    await openClient(page, B, 'ESEMPIO LUCIA');
    ok(await page.locator('#cdImages').count() === 0, 'cambiando cliente si riparte dalle schede');
    await openImages(page);
    assert.equal(await tiles(page).count(), 1, 'una sola immagine per la seconda cliente');
    ok(/solo sua/.test(await tiles(page).first().getAttribute('aria-label')), 'nessuna immagine del cliente precedente');
    await tiles(page).first().click();
    await waitFull(page);
    ok(api.seen.get === before + 1, 'immagine intera letta dal server per la cliente giusta');
    ok(/caricato da GIORGIA BONO/.test(await meta(page)), 'chi l’ha caricata');
    await page.keyboard.press('Escape');
    await openClient(page, A, 'PROVA MARIO');
    await openImages(page);
    assert.equal(await tiles(page).count(), ENGINE === 'chromium' ? 3 : 1);
    ok(!/solo sua/.test(await page.innerText('#cdImages')), 'ritorno al primo cliente: solo le sue immagini');

    // Molte immagini: pagine da 60, «Mostra altre» e frecce oltre la pagina caricata.
    await openClient(page, C, 'ARCHIVIO ANNA');
    await openImages(page);
    assert.equal(await tiles(page).count(), 60, 'prima pagina da 60 immagini');
    ok(/62 immagini/.test(await page.innerText('#cdImages .ciHead p')) && /Mostra altri 2/.test(await page.innerText('#cdImages [data-ci-more]')),
      'conteggio totale e «Mostra altri 2»');
    await tiles(page).nth(59).click();
    await waitFull(page);
    ok((await meta(page)).startsWith('60 di 62') && await page.locator('.ciViewer [data-ci-next]').isEnabled(), 'freccia attiva anche oltre la pagina caricata');
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(() => /^61 di 62/.test(document.querySelector('.ciViewer .ciVMeta span').textContent));
    await waitFull(page);
    ok(/Archivio 61/.test(await page.innerText('.ciViewer .ciVNote')), 'pagina successiva caricata dalla freccia');
    await page.keyboard.press('Escape');
    ok(await tiles(page).count() === 62 && await page.locator('#cdImages [data-ci-more]').count() === 0, 'tutte le 62 immagini in galleria');

    // Le altre sezioni funzionano come prima.
    await openClient(page, A, 'PROVA MARIO');
    await page.click('#clientDossier button[data-cd-page="anagrafica"]');
    await page.waitForSelector('#clientDbName', {state: 'visible'});
    ok(await page.locator('#cdImages').count() === 0, 'Anagrafica: galleria chiusa');
    await page.click('#clientDossier button[data-cd-page="documenti"]');
    ok(await page.locator('#clientInformativeSection').isVisible(), 'Documenti come prima');
    await page.click('#clientDossier button[data-cd-page="immagini"]');
    await page.waitForSelector('#cdImages .ciTile');
    ok(await page.locator('#clientInformativeSection').isVisible() === false, 'da Documenti a Galleria');
    await page.evaluate(() => window.optykerClientOpenPage('immagini'));
    ok(await page.locator('#clientDossier button[data-cd-page="immagini"]').getAttribute('aria-current') === 'page', 'apertura anche dal comando delle pagine');

    /* ---------- Video e file: archivio privato con indirizzi firmati ---------- */
    await openClient(page, D, 'FILMATO PAOLO');
    await openImages(page);
    ok(/Galleria vuota per FILMATO PAOLO/i.test(flat(await page.innerText('#cdImages .ciEmpty'))) &&
      await page.locator('#cdImages [data-ci-filter]').count() === 0, 'quarto cliente: galleria vuota, senza filtri');
    await page.evaluate(() => {
      window.__ciBarSeen = false;
      new MutationObserver(() => { if (document.querySelector('#cdImages .ciUpBar')) window.__ciBarSeen = true; })
        .observe(document.body, {subtree: true, childList: true});
    });
    const media0 = api.seen.media.length, put0 = api.seen.put.length, list0 = api.seen.upload.length;
    api.failMediaOnce(); // la prima chiamata trova la funzione non ancora pubblicata
    await pickFiles(page, [{name: 'clip prova.webm', mimeType: 'video/webm', buffer: CLIP},
      {name: 'referto.pdf', mimeType: 'application/pdf', buffer: PDF},
      {name: 'misure.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: XLSX},
      {name: 'vuoto.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(0)}]);
    await page.waitForFunction(() => document.querySelectorAll('#cdImages .ciTile-file').length === 2 &&
      !document.querySelector('#cdImages .ciUp-working, #cdImages .ciUp-waiting'), null, {timeout: 60000});
    const row = (name) => page.locator('#cdImages .ciUp', {has: page.locator('.ciUpName', {hasText: name})});
    ok(/Video e file non sono ancora attivi sul server/.test(await row('clip prova.webm').innerText()) &&
      await row('clip prova.webm').locator('[data-ci-retry]').count() === 1, 'funzione non ancora pubblicata: messaggio chiaro e «Riprova»');
    ok(/File vuoto/.test(await row('vuoto.pdf').innerText()) && await row('vuoto.pdf').locator('[data-ci-retry]').count() === 0, 'file vuoto segnalato, senza invio');
    ok(await page.evaluate(() => window.__ciBarSeen === true), 'barra di avanzamento durante l’invio');

    // Video oltre 50 MB: fermato nella pagina, prima di qualsiasi invio.
    const bigDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ci-media-')), big = path.join(bigDir, 'visita lunga.mp4');
    fs.writeFileSync(big, ''); fs.truncateSync(big, 50 * 1024 * 1024 + 1);
    const mediaBig = api.seen.media.length;
    await pickFiles(page, big);
    await page.waitForFunction(() => /visita lunga\.mp4/.test((document.querySelector('#cdImages .ciUploads') || {}).innerText || ''));
    ok(/File troppo grande: massimo 50 MB \(registra un video più corto\)/.test(await row('visita lunga.mp4').innerText()) &&
      api.seen.media.length === mediaBig && await row('visita lunga.mp4').locator('[data-ci-retry]').count() === 0, 'video oltre 50 MB fermato nella pagina');
    fs.rmSync(bigDir, {recursive: true, force: true});

    // «Riprova» sul video.
    await row('clip prova.webm').locator('[data-ci-retry]').click();
    await page.waitForFunction(() => document.querySelectorAll('#cdImages .ciTile-video').length === 1 &&
      !document.querySelector('#cdImages .ciUp-working, #cdImages .ciUp-waiting'), null, {timeout: 60000});
    ok(/^3 caricati, 2 non caricati/.test(flat(await page.innerText('#cdImages .ciUploads header'))), 'riepilogo dei caricamenti');
    const calls = api.seen.media.slice(media0);
    assert.deepEqual(calls.map((c) => c.action), ['prepare', 'prepare', 'finish', 'prepare', 'finish', 'prepare', 'finish']);
    checks.push('ogni file: preparazione, invio all’archivio e conferma, uno alla volta');
    ok(calls.every((c) => c.username && c.password === 'SYNTHETIC_PASSWORD' && c.payload.client_id === D), 'funzione chiamata con l’operatore e il cliente aperto');
    ok(api.seen.upload.length === list0, 'video e file non passano dall’API delle immagini');
    const vprep = calls.filter((c) => c.action === 'prepare' && c.payload.kind === 'video').at(-1).payload;
    ok(vprep.file_name === 'clip prova.webm' && vprep.mime_type === 'video/webm' && vprep.size_bytes === CLIP.length, 'video: nome, tipo e dimensione');
    if (ENGINE === 'chromium') {
      ok(vprep.duration > 2.5 && vprep.duration < 3.5 && vprep.width === 320 && vprep.height === 240, 'video: durata e dimensioni lette nella pagina');
      const vt = jpegSize(Buffer.from(vprep.thumb_base64 || '', 'base64'));
      ok(vt && vt.width === 320 && vt.height === 240, 'video: fotogramma come miniatura');
    }
    const pprep = calls.find((c) => c.action === 'prepare' && c.payload.file_name === 'referto.pdf').payload;
    ok(pprep.kind === 'file' && pprep.mime_type === 'application/pdf' && pprep.size_bytes === PDF.length && !pprep.thumb_base64, 'PDF come file, senza miniatura');
    const puts = api.seen.put.slice(put0);
    ok(puts.length === 3 && puts.every((x) => x.multipart && x.apikey && x.upsert === 'false' && !x.auth && /^UP-/.test(x.token) && x.path.startsWith(D + '/')),
      'invio diretto all’archivio con l’indirizzo firmato, nella cartella del cliente, senza password');
    const SENT = {webm: [CLIP.length, 'video/webm'], pdf: [PDF.length, 'application/pdf'], xlsx: [XLSX.length, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']};
    ok(puts.every((x) => x.cache === '3600' && SENT[x.path.split('.').pop()][1] === x.type), 'file inviati con il loro tipo, nel campo del file');
    // Chromium mostra anche i byte inviati: i file arrivano interi.
    if (ENGINE === 'chromium') ok(puts.every((x) => x.bytes === SENT[x.path.split('.').pop()][0]), 'file inviati interi');

    // Caselle, conteggi e filtri.
    ok(/^1 video · 2 file/.test(await page.innerText('#cdImages .ciHead p')), 'conteggio per tipo');
    assert.deepEqual((await page.locator('#cdImages [data-ci-filter]').allInnerTexts()).map(flat), ['Tutto 3', 'Immagini 0', 'Video 1', 'File 2']);
    const vtile = page.locator('#cdImages .ciTile-video');
    if (ENGINE === 'chromium') ok(await vtile.locator('img').count() === 1 && /▶ 0:03/.test(await vtile.innerText()), 'casella del video: fotogramma e durata');
    else ok(/▶/.test(await vtile.innerText()), 'casella del video con ▶');
    assert.deepEqual((await page.locator('#cdImages .ciTile-file .ciTileIcon').allInnerTexts()).map(flat), ['XLSX', 'PDF']);
    ok(/referto\.pdf/.test(await page.innerText('#cdImages .ciGrid')), 'caselle dei file con la sigla e il nome');
    await page.click('#cdImages [data-ci-clear-uploads]');
    await shot(page, '6-pc-video-file');
    await page.click('#cdImages [data-ci-filter="video"]');
    await page.waitForFunction(() => document.querySelectorAll('#cdImages .ciTile').length === 1 && !!document.querySelector('#cdImages .ciTile-video'));
    ok(api.seen.kinds.at(-1) === 'video' && await page.locator('#cdImages [data-ci-filter="video"]').getAttribute('aria-pressed') === 'true', 'filtro Video: solo i video');
    await page.click('#cdImages [data-ci-filter="file"]');
    await page.waitForFunction(() => document.querySelectorAll('#cdImages .ciTile').length === 2 && document.querySelectorAll('#cdImages .ciTile-file').length === 2);
    ok(api.seen.kinds.at(-1) === 'file', 'filtro File: solo i documenti');
    await page.click('#cdImages [data-ci-filter="image"]');
    await page.waitForSelector('#cdImages .ciEmpty');
    ok(/Nessun elemento di questo tipo per FILMATO PAOLO/.test(flat(await page.innerText('#cdImages .ciEmpty'))), 'filtro Immagini senza voci: messaggio');
    await page.click('#cdImages [data-ci-filter=""]');
    await page.waitForFunction(() => document.querySelectorAll('#cdImages .ciTile').length === 3);

    // Video nella vista grande: indirizzo firmato, comandi, durata.
    const open0 = api.seen.open;
    await vtile.click();
    await page.waitForSelector('.ciViewer', {state: 'visible'});
    await page.waitForSelector('.ciViewer .ciVVideo, .ciViewer .ciVError', {timeout: 20000});
    ok((await meta(page)).startsWith('1 di 3') && /39 KB/.test(await meta(page)), 'video aperto dalla casella, con la dimensione');
    if (ENGINE === 'chromium') {
      await page.waitForFunction(() => { const v = document.querySelector('.ciViewer .ciVVideo'); return v && v.readyState >= 1 && v.duration > 2.5; }, null, {timeout: 20000});
      const vsrc = await page.locator('.ciViewer .ciVVideo').getAttribute('src');
      ok(vsrc.startsWith(STORAGE + '/object/sign/optyker-client-media/' + D + '/') && /token=GET-/.test(vsrc) && !/download=/.test(vsrc), 'video letto dall’indirizzo firmato');
      ok(await page.locator('.ciViewer .ciVVideo').evaluate((v) => v.controls && v.hasAttribute('playsinline')), 'video con i comandi, anche sull’iPad senza schermo intero');
      ok(api.seen.open === open0 + 1, 'un solo indirizzo chiesto per il video');
      ok(/0:03/.test(await meta(page)), 'durata del video nei dettagli');
      ok(await page.locator('.ciViewer [data-ci-close]').evaluate((n) => n === document.activeElement), 'fuoco ancora su Chiudi all’arrivo del video');
      await shot(page, '6b-pc-video');
      // Nota sul video: il video resta lo stesso elemento (non riparte).
      await page.locator('.ciViewer .ciVVideo').evaluate((v) => { window.__ciVideoEl = v; });
      await page.click('.ciViewer [data-ci-note]');
      await page.fill('.ciViewer [data-ci-note-input]', 'Video lampada a fessura OD');
      await page.keyboard.press('Enter');
      await page.waitForSelector('.ciViewer .ciVNote:not(.ciVNoNote)');
      ok(await page.evaluate(() => document.querySelector('.ciViewer .ciVVideo') === window.__ciVideoEl), 'scrivendo la nota il video non riparte');
      ok(api.seen.update.at(-1).note === 'Video lampada a fessura OD', 'nota del video salvata');
    } else {
      await page.waitForTimeout(1500);
      ok(await page.locator('.ciViewer .ciVVideo').count() === 1 || /non riesce a riprodurre il video/.test(await page.innerText('.ciViewer')), 'video nella vista grande, o invito a scaricarlo');
    }
    ok(/[?&]download=clip%20prova\.webm$/.test(await page.locator('.ciViewer a[data-ci-download]').getAttribute('href')), 'Scarica il video con il suo nome');

    // File: Excel solo da scaricare, PDF da aprire o scaricare.
    await page.locator('.ciViewer [data-ci-close]').focus();
    await page.keyboard.press('ArrowRight');
    await page.waitForSelector('.ciViewer .ciVFileActions');
    ok((await meta(page)).startsWith('2 di 3') && flat(await page.innerText('.ciViewer .ciVFileIcon')) === 'XLSX', 'freccia: dal video al foglio Excel');
    ok(await page.locator('.ciViewer .ciVFileIcon').evaluate((n) => parseFloat(getComputedStyle(n).fontSize) >= 20 && getComputedStyle(n).color === 'rgb(255, 255, 255)'),
      'sigla del file grande e leggibile');
    ok(await page.locator('.ciViewer [data-ci-open-file]').count() === 0 && await page.locator('.ciViewer .ciVFileActions a').count() === 1, 'foglio Excel: solo «Scarica»');
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(() => /^3 di 3/.test(document.querySelector('.ciViewer .ciVMeta span').textContent) && document.querySelector('.ciViewer [data-ci-open-file]'));
    const apri = page.locator('.ciViewer [data-ci-open-file]');
    ok(await apri.getAttribute('target') === '_blank' && /\/object\/sign\/optyker-client-media\//.test(await apri.getAttribute('href')) && !/download=/.test(await apri.getAttribute('href')),
      'PDF: «Apri» in una nuova scheda');
    await page.waitForSelector('.ciVPdfPage[data-ci-drawn] canvas', {timeout: 20000});
    ok(await page.locator('.ciVPdfPage').count() === 3 && /^Pagina 1 di 3 · 100%$/.test(flat(await page.innerText('.ciVPdfInfo'))), 'PDF aperto nella galleria con tutte le pagine');
    ok(await page.locator('.ciVPdfPage canvas').first().evaluate((c) => {
      const g = c.getContext('2d'), px = g.getImageData(c.width >> 1, Math.round(c.height * 0.05), 1, 1).data;
      const text = g.getImageData(0, Math.round(c.height * 0.2), c.width, Math.round(c.height * 0.12)).data;
      let dark = 0; for (let i = 0; i < text.length; i += 4) if (text[i] < 90) dark++;
      return px[0] > 200 && px[1] < 60 && dark > 200;
    }), 'PDF: la pagina è disegnata davvero, testo compreso');
    const w1 = await page.locator('.ciVPdfPage').first().evaluate((n) => n.clientWidth);
    await page.click('.ciViewer [data-ci-pdf-in]');
    ok(await page.locator('.ciVPdfPage').first().evaluate((n) => n.clientWidth) > w1 * 1.2 && /125%/.test(await page.innerText('.ciVPdfInfo')), 'PDF: zoom');
    await page.locator('.ciVPdfScroll').evaluate((n) => { n.scrollTop = n.scrollHeight; });
    await page.waitForFunction(() => /^Pagina 3 di 3/.test(document.querySelector('.ciVPdfInfo').textContent) && document.querySelectorAll('.ciVPdfPage')[2].querySelector('canvas'));
    const at = await page.locator('.ciVPdfScroll').evaluate((n) => { window.__ciPdf = n; return n.scrollTop; });
    await page.click('.ciViewer [data-ci-note]');
    ok(await page.locator('.ciVPdfScroll').evaluate((n) => n === window.__ciPdf && n.scrollTop) === at, 'scrivendo la nota il PDF resta aperto alla stessa pagina');
    await page.click('.ciViewer [data-ci-note-cancel]');
    await page.waitForTimeout(300);
    ok(await page.locator('.ciVPdfPage').nth(2).locator('canvas').count() === 1, 'PDF: pagina ancora disegnata dopo la nota');
    if (ENGINE === 'chromium') {
      const [download] = await Promise.all([page.waitForEvent('download'), page.click('.ciViewer a[data-ci-download]')]);
      ok(fs.readFileSync(await download.path()).equals(PDF) && /referto\.pdf$/.test(download.suggestedFilename()), 'Scarica salva il PDF intero');
    }
    await shot(page, '7-pc-pdf');
    // PDF rovinato: restano «Apri» e «Scarica», con la spiegazione.
    const pdfRow = api.rows.find((r) => r.file_name === 'referto.pdf'), good = api.objects[pdfRow.storage_path];
    api.objects[pdfRow.storage_path] = {body: Buffer.from('non è un PDF'), type: 'application/pdf'};
    await page.keyboard.press('Escape');
    await page.waitForSelector('.ciViewer', {state: 'detached'});
    await page.locator('#cdImages .ciTile-file', {hasText: 'referto.pdf'}).click();
    await page.waitForSelector('.ciViewer .ciVFileActions', {timeout: 20000});
    ok(/non si riesce a mostrare qui/.test(await page.innerText('.ciViewer .ciVFile')) && await page.locator('.ciVFileActions a').count() === 2, 'PDF rovinato: messaggio, «Apri» e «Scarica»');
    api.objects[pdfRow.storage_path] = good;
    await page.keyboard.press('Escape');
    await page.waitForSelector('.ciViewer', {state: 'detached'});

    // Eliminazione del video: conferma con il tipo, conteggi aggiornati.
    await vtile.click();
    await page.waitForSelector('.ciViewer [data-ci-delete]:not([disabled])');
    let asked = '';
    page.once('dialog', (d) => { asked = flat(d.message()); d.accept(); });
    await page.click('.ciViewer [data-ci-delete]');
    await page.waitForFunction(() => document.querySelectorAll('#cdImages .ciTile').length === 2);
    ok(/^Eliminare il video del \d\d\/\d\d\/\d{4} delle \d\d:\d\d di FILMATO PAOLO\?/.test(asked), 'conferma: «Eliminare il video …»');
    ok(api.seen.remove.at(-1).client_id === D && api.seen.remove.at(-1).confirm === true, 'video eliminato con conferma esplicita');
    ok((await meta(page)).startsWith('1 di 2'), 'dopo l’eliminazione si vede il file successivo');
    await page.keyboard.press('Escape');
    ok(/^2 file/.test(await page.innerText('#cdImages .ciHead p')) &&
      flat(await page.locator('#cdImages [data-ci-filter="video"]').innerText()) === 'Video 0', 'conteggi aggiornati dopo l’eliminazione');

    /* ---------- Video AVI (dispositivi): versione per la visione preparata nella pagina ---------- */
    // H.264 si riproduce in Chrome, Edge, Safari e Firefox; il Chromium e il WebKit di prova non lo hanno.
    const h264 = await page.evaluate(() => document.createElement('video').canPlayType('video/mp4; codecs="avc1.640028"') !== '');
    const old = api.seedMedia(E, 'Lampada 09235394.avi', 'video/avi', AVI);
    await openClient(page, E, 'LAMPADA GIULIA');
    await openImages(page);
    const atile = page.locator('#cdImages .ciTile-video');
    ok(await atile.count() === 1 && await atile.locator('img').count() === 0, 'AVI caricato prima: casella senza anteprima');
    const media1 = api.seen.media.length;
    await atile.click();
    await page.waitForSelector('.ciViewer .ciVConvert', {timeout: 20000});
    ok(/copia da vedere, una volta sola/.test(await page.innerText('.ciViewer .ciVConvert')), 'AVI aperto: si prepara la copia da vedere, con la spiegazione');
    await page.waitForSelector('.ciViewer .ciVVideo, .ciViewer .ciVError', {timeout: 120000});
    // Senza H.264 la copia preparata non parte: il messaggio arriva subito dopo.
    if (!h264) await page.waitForSelector('.ciViewer .ciVError', {timeout: 20000});
    const convErr = await page.locator('.ciViewer .ciVError').count() ? flat(await page.innerText('.ciViewer .ciVError')) : '';
    ok(!/non scaricato|non avviato|non si riesce a convertire|non raggiungibile/.test(convErr), 'convertitore caricato dalla stessa origine e conversione riuscita ' + convErr);
    if (h264) {
      await page.waitForFunction(() => { const v = document.querySelector('.ciViewer .ciVVideo'); return v && /^blob:/.test(v.src) && v.readyState >= 1 && v.duration > 1.5 && v.videoWidth === 320; },
        null, {timeout: 20000});
      ok(true, 'AVI visto in Optyker: copia MP4 da 320×240 e 2 secondi, subito dopo la conversione');
      await shot(page, '8-pc-avi');
    } else ok(/non riesce a riprodurre il video/.test(convErr), 'browser senza H.264: invito a scaricare (Chrome, Edge, Safari e Firefox lo riproducono)');
    await page.waitForFunction(() => !!document.querySelector('#cdImages .ciUploads') && /pronto da vedere/i.test(document.querySelector('#cdImages .ciUploads').innerText), null, {timeout: 60000});
    const conv = api.seen.media.slice(media1).map((c) => c.action);
    assert.deepEqual(conv.filter((a) => a !== 'open'), ['prepare_play', 'finish_play']);
    checks.push('copia salvata accanto all’originale: preparazione e conferma');
    const oldRow = api.rows.find((x) => x.id === old), playPut = api.seen.putPlay.at(-1);
    ok(oldRow.play_path === E + '/' + old + '.play.mp4' && playPut.upsert === 'true' && playPut.type === 'video/mp4' && playPut.multipart,
      'copia MP4 inviata all’archivio (sostituibile), accanto all’originale AVI');
    // WebKit non mostra all'intercettazione i byte inviati: l'archivio simulato prende quelli della copia nella pagina.
    if (api.objects[oldRow.play_path].webkitHidden && h264) {
      const b64 = await page.evaluate(async () => {
        const v = document.querySelector('.ciViewer .ciVVideo'), buf = new Uint8Array(await (await fetch(v.src)).arrayBuffer());
        let out = '';
        for (let i = 0; i < buf.length; i += 0x8000) out += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
        return btoa(out);
      });
      api.objects[oldRow.play_path].body = Buffer.from(b64, 'base64');
    }
    if (ENGINE === 'chromium' || h264) ok(isMp4(api.objects[oldRow.play_path].body), 'la copia è un MP4 H.264');
    ok(/[?&]download=Lampada%2009235394\.avi$/.test(await page.locator('.ciViewer a[data-ci-download]').getAttribute('href') || ''), '«Scarica» attivo anche dopo la conversione');
    ok(oldRow.storage_path.endsWith('.avi') && api.objects[oldRow.storage_path].body.equals(AVI), 'l’originale AVI resta com’è');
    if (h264) {
      const fin = api.seen.media.slice(media1).find((c) => c.action === 'finish_play').payload;
      ok(Math.abs(fin.duration - 2) < 0.3 && fin.width === 320 && fin.height === 240 && jpegSize(Buffer.from(fin.thumb_base64 || '', 'base64')),
        'dalla copia: durata, dimensioni e fotogramma per la casella');
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => document.querySelector('#cdImages .ciTile-video img'));
      ok(/▶ 0:02/.test(await atile.innerText()), 'casella dell’AVI con anteprima e durata');
    } else await page.keyboard.press('Escape');
    await page.waitForSelector('.ciViewer', {state: 'detached'});

    // Riaperto dopo: la copia salvata si apre subito, senza convertire di nuovo.
    const media2 = api.seen.media.length;
    await openClient(page, A, 'PROVA MARIO');
    await openClient(page, E, 'LAMPADA GIULIA');
    await openImages(page);
    await atile.click();
    await page.waitForSelector('.ciViewer .ciVVideo, .ciViewer .ciVError', {timeout: 20000});
    ok(await page.locator('.ciViewer .ciVConvert').count() === 0 && !api.seen.media.slice(media2).some((c) => /play/.test(c.action)), 'riaperto: nessuna nuova conversione');
    if (h264) {
      await page.waitForFunction(() => { const v = document.querySelector('.ciViewer .ciVVideo'); return v && /\.play\.mp4\?token=PLAY-/.test(v.src) && v.readyState >= 1 && v.duration > 1.5; },
        null, {timeout: 20000});
      ok(true, 'riaperto: la copia salvata si vede dall’archivio (come dagli altri dispositivi)');
    }
    ok(/[?&]download=Lampada%2009235394\.avi$/.test(await page.locator('.ciViewer a[data-ci-download]').getAttribute('href')), '«Scarica» dà l’originale AVI');
    await page.keyboard.press('Escape');

    // Nuovo AVI caricato: la copia da vedere si prepara subito dopo il caricamento.
    if (await page.locator('#cdImages [data-ci-clear-uploads]').count()) await page.click('#cdImages [data-ci-clear-uploads]');
    const media3 = api.seen.media.length;
    await pickFiles(page, [{name: 'Topografo 0001.avi', mimeType: 'video/x-msvideo', buffer: AVI}]);
    await page.waitForFunction(() => /video pronto da vedere/i.test(((document.querySelector('#cdImages .ciUploads') || {}).innerText || '')), null, {timeout: 120000});
    const up = api.seen.media.slice(media3).map((c) => c.action);
    assert.deepEqual(up, ['prepare', 'finish', 'prepare_play', 'finish_play']);
    checks.push('AVI caricato: invio dell’originale, poi la copia da vedere');
    ok(/File caricato · video pronto da vedere/.test(flat(await page.innerText('#cdImages .ciUploads header'))), 'riepilogo: caricato e pronto da vedere');
    const newRow = api.rows.find((x) => x.client_id === E && x.file_name === 'Topografo 0001.avi');
    ok(newRow && newRow.play_path === E + '/' + newRow.id + '.play.mp4', 'copia salvata per il nuovo AVI');
    await page.locator('#cdImages .ciTile-video').first().click();
    await page.waitForSelector('.ciViewer .ciVVideo, .ciViewer .ciVError', {timeout: 20000});
    ok(await page.locator('.ciViewer .ciVConvert').count() === 0, 'nuovo AVI: si apre senza attendere la conversione');
    if (h264) {
      await page.waitForFunction(() => { const v = document.querySelector('.ciViewer .ciVVideo'); return v && v.readyState >= 1 && v.duration > 1.5; }, null, {timeout: 20000});
      ok(true, 'nuovo AVI visto subito');
    }
    await page.keyboard.press('Escape');
    await page.close();

    /* ---------- iPad (tocco) ---------- */
    const padApi = fakeApi();
    padApi.seed(A, 'Fondo oculare OS', fondo);
    padApi.seed(A, '', topo);
    const pad = await newPage(padApi, {viewport: {width: 1180, height: 820}, hasTouch: true, isMobile: true, deviceScaleFactor: 2});
    current = pad; currentApi = padApi;
    await login(pad);
    await openClient(pad, A, 'PROVA MARIO', true);
    await openImages(pad, true);
    assert.equal(await tiles(pad).count(), 2);
    const camera = pad.locator('#cdImages [data-ci-camera]');
    ok(await camera.isVisible() && flat(await camera.innerText()) === 'Fotocamera', 'iPad: pulsante «Fotocamera»');
    const [cam] = await Promise.all([pad.waitForEvent('filechooser'), camera.tap()]);
    ok(await cam.element().evaluate((n) => n.getAttribute('capture') === 'environment' && !n.multiple && n.accept === 'image/*,video/*'),
      'Fotocamera: foto o video dalla fotocamera posteriore');
    await cam.setFiles([{name: 'image.jpg', mimeType: 'image/png', buffer: PNG_SMALL}]);
    await pad.waitForFunction(() => document.querySelectorAll('#cdImages .ciTile').length === 3, null, {timeout: 20000});
    await shot(pad, '4-ipad-galleria');
    await tiles(pad).nth(1).tap();
    await waitFull(pad);
    ok((await meta(pad)).startsWith('2 di 3'), 'iPad: immagine aperta con il tocco');
    if (ENGINE === 'chromium') {
      const swipe = async (from, to) => pad.evaluate(([x0, x1]) => {
        const stage = document.querySelector('.ciViewer .ciVStage'), y = stage.getBoundingClientRect().top + 200;
        const t = (x) => new Touch({identifier: 1, target: stage, clientX: x, clientY: y});
        stage.dispatchEvent(new TouchEvent('touchstart', {touches: [t(x0)], changedTouches: [t(x0)], bubbles: true}));
        stage.dispatchEvent(new TouchEvent('touchend', {touches: [], changedTouches: [t(x1)], bubbles: true}));
      }, [from, to]);
      await swipe(900, 300);
      await waitFull(pad);
      ok((await meta(pad)).startsWith('3 di 3'), 'iPad: scorrimento a sinistra, immagine successiva');
      await swipe(300, 900);
      ok((await meta(pad)).startsWith('2 di 3'), 'iPad: scorrimento a destra, immagine precedente');
    }
    await shot(pad, '5-ipad-immagine');
    await pad.locator('.ciViewer [data-ci-close]').tap();
    await pad.waitForSelector('.ciViewer', {state: 'detached'});
    await pad.close();

    if (process.env.SHOW_PAGE_ERRORS) console.log(errors.map((e) => e.split('\n').slice(0, 3).join(' | ')));
    const mine = errors.filter((e) => /client-images|client-dossier|OPTYKER_CLIENT_IMAGES|\bci[A-Z]/.test(e));
    assert.deepEqual(mine, []);
    console.log(JSON.stringify({ok: true, engine: ENGINE, passed: checks.length, checks, other_page_errors: errors.length}, null, 1));
  } catch (e) {
    await diagnose();
    throw e;
  } finally { await browser.close(); }
})().catch((e) => { console.error(e); process.exitCode = 1; });
