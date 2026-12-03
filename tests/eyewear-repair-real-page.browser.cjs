/* Occhiali 20261203 sulla pagina reale della build (_site): riparazione dal raccoglitore del cliente, Laboratorio,
   costo 0 nella scheda LAC e «Consegna senza scontrino» in Cassa. Accesso operatore e API simulati: nessun cliente,
   scheda, carrello o vendita reale viene letto o scritto. Uso: node tests/eyewear-repair-real-page.browser.cjs [_site] */
const fs = require('fs'), path = require('path'), assert = require('node:assert/strict'), crypto = require('crypto');
const {chromium} = require('playwright');

const SITE = path.resolve(process.argv[2] || '_site');
const SHOTS = process.env.EYEWEAR_REPAIR_SCREENSHOTS || '';
const CID = 'c1111111-1111-4111-8111-111111111111';
const CLIENT = {id: CID, name: 'MARIO', surname: 'PROVA', phone: '3331234567', email: 'prova@example.com', reference_code: '9001C',
  reference_no: '9001C', birth: '1980-01-01', city: 'Lallio', created_at: '2026-11-01T09:00:00Z', updated_at: '2026-11-01T09:00:00Z'};
const S = {sheets: [], orders: [], n: 0, calls: [], cart: {client_id: CID, items: [], updated_by: '', updated_at: '2026-12-03T10:00:00.000001+00:00'}};
const now = () => new Date().toISOString();
const money = (v) => Math.round(Number(v) * 100) / 100;

