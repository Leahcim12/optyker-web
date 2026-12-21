/* Galleria immagini del cliente sulla pagina reale della build (_site): Clienti › cliente › «Immagini».
   Accesso operatore e API simulati (optyker_client_images_api con un archivio in memoria, clienti sintetici):
   nessun cliente, immagine o dato reale viene letto o scritto.
   Uso: node tests/client-images-real-page.browser.cjs [_site]
   Variabili facoltative: IMAGES_ENGINE=webkit (motore di Safari), IMAGES_SCREENSHOTS (cartella per le immagini),
   CHROME_EXECUTABLE_PATH, SHOW_PAGE_ERRORS. */
const fs = require('fs'), path = require('path'), zlib = require('zlib'), assert = require('node:assert/strict');
const playwright = require('playwright');

const ENGINE = process.env.IMAGES_ENGINE || 'chromium';
const SITE = path.resolve(process.argv[2] || '_site');
const SHOTS = process.env.IMAGES_SCREENSHOTS || '';
const A = 'c1111111-1111-4111-8111-111111111111', B = 'c2222222-2222-4222-8222-222222222222', C = 'c3333333-3333-4333-8333-333333333333';
const client = (id, name, surname, ref) => ({id, name, surname, phone: '3331234567', email: 'prova@example.com', reference_code: ref,
  reference_no: ref, birth: '1980-01-01', city: 'Lallio', created_at: '2026-11-01T09:00:00Z', updated_at: '2026-11-01T09:00:00Z'});
const CLIENTS = [client(A, 'MARIO', 'PROVA', '9001C'), client(B, 'LUCIA', 'ESEMPIO', '9002C'), client(C, 'ANNA', 'ARCHIVIO', '9003C')];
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

