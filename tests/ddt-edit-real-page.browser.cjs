/* DDT 20261215 sulla pagina reale della build (_site): intestazione dell'azienda sulla stampa e «Modifica».
   Accesso operatore e API simulati, documenti sintetici, rete esterna bloccata: nessun DDT reale viene letto o scritto.
   Uso: node tests/ddt-edit-real-page.browser.cjs [_site]
   Variabili facoltative: DDT_ENGINE=webkit (motore di Safari), DDT_SCREENSHOTS (cartella per immagini e PDF),
   CHROME_EXECUTABLE_PATH. */
const fs = require('fs'), path = require('path'), assert = require('node:assert/strict');
const playwright = require('playwright');

const SITE = path.resolve(process.argv[2] || '_site');
const ENGINE = process.env.DDT_ENGINE || 'chromium';
const SHOTS = process.env.DDT_SCREENSHOTS || '';
const IPAD_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15';
const TYPES = {'.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml',
  '.json': 'application/json', '.webp': 'image/webp', '.png': 'image/png', '.pdf': 'application/pdf'};
const HEAD = ['OTTICA VISUAL CARE', 'MOLOGNI COMPANY S.R.L.', 'Via Primo Maggio 4 · 24040 Lallio (BG)', 'P.IVA 04679780165',
  'Tel. 331 357 6467 · otticavisualcare.it', 'DOCUMENTO DI TRASPORTO'];

const doc = (id, n, day, extra) => Object.assign({id, document_number: 'DDT-2026-' + n, document_date: day, client_id: null, company_id: null,
  customer_vat: '', customer_fiscal_code: '', reason_detail: '', carrier: '', packages: 1, weight: null, notes: '', source_sale_id: null,
  created_by: 'OPERATORE PROVA', created_at: day + 'T08:30:00Z', updated_at: day + 'T08:30:00Z'}, extra);
const documents = () => [
  doc('11111111-1111-4111-8111-111111111111', '000903', '2026-12-15', {company_id: 'co-1', customer_name: 'Laboratorio Prova Srl', customer_vat: '01234567890',
    destination: 'Via Milano 18, 24121 Bergamo', reason: 'Trasferimento', reason_detail: 'Conto lavorazione', carrier: 'Mittente', status: 'issued',
    items: [{code: '', description: 'Togliere la vite nell\'asta', quantity: 1, unit: 'pz', lot: ''}]}),
  doc('22222222-2222-4222-8222-222222222222', '000902', '2026-12-11', {customer_name: 'Fornitore Lenti Spa', customer_vat: '09876543210',
    destination: 'Via Torino 9, 20100 Milano', reason: 'Reso', reason_detail: 'Lenti difettose', carrier: 'BRT', packages: 2, weight: 1.5, status: 'draft', notes: 'Merce fragile',
    items: [{code: 'LAC-30', description: 'Lenti mensili -2.50', quantity: 6, unit: 'pz', lot: 'L123'}, {code: 'MT-1', description: 'Montatura titanio', quantity: 1, unit: 'pz', lot: ''}]})];
const COMPANIES = [{id: 'co-1', name: 'Laboratorio Prova Srl', vat: '01234567890', fiscal_code: '', address: 'Via Milano 18, 24121 Bergamo'}];

async function login(page, entry) {
  await page.goto('https://www.optyker.it/' + entry, {waitUntil: 'domcontentloaded'});
  const options = await page.locator('#optykerLoginOperator option').evaluateAll((a) => a.map((o) => o.value).filter(Boolean));
  const operator = options.find((v) => /michael/i.test(v)) || options[0];
  // Il campo password compare dopo il controllo dell'utente: se il modulo di accesso non era ancora pronto, si riseleziona.
  for (let i = 0; ; i++) {
    await page.selectOption('#optykerLoginOperator', ''); await page.selectOption('#optykerLoginOperator', operator);
    try { await page.waitForSelector('#optykerAuthPassword', {state: 'visible', timeout: 6000}); break; } catch (e) { if (i === 3) throw e; }
  }
  await page.fill('#optykerAuthPassword', 'SYNTHETIC_PASSWORD'); await page.click('.optykerLoginButton');
  await page.waitForFunction(() => window.optykerAuthenticated === true);
  await page.waitForFunction(() => window.OPTYKER_DDT_EDIT && window.OPTYKER_DDT_EDIT.version === '20261215-ddt-edit2');
  // Subito dopo l'accesso la pagina sistema ancora le colonne (data-optyker-layout): prima, su iPad, l'elenco è altrove.
  await page.waitForFunction(() => document.readyState === 'complete' && document.documentElement.hasAttribute('data-optyker-layout'));
}