function cartItem(o, s) {
  const old = S.cart.items.find((x) => x.variant_id === 'client_cart:' + o.id) || {};
  return {variant_id: 'client_cart:' + o.id, title: 'Riparazione occhiale · ' + o.reference_code, variant_title: o.reference_code, sku: o.reference_code,
    price: s.data.pricing.total, list_price: s.data.pricing.total, fiscal_vat_code: '', fiscal_item_type: 'goods', quantity: 1, department: old.department ?? null,
    selected: old.selected ?? true, unit_price_override: old.unit_price_override ?? null, source_work_order_id: o.id, source_sheet_id: s.id,
    source_type: 'eyewear_repair', locked_price: true, created_at: o.created_at};
}
function stateOf(s) {
  const o = S.orders.find((x) => x.source_sheet_id === s.id), inCart = !!o && S.cart.items.some((x) => x.variant_id === 'client_cart:' + o.id);
  const reason = !o ? 'Busta non trovata.' : o.status === 'completato' ? 'Riparazione già consegnata.' : !inCart ? 'Riparazione non più nel carrello.' : null;
  return {editable: !reason, reason, order_id: o && o.id, reference_code: s.reference_code, status: o && o.status, in_cart: inCart, sold: false};
}
function repairApi(b) {
  const p = b.p_payload || {};
  S.calls.push(['repair', b.p_action, p]);
  if (b.p_password !== 'SYNTHETIC_PASSWORD') return {ok: false, error: 'Operatore non autorizzato'};
  if (b.p_action === 'get') { const s = S.sheets.find((x) => x.id === p.sheet_id); return s ? {ok: true, data: s, state: stateOf(s)} : {ok: false, error: 'Riparazione non trovata per questo cliente.'}; }
  const lavori = (p.lavori || []).map((l) => ({description: l.description, price: money(l.price)}));
  const data = {sheetType: 'eyewear_repair', sheetLabel: 'Riparazione occhiale', document: 'Riparazione', frame: p.frame, lavori,
    pricing: {total: money(lavori.reduce((t, l) => t + l.price, 0))}, ...(p.notes ? {notes: p.notes} : {})};
  let s, o;
  if (!p.sheet_id) {
    const ref = 'RIP-' + (++S.n) + '/26';
    s = {id: crypto.randomUUID(), client_id: CID, sheet_type: 'eyewear_repair', title: 'Riparazione occhiale · ' + ref, operator: 'MICHAEL MOLOGNI', data,
      created_at: now(), updated_at: now(), reference_code: ref, reference_no: ref, document_type: 'Riparazione', archived_at: null};
    o = {id: crypto.randomUUID(), reference_code: ref, client_id: CID, source_sheet_id: s.id, order_type: 'eyewear_repair', status: p.ready_now ? 'pronto_consegna' : 'da_fare',
      payload: {snapshot: data, summary_text: 'Riparazione'}, created_at: now(), created_by: 'MICHAEL MOLOGNI', status_since: now(), manual_status: !!p.ready_now,
      manual_status_by: '', auto_work_at: now(), auto_ready_at: now()};
    S.sheets.unshift(s); S.orders.unshift(o);
  } else {
    s = S.sheets.find((x) => x.id === p.sheet_id); o = S.orders.find((x) => x.source_sheet_id === s.id);
    if (p.expected_updated_at !== s.updated_at) return {ok: false, error: 'La riparazione è stata modificata nel frattempo: riaprila prima di salvare.'};
    s.data = data; s.updated_at = now(); o.payload.snapshot = data;
  }
  S.cart.items = S.cart.items.filter((x) => x.variant_id !== 'client_cart:' + o.id).concat([cartItem(o, s)]); S.cart.updated_at = now();
  return {ok: true, data: s, order: o, state: stateOf(s), client_cart: S.cart};
}
function freeDeliveryApi(b) {
  const p = b.p_payload || {};
  S.calls.push(['free', b.p_action, p]);
  if (p.expected_cart_updated_at !== S.cart.updated_at) return {ok: false, error: 'Il carrello è cambiato: ricarica la Cassa e riprova.'};
  const keys = (p.lines || []).map((l) => l.variant_id);
  for (const k of keys) {
    const it = S.cart.items.find((x) => x.variant_id === k);
    if (!it || Math.round(Number(it.unit_price_override ?? it.price) * 100) !== 0) return {ok: false, error: 'Voce non a zero'};
  }
  S.cart.items = S.cart.items.filter((x) => !keys.includes(x.variant_id)); S.cart.updated_at = now();
  S.orders.forEach((o) => { if (keys.includes('client_cart:' + o.id)) o.status = 'completato'; });
  return {ok: true, data: {sale: {id: crypto.randomUUID(), client_id: CID, total: 0, due_amount: 0, delivered_at: now(), lines: keys.length}, client_cart: S.cart, orders_completed: keys.length, already: false}};
}
function cashApi(b) {
  const a = b.action, p = b.payload || {};
  if (a === 'client_cart_get') return {ok: true, data: S.cart};
  if (a === 'client_cart_save') {
    const by = new Map(S.cart.items.map((x) => [x.variant_id, x]));
    S.cart.items = (p.items || []).filter((it) => by.has(it.variant_id)).map((it) => ({...by.get(it.variant_id), selected: it.selected !== false,
      unit_price_override: it.unit_price_override ?? null, department: it.department ?? null}));
    S.cart.updated_at = now();
    return {ok: true, data: S.cart};
  }
  if (a === 'quote_lines') {
    const by = new Map(S.cart.items.map((x) => [x.variant_id, x]));
    const lines = (p.lines || []).filter((l) => by.has(l.variant_id)).map((l) => {
      const it = by.get(l.variant_id), price = it.unit_price_override ?? it.price;
      return {variant_id: l.variant_id, title: it.title, quantity: l.quantity, price, list_price: price, total: price * l.quantity, is_client_cart_order: true, department: l.department};
    });
    return {ok: true, data: {ovc_version: '20260910-ovc2', lines, card: null, pricing_scope: 'stored_orders', total: lines.reduce((t, x) => t + x.total, 0)}};
  }
  if (a === 'balance_snapshot') return {ok: true, data: {version: '20260921-balance1', client_id: p.client_id || CID, groups: [], conflicts: [], blockers: []}};
  return {ok: true, data: []};
}
function rpc(name, b) {
  if (name === 'optyker_eyewear_repair_api') return repairApi(b);
  if (name === 'optyker_cash_free_delivery_api') return freeDeliveryApi(b);
  if (name === 'optyker_client_sheet_actions' && b.p_action === 'list') {
    return {ok: true, client_id: CID, data: S.sheets.map((s) => {
      const o = S.orders.find((x) => x.source_sheet_id === s.id);
      return {...s, is_quote: false, converted_order: null, delete_blocked: false, laboratory_order: o ? {id: o.id, reference: o.reference_code, status: o.status} : null};
    })};
  }
  if (name === 'optyker_api') {
    if (b.p_action === 'list_clients') return {ok: true, data: [CLIENT]};
    if (b.p_action === 'list_sheets') return {ok: true, data: S.sheets};
    if (b.p_action === 'list_work_orders') return {ok: true, data: S.orders.map((o) => ({...o, client_name: 'PROVA MARIO', client_reference: '9001C'}))};
  }
  return null;
}