/* ---------- API simulata: stesse regole di optyker_client_images_api ---------- */
function fakeApi() {
  const rows = [], seen = {list: 0, get: 0, upload: [], update: [], remove: [], other: [], noBody: []};
  // Orari veri (oggi) per i caricamenti, giorni passati per le immagini già presenti.
  let clock = Date.now() - 3600000, past = Date.now(), n = 0, failNext = false;
  const tick = () => (clock = Math.max(clock + 1000, Date.now()));
  const item = (r, thumb) => {
    const x = {id: r.id, client_id: r.client_id, note: r.note, file_name: r.file_name, mime_type: 'image/jpeg', width: r.width, height: r.height,
      size_bytes: r.content.length, created_at: r.created_at, created_by: r.created_by, updated_at: r.updated_at || null, updated_by: r.updated_by || null};
    if (thumb) x.thumb_base64 = r.thumb.toString('base64');
    return x;
  };
  const seed = (cid, note, jpeg) => {
    const id = 'f' + String(++n).padStart(7, '0') + '-0000-4000-8000-000000000000';
    rows.push({id, client_id: cid, note, file_name: 'seed.jpg', width: jpeg.width, height: jpeg.height, content: jpeg.content,
      thumb: jpeg.thumb, created_at: new Date(past -= 86400000 * 3).toISOString(), created_by: 'GIORGIA BONO'});
    return id;
  };
  function handle(b) {
    if (failNext) { failNext = false; return {status: 404, body: {code: 'PGRST202', message: 'Could not find the function public.optyker_client_images_api'}}; }
    if (!b.p_username || !b.p_password) return {status: 200, body: {ok: false, auth: false, error: 'Credenziali non valide'}};
    const p = b.p_payload || {}, live = (cid) => rows.filter((r) => r.client_id === cid && !r.removed_at);
    if (!CLIENTS.some((c) => c.id === p.client_id)) return {status: 200, body: {ok: false, error: 'Apri prima il cliente.'}};
    const own = live(p.client_id).find((r) => r.id === p.id);
    switch (b.p_action) {
      case 'list': {
        seen.list++;
        const all = live(p.client_id).sort((x, y) => y.created_at.localeCompare(x.created_at)), off = p.offset || 0, lim = p.limit || 60;
        return {status: 200, body: {ok: true, data: {total: all.length, offset: off, limit: lim, items: all.slice(off, off + lim).map((r) => item(r, true))}}};
      }
      case 'get':
        seen.get++;
        if (!own) return {status: 200, body: {ok: false, error: 'Immagine non trovata per questo cliente.'}};
        return {status: 200, body: {ok: true, data: {...item(own, false), data_base64: own.content.toString('base64')}}};
      case 'upload': {
        const content = Buffer.from(p.data_base64 || '', 'base64'), thumb = Buffer.from(p.thumb_base64 || '', 'base64');
        seen.upload.push({payload: p, content, thumb});
        if (content[0] !== 0xff || content[1] !== 0xd8) return {status: 200, body: {ok: false, error: 'Formato non supportato: carica una foto JPG, PNG o WebP.'}};
        const r = {id: 'u' + String(++n).padStart(7, '0') + '-0000-4000-8000-000000000000', client_id: p.client_id, note: p.note || '',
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
  return {rows, seen, seed, handle, failOnce: () => { failNext = true; }};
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
  await page.waitForFunction(() => window.OPTYKER_CLIENT_IMAGES && window.OPTYKER_CLIENT_IMAGES.version === '20261221-images1');
}
async function openClient(page, id, label, touch) {
  await page.evaluate(() => window.showModule && window.showModule('clients'));
  const row = page.locator('#clientsPanel').getByText(label).first();
  if (touch) await row.tap(); else await row.click();
  await page.waitForFunction((cid) => window.clientCurrentId === cid, id);
  // Il raccoglitore ridisegna il nuovo cliente a partire dalle schede.
  await page.waitForFunction(() => document.getElementById('clientsPanel').dataset.cdPage === 'schede' && !document.getElementById('cdImages'));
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
  assert.match(html, /client-dossier\.js\?v=20261221-images1/, 'raccoglitore con la sezione Immagini');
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
      const cors = {'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'content-type, authorization, apikey', 'Access-Control-Allow-Methods': 'POST,GET,OPTIONS'};
      if (url.hostname.endsWith('supabase.co')) {
        if (req.method() === 'OPTIONS') return route.fulfill({status: 204, headers: cors});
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
            '.json': 'application/json', '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml'}[path.extname(file)] || 'application/octet-stream')});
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
        noBody: s.noBody, list: s.list, get: s.get, errors: errors.map((e) => e.split('\n')[0]).slice(-8)};
      console.error('DIAGNOSI ' + JSON.stringify(info));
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
    assert.deepEqual(nav, ['Anagrafica', 'Schede cliente', 'Ordini', 'Documenti', 'Immagini', 'Chat']);
    checks.push('«Immagini» nella barra del cliente, tra Documenti e Chat');

    // Server non ancora aggiornato: messaggio chiaro, poi «Aggiorna».
    api.failOnce();
    await page.click('#clientDossier button[data-cd-page="immagini"]');
    await page.waitForSelector('#cdImages .ciError');
    ok(/non è ancora attiva sul server/.test(await page.innerText('#cdImages .ciError')), 'messaggio se il server non ha ancora la galleria');
    await page.click('#cdImages [data-ci-refresh]');
    await page.waitForSelector('#cdImages .ciEmpty');
    ok(/Nessuna immagine per PROVA MARIO/i.test(flat(await page.innerText('#cdImages .ciEmpty'))), 'galleria vuota con il nome del cliente');
    ok(await page.locator('#clientDossier button[data-cd-page="immagini"]').getAttribute('aria-current') === 'page', 'pulsante Immagini attivo');
    for (const id of ['clientAnagraficaSection', 'clientSheetsSection', 'clientInformativeSection', 'clientOnlineOrdersSection', 'clientChatSection'])
      assert.equal(await page.locator('#' + id).isVisible(), false, id + ' nascosta nella sezione Immagini');
    checks.push('altre sezioni del cliente nascoste');
    await shot(page, '1-pc-vuota');

    // Caricamento: due foto e un file che non è un'immagine.
    await pickFiles(page, [{name: 'topografia OD.png', mimeType: 'image/png', buffer: PNG_WIDE},
      {name: 'occhiale scelto.png', mimeType: 'image/png', buffer: PNG_TALL},
      {name: 'appunti.txt', mimeType: 'text/plain', buffer: Buffer.from('non è una foto')}]);
    await page.waitForFunction(() => document.querySelectorAll('#cdImages .ciTile').length === 2, null, {timeout: 30000});
    await page.waitForSelector('#cdImages .ciUploads .ciUp-error');
    assert.equal(api.seen.upload.length, 2, 'due caricamenti, il file di testo resta nella pagina');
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
    ok(/Non è un’immagine/.test(await page.innerText('#cdImages .ciUploads')), 'file non immagine segnalato');
    ok(/Oggi · /.test(await page.innerText('#cdImages .ciDay h3')), 'immagini raggruppate sotto «Oggi»');
    ok(/2 immagini/.test(await page.innerText('#cdImages .ciHead p')), 'conteggio delle immagini');
    ok(await page.evaluate(() => [...document.querySelectorAll('#cdImages .ciTile')].every((t) => {
      const a = t.getBoundingClientRect(), b = t.querySelector('img').getBoundingClientRect();
      return Math.abs(a.width - a.height) < 2 && b.width >= a.width - 3 && b.height >= a.height - 3;
    })), 'miniature quadrate, foto a tutta casella');
    await page.mouse.move(5, 5); await page.waitForTimeout(250);
    ok(await page.evaluate(() => { const b = document.querySelector('#cdImages [data-ci-pick]'); return getComputedStyle(b).backgroundColor === 'rgb(170, 23, 48)'; }),
      '«+ Carica immagini» in evidenza');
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
    ok(/caricata da GIORGIA BONO/.test(await meta(page)), 'chi l’ha caricata');
    await page.keyboard.press('Escape');
    await openClient(page, A, 'PROVA MARIO');
    await openImages(page);
    assert.equal(await tiles(page).count(), ENGINE === 'chromium' ? 3 : 1);
    ok(!/solo sua/.test(await page.innerText('#cdImages')), 'ritorno al primo cliente: solo le sue immagini');

    // Molte immagini: pagine da 60, «Mostra altre» e frecce oltre la pagina caricata.
    await openClient(page, C, 'ARCHIVIO ANNA');
    await openImages(page);
    assert.equal(await tiles(page).count(), 60, 'prima pagina da 60 immagini');
    ok(/62 immagini/.test(await page.innerText('#cdImages .ciHead p')) && /Mostra altre 2/.test(await page.innerText('#cdImages [data-ci-more]')),
      'conteggio totale e «Mostra altre 2»');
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
    ok(await page.locator('#clientInformativeSection').isVisible() === false, 'da Documenti a Immagini');
    await page.evaluate(() => window.optykerClientOpenPage('immagini'));
    ok(await page.locator('#clientDossier button[data-cd-page="immagini"]').getAttribute('aria-current') === 'page', 'apertura anche dal comando delle pagine');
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
    ok(await camera.isVisible(), 'iPad: pulsante «Scatta foto»');
    const [cam] = await Promise.all([pad.waitForEvent('filechooser'), camera.tap()]);
    ok(await cam.element().evaluate((n) => n.getAttribute('capture') === 'environment' && !n.multiple), 'Scatta foto apre la fotocamera posteriore');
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