async function checkHead(w, number, date) {
  await w.waitForSelector('.head .sellerLogo');
  const h = await w.evaluate(() => {
    const img = document.querySelector('.head .sellerLogo'), page = document.documentElement;
    return {text: document.querySelector('.head').innerText, logo: img.complete && img.naturalWidth === 480 && img.getBoundingClientRect().width === 108,
      fits: page.scrollWidth <= page.clientWidth};
  });
  for (const t of HEAD.concat([number, 'Data ' + date])) assert.ok(h.text.includes(t), 'testata senza «' + t + '»: ' + h.text);
  assert.ok(h.logo, 'logo caricato'); assert.ok(h.fits, 'il documento sta nella finestra');
}

(async () => {
  const browser = await playwright[ENGINE].launch({headless: true,
    ...(ENGINE === 'chromium' && process.env.CHROME_EXECUTABLE_PATH ? {executablePath: process.env.CHROME_EXECUTABLE_PATH} : {})});
  if (SHOTS) fs.mkdirSync(SHOTS, {recursive: true});
  try {
    const runs = [['', 'pc', {viewport: {width: 1440, height: 900}}], ['gestionale-v2/', 'pc', {viewport: {width: 1440, height: 900}}],
      ['gestionale-v3/', 'pc', {viewport: {width: 1440, height: 900}}],
      ['', 'ipad-verticale', {viewport: {width: 820, height: 1180}, userAgent: IPAD_UA, hasTouch: true}],
      ['', 'ipad-orizzontale', {viewport: {width: 1180, height: 820}, userAgent: IPAD_UA, hasTouch: true}]];
    for (const [entry, device, options] of runs) {
      const label = ENGINE + ' · ' + (entry || 'index') + ' · ' + device, touch = !!options.hasTouch;
      const ctx = await browser.newContext({serviceWorkers: 'block', locale: 'it-IT', timezoneId: 'Europe/Rome', ...options});
      let rows = documents(), wait = 0; const updates = [], errors = [];
      ctx.on('page', (p) => p.on('pageerror', (e) => { const s = String(e && e.stack || e); if (/ddt/i.test(s)) errors.push(s); }));
      await ctx.addInitScript(() => { window.__prints = 0; window.print = function () { window.__prints++; }; });
      await ctx.route('**/*', async (route) => {
        const req = route.request(), url = new URL(req.url());
        const cors = {'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'content-type, authorization, apikey', 'Access-Control-Allow-Methods': 'POST,GET,OPTIONS'};
        if (url.hostname.endsWith('supabase.co')) {
          if (req.method() === 'OPTIONS') return route.fulfill({status: 204, headers: cors});
          let b = {}; try { b = req.postDataJSON() || {}; } catch (e) { b = {}; }
          let data = {ok: true, data: [], rows: [], clients: [], sheets: [], orders: [], messages: []};
          if (url.pathname.includes('optyker-staff-auth')) data = {ok: true, username: b.username || 'MICHAEL MOLOGNI', needs_password: false, has_email: true};
          if (url.pathname.includes('optyker-documents-api')) {
            if (b.action === 'list_ddt') data = {ok: true, data: rows};
            if (b.action === 'list_companies') data = {ok: true, data: COMPANIES};
            if (b.action === 'update_ddt') {
              if (wait) await new Promise((r) => setTimeout(r, wait));
              updates.push(b.payload);
              rows = rows.map((r) => r.id === b.payload.id ? Object.assign({}, r, b.payload, {client_id: b.payload.client_id || null, company_id: b.payload.company_id || null,
                weight: b.payload.weight === '' ? null : Number(b.payload.weight), updated_at: '2026-12-15T10:00:00Z'}) : r);
              data = {ok: true, data: rows.find((r) => r.id === b.payload.id)};
            }
          }
          if (url.pathname.includes('/rest/v1/') && !url.pathname.includes('/rpc/')) data = [];
          return route.fulfill({status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify(data)});
        }
        if (/(^|\.)optyker\.it$/.test(url.hostname)) {
          let rel = decodeURIComponent(url.pathname).replace(/^\//, ''); if (!rel || rel.endsWith('/')) rel += 'index.html';
          const file = path.join(SITE, rel);
          if (!file.startsWith(SITE + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return route.fulfill({status: 404, body: ''});
          return route.fulfill({status: 200, contentType: TYPES[path.extname(file)] || 'application/octet-stream', body: fs.readFileSync(file)});
        }
        return route.abort();
      });
      const page = await ctx.newPage();
      page.on('dialog', (d) => d.dismiss());
      const press = (locator) => touch ? locator.tap() : locator.click();
      const shot = async (p, name) => { if (SHOTS && !entry) await p.screenshot({path: path.join(SHOTS, ENGINE + '-' + device + '-' + name + '.png')}); };
      await login(page, entry);
      await page.evaluate(() => window.openOptykerDdt());
      const row = (n) => page.locator('#optykerDdtPanel tbody tr').nth(n);
      await row(1).locator('[data-ddt-edit]').waitFor();
      await shot(page, 'elenco');
      // «Modifica» si vede senza scorrere la tabella di lato, anche con l'iPad in verticale.
      const seen = await page.evaluate(() => {
        document.querySelector('#optykerDdtPanel tbody tr').scrollIntoView({block: 'center', inline: 'nearest'});
        const wrap = document.querySelector('#optykerDdtPanel .optykerDocsTableWrap'), w = wrap.getBoundingClientRect(), b = document.querySelector('#optykerDdtPanel [data-ddt-edit]').getBoundingClientRect();
        const hit = document.elementFromPoint((b.left + b.right) / 2, (b.top + b.bottom) / 2);
        return {inside: b.left >= w.left && b.right <= w.right + 1, scroll: wrap.scrollLeft, hit: !!hit && hit.hasAttribute('data-ddt-edit'),
          where: [b.left, b.top, b.right, b.bottom, w.left, w.right, innerWidth, innerHeight].map(Math.round).join(' ')};
      });
      assert.ok(seen.inside && seen.scroll <= 2 && seen.hit, label + ': Modifica visibile ' + JSON.stringify(seen));

      // 1) Visualizza / Stampa: anteprima con l'intestazione dell'azienda.
      const [view] = await Promise.all([ctx.waitForEvent('page'), press(row(1).locator('[data-ddt-view]'))]);
      await checkHead(view, 'DDT-2026-000902', '11/12/2026');
      assert.match(await view.textContent('body'), /Fornitore Lenti Spa[\s\S]*Via Torino 9, 20100 Milano[\s\S]*Lenti mensili -2\.50[\s\S]*Merce fragile/);
      await shot(view, 'anteprima');
      if (ENGINE === 'chromium' && SHOTS && device === 'pc' && !entry) await view.pdf({path: path.join(SHOTS, 'ddt.pdf'), preferCSSPageSize: true});
      await view.close();

      // 2) Modifica › Salva e stampa: la finestra si apre al tocco e poi contiene il DDT salvato.
      await press(row(0).locator('[data-ddt-edit]'));
      await page.waitForSelector('#optykerDdtEditModal.open');
      assert.equal(await page.textContent('#ddtETitle'), 'Modifica DDT-2026-000903');
      assert.equal(await page.inputValue('#ddtECompany'), 'co-1');
      assert.equal(await page.evaluate(() => document.activeElement.className), 'optykerDdtCard', label + ': nessun campo attivo all\'apertura');
      const card = await page.locator('#optykerDdtEditModal .optykerDdtCard').boundingBox();
      assert.ok(card.x >= 0 && card.x + card.width <= options.viewport.width + 1 && card.y >= 0 && card.y + card.height <= options.viewport.height + 1, label + ': finestra intera sullo schermo');
      await page.fill('#ddtEDestination', 'Via Nuova 5, 24121 Bergamo');
      await page.locator('#ddtEItems .optykerDdtItem .description').fill('Togliere la vite nell\'asta destra');
      await shot(page, 'modifica');
      wait = 500;
      const [print] = await Promise.all([ctx.waitForEvent('page'), press(page.locator('#ddtESavePrint'))]);
      assert.match(await print.textContent('body'), /Salvataggio del DDT…/, label + ': finestra aperta prima della risposta');
      await checkHead(print, 'DDT-2026-000903', '15/12/2026');
      assert.match(await print.textContent('body'), /Via Nuova 5, 24121 Bergamo[\s\S]*Togliere la vite nell'asta destra/);
      await print.waitForFunction(() => window.__prints === 1);
      await print.close();
      assert.equal(updates.length, 1); assert.equal(updates[0].company_id, 'co-1'); assert.equal(updates[0].document_number, undefined);
      await page.waitForFunction(() => !document.querySelector('#optykerDdtEditModal.open'));
      await page.waitForFunction(() => /Via Nuova 5/.test(document.querySelector('#optykerDdtPanel tbody tr').textContent));

      // 3) Le altre sezioni si aprono ancora e l'elenco dei DDT si chiude.
      await page.evaluate(() => window.openOptykerCustomerInvoices());
      assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById('optykerDdtPanel')).display), 'none');
      assert.deepEqual(errors, [], label + ': nessun errore nei DDT');
      await ctx.close();
      console.log('Pagina reale, ' + label + ': intestazione e Modifica DDT verificate');
    }
  } finally { await browser.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