(async () => {
  const html = fs.readFileSync(path.join(SITE, 'index.html'), 'utf8');
  assert.equal((html.match(/id="optykerEyewearRepairJs"/g) || []).length, 1, 'modulo Riparazioni caricato una volta');
  assert.match(html, /OCCHIALI · RIPARAZIONE/);
  assert.match(html, /costReady\('OD'\)/);
  assert.match(fs.readFileSync(path.join(SITE, 'cash-register.js'), 'utf8'), /OPTYKER_CASH_FREE_DELIVERY_20261203/);

  const browser = await chromium.launch({headless: true, ...(process.env.CHROME_EXECUTABLE_PATH ? {executablePath: process.env.CHROME_EXECUTABLE_PATH} : {})});
  const context = await browser.newContext({viewport: {width: 1440, height: 1000}, serviceWorkers: 'block', locale: 'it-IT', timezoneId: 'Europe/Rome'});
  const page = await context.newPage(), errors = [], dialogs = [];
  let acceptDialogs = false;
  page.on('pageerror', (e) => errors.push(String(e && e.stack || e)));
  page.on('dialog', (d) => { dialogs.push(d.message()); return acceptDialogs ? d.accept() : d.dismiss(); });
  await context.route('**/*', async (route) => {
    const req = route.request(), url = new URL(req.url());
    const cors = {'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'content-type, authorization, apikey', 'Access-Control-Allow-Methods': 'POST,GET,OPTIONS'};
    if (url.hostname.endsWith('supabase.co')) {
      if (req.method() === 'OPTIONS') return route.fulfill({status: 204, headers: cors});
      let b = {}; try { b = req.postDataJSON() || {}; } catch (e) { b = {}; }
      let data = {ok: true, data: [], rows: [], clients: [], sheets: [], orders: [], messages: []};
      if (url.pathname.includes('optyker-staff-auth')) data = {ok: true, username: b.username || 'MICHAEL MOLOGNI', needs_password: false, has_email: true};
      else if (url.pathname.endsWith('/optyker-cash-register-api-v2')) data = cashApi(b);
      const m = url.pathname.match(/\/rest\/v1\/rpc\/([a-z_]+)$/);
      if (m) { const x = rpc(m[1], b); if (x) data = x; }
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
  const shot = async (name) => { if (SHOTS) { fs.mkdirSync(SHOTS, {recursive: true}); await page.screenshot({path: path.join(SHOTS, name)}); } };
  try {
    await page.goto('https://www.optyker.it/', {waitUntil: 'domcontentloaded'});
    const opts = await page.locator('#optykerLoginOperator option').evaluateAll((a) => a.map((o) => o.value).filter(Boolean));
    const op = opts.find((v) => /michael/i.test(v)) || opts[0];
    // Il campo password compare dopo il controllo dell'utente: se il modulo di accesso non era ancora pronto, si riseleziona.
    for (let i = 0; ; i++) {
      await page.selectOption('#optykerLoginOperator', ''); await page.selectOption('#optykerLoginOperator', op);
      try { await page.waitForSelector('#optykerAuthPassword', {state: 'visible', timeout: 6000}); break; } catch (e) { if (i === 3) throw e; }
    }
    await page.fill('#optykerAuthPassword', 'SYNTHETIC_PASSWORD'); await page.click('.optykerLoginButton');
    await page.waitForFunction(() => window.optykerAuthenticated === true);
    await page.waitForFunction(() => window.OPTYKER_REPAIR && window.OPTYKER_REPAIR.version === '20261203-repair1');

    // Clienti › Schede cliente › Occhiali › + Nuova riparazione
    await page.evaluate(() => window.showModule && window.showModule('clients'));
    await page.locator('#clientsPanel').getByText('PROVA MARIO').first().click();
    await page.click('[data-cd-type="eyewear"]');
    await page.waitForSelector('#clientDossier .cdBinderHead [data-rip-new]');
    await page.click('#clientDossier .cdBinderHead [data-rip-new]');
    await page.waitForSelector('#optykerRepairOverlay .ripDialog');
    await page.fill('#ripBrand', 'Persol'); await page.fill('#ripModel', '714');
    await page.click('[data-rip-quick="Saldatura"]'); await page.keyboard.type('25');
    await page.click('[data-rip-quick="Sostituzione viti"]'); await page.keyboard.type('0');
    await page.keyboard.press('Tab');
    assert.equal(await page.innerText('#ripTotal'), '25,00 €');
    await page.click('[data-rip="add"]'); await page.keyboard.type('Pulizia');
    await page.click('[data-rip="save"]');
    assert.equal(await page.innerText('#ripStatus'), 'Lavoro 3 («Pulizia»): scrivi il prezzo, anche 0.');
    assert.equal(S.calls.filter((c) => c[1] === 'save').length, 0, 'nessun salvataggio con un prezzo mancante');
    await page.locator('.ripLine').nth(2).locator('.ripAmount').fill('0');
    await shot('riparazione-compilata.png');
    await page.click('[data-rip="save"]');
    await page.waitForFunction(() => /RIP-1\/26/.test(document.querySelector('#optykerRepairOverlay .ripRef').textContent));
    const saved = S.calls.filter((c) => c[1] === 'save')[0][2];
    assert.deepEqual(saved.lavori, [{description: 'Saldatura', price: 25}, {description: 'Sostituzione viti', price: 0}, {description: 'Pulizia', price: 0}]);
    assert.equal(saved.client_id, CID); assert.equal(saved.frame.brand, 'Persol'); assert.equal(saved.ready_now, false);
    assert.match(await page.innerText('#ripStatus'), /RIP-1\/26 salvata: è in Laboratorio e nel carrello del cliente/);
    await shot('riparazione-salvata.png');
    await page.click('[data-rip="close"]');
    await page.waitForFunction(() => { const t = document.querySelector('#clientDossier [role="tab"][aria-selected="true"]'); return t && /RIP-1\/26/.test(t.textContent); });

    // Modifica dal raccoglitore: la riparazione si apre nella sua finestra, non nel modulo Occhiali
    await page.click('#clientDossier [data-cd-edit]');
    await page.waitForSelector('#optykerRepairOverlay');
    await page.waitForFunction(() => !document.querySelector('#optykerRepairOverlay [data-rip="save"]').disabled);
    await page.locator('.ripLine').nth(0).locator('.ripAmount').fill('0');
    await page.click('[data-rip="save"]');
    await page.waitForFunction(() => /Modifiche salvate in RIP-1\/26/.test(document.getElementById('ripStatus').textContent));
    assert.equal(await page.innerText('#ripTotalHint'), 'A costo zero: in cassa farai solo la consegna, senza scontrino.');
    assert.equal(S.cart.items[0].price, 0);
    await page.click('[data-rip="close"]');

    // Laboratorio: etichetta e lavori della riparazione
    await page.evaluate(() => window.openLaboratory());
    await page.waitForSelector('#labOrdersList .labCard', {state: 'attached'});
    const card = await page.locator('#labOrdersList .labCard').first().innerText();
    assert.match(card, /OCCHIALI · RIPARAZIONE/); assert.match(card, /Lavoro · Saldatura · 0,00 €/); assert.match(card, /Totale · 0,00 €/);
    await shot('laboratorio.png');

    // Scheda LAC: 0,00 accettato, costo vuoto no
    const lac = await page.evaluate(() => {
      const seen = [], orig = window.alert; window.alert = (m) => seen.push(m);
      const sel = document.getElementById('lacOdProduct'), cost = document.getElementById('lacOdCost'), os = document.getElementById('lacOsProduct');
      const o = document.createElement('option'); o.value = 'TEST'; o.textContent = 'Lente di prova'; sel.appendChild(o); sel.value = 'TEST'; if (os) os.value = '';
      const out = {};
      for (const v of ['', '0,00', 'abc']) { seen.length = 0; cost.value = v; window.lacContinueToData(); out[v || 'vuoto'] = seen.slice(); }
      window.alert = orig; sel.removeChild(o); return out;
    });
    assert.deepEqual(lac, {vuoto: ['Scrivi il costo per OD: va bene anche 0,00.'], '0,00': [], abc: ['Scrivi il costo per OD: va bene anche 0,00.']});

    // Cassa: con la sola riparazione a € 0 al posto di «Incassa» c'è «Consegna senza scontrino»
    await page.evaluate((id) => window.openOptykerCash(id), CID);
    await page.waitForFunction(() => { const b = document.getElementById('optykerCashFreeDeliveryBtn'); return b && b.offsetParent && !b.disabled; }, null, {timeout: 15000});
    assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById('optykerCashCheckoutBtn')).display), 'none');
    assert.equal((await page.innerText('#optykerCashTotal')).replace(/\s+/g, ' '), '0,00 €'); // spazio non separabile di Intl
    await shot('cassa-consegna-senza-scontrino.png');
    acceptDialogs = true;
    await page.click('#optykerCashFreeDeliveryBtn');
    await page.waitForFunction(() => document.querySelectorAll('#optykerCashCartItems .optykerCashCartItemTitle').length === 0, null, {timeout: 10000});
    acceptDialogs = false;
    const free = S.calls.filter((c) => c[0] === 'free');
    assert.equal(free.length, 1);
    assert.deepEqual(free[0][2].lines, [{variant_id: 'client_cart:' + S.orders[0].id, quantity: 1}]);
    assert.equal(free[0][2].client_id, CID); assert.match(free[0][2].request_id, /^[0-9a-f-]{36}$/);
    assert.ok(dialogs.some((d) => /Consegna senza scontrino · totale € 0,00/.test(d)), 'conferma prima della consegna');
    assert.equal(S.orders[0].status, 'completato');
    assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById('optykerCashCheckoutBtn')).display === 'none'), false, 'Incassa di nuovo disponibile');

    const mine = errors.filter((e) => /eyewear-repair|optykerRepair|freeDelivery|OPTYKER_REPAIR/i.test(e));
    assert.deepEqual(mine, []);
    console.log(JSON.stringify({ok: true, checks: ['nuova riparazione dal raccoglitore', 'prezzo mancante bloccato, 0 accettato', 'RIP-1/26 salvata',
      'modifica nella finestra della riparazione', 'Laboratorio: OCCHIALI · RIPARAZIONE', 'costo 0 nella scheda LAC', 'Cassa: consegna senza scontrino'],
      other_page_errors: errors.length}));
  } finally { await browser.close(); }
})().catch((e) => { console.error(e); process.exitCode = 1; });
