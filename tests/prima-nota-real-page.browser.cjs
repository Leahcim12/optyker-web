/* Amministrazione › Prima nota sulla pagina reale della build (_site): voce nella barra, pagina che resta aperta
   nonostante il controllo periodico dell'Amministrazione, cambio di sezione, Excel.
   Accesso di Amministrazione e API simulati: nessun dato reale viene letto. Uso: node tests/prima-nota-real-page.browser.cjs [_site] */
const fs = require('fs'), path = require('path'), assert = require('node:assert/strict');
const {chromium} = require('playwright');
const fx = require('./prima-nota-fixture.cjs');

const SITE = path.resolve(process.argv[2] || '_site');
const TYPES = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml'};

(async () => {
  const html = fs.readFileSync(path.join(SITE, 'index.html'), 'utf8');
  assert.equal((html.match(/id="optykerPrimaNotaJs"/g) || []).length, 1, 'modulo Prima nota caricato una volta');
  assert.match(fs.readFileSync(path.join(SITE, 'billing-admin.js'), 'utf8'), /optykerPrimaNotaNav:'optykerPrimaNotaPanel'/, 'Prima nota tra le sezioni di Amministrazione');

  const browser = await chromium.launch({headless: true, ...(process.env.CHROME_EXECUTABLE_PATH ? {executablePath: process.env.CHROME_EXECUTABLE_PATH} : {})});
  const context = await browser.newContext({viewport: {width: 1366, height: 950}, serviceWorkers: 'block', locale: 'it-IT', timezoneId: 'Europe/Rome', acceptDownloads: true});
  await context.addInitScript(() => { try { sessionStorage.setItem('optyker_billing_admin_token', 'SYNTHETIC_ADMIN_TOKEN'); } catch (e) {} });
  const page = await context.newPage(), errors = [], calls = [];
  page.on('pageerror', (e) => errors.push(String(e && e.message || e)));
  page.on('dialog', (d) => d.dismiss());
  await context.route('**/*', async (route) => {
    const req = route.request(), url = new URL(req.url());
    const cors = {'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'content-type, authorization, apikey', 'Access-Control-Allow-Methods': 'POST,GET,OPTIONS'};
    if (url.hostname.endsWith('supabase.co')) {
      if (req.method() === 'OPTIONS') return route.fulfill({status: 204, headers: cors});
      let b = {}; try { b = req.postDataJSON() || {}; } catch (e) { b = {}; }
      if (url.pathname.endsWith('/optyker-prima-nota-api')) {
        calls.push(b.payload || {});
        const r = fx.handle(b, req.headers()['authorization']);
        return route.fulfill({status: r.status, headers: cors, contentType: 'application/json', body: JSON.stringify(r.body)});
      }
      let data = {ok: true, data: [], rows: [], invoices: [], provider: {connected: false}};
      if (url.pathname.includes('/rest/v1/') && !url.pathname.includes('/rpc/')) data = [];
      return route.fulfill({status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify(data)});
    }
    if (['www.optyker.it', 'optyker.it'].includes(url.hostname)) {
      let rel = url.pathname.replace(/^\//, ''); if (!rel || rel.endsWith('/')) rel += 'index.html';
      const file = path.resolve(SITE, rel);
      if (file.startsWith(SITE + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile()) {
        return route.fulfill({status: 200, body: fs.readFileSync(file), contentType: TYPES[path.extname(file)] || 'application/octet-stream'});
      }
      return route.fulfill({status: 404, body: ''});
    }
    return route.fulfill({status: 204, body: ''});
  });
  const shown = (id) => page.evaluate((x) => { const e = document.getElementById(x); return !!e && getComputedStyle(e).display !== 'none'; }, id);
  try {
    await page.goto('https://www.optyker.it/', {waitUntil: 'domcontentloaded'});
    await page.waitForFunction(() => window.OPTYKER_BILLING_ADMIN === true, null, {timeout: 20000});
    await page.waitForSelector('#optykerBillingNavGroup #optykerPrimaNotaNav', {timeout: 15000});
    await page.waitForFunction(() => { const b = document.getElementById('optykerPrimaNotaNav'); return b && b.previousElementSibling && b.previousElementSibling.id === 'otkTurnNav'; }, null, {timeout: 8000});

    await page.click('#optykerPrimaNotaNav');
    await page.waitForSelector('#optykerPrimaNotaPanel #opnDays', {timeout: 10000});
    await page.waitForTimeout(2200); // tre giri del controllo periodico dell'Amministrazione (700 ms)
    assert.ok(await shown('optykerPrimaNotaPanel'), 'la Prima nota resta aperta');
    assert.ok(!(await shown('optykerBillingPanel')), 'la Fatturazione resta nascosta');

    await page.selectOption('#opnYear', '2026'); await page.selectOption('#opnMonth', '11');
    await page.waitForSelector('tr[data-day="2026-11-21"]');
    assert.match(await page.locator('.opnKpiMain').innerText(), /10\.829,00 €/);
    assert.match(await page.locator('#opnDays tr.opnOut').innerText(), /14\.879,00 €/);
    await page.click('tr[data-day="2026-11-21"]');
    await page.waitForSelector('#opnDetail');
    assert.match(await page.locator('#opnDetail').innerText(), /Fattura richiesta/);
    if (process.env.PRIMA_NOTA_REAL_SCREENSHOT) await page.screenshot({path: process.env.PRIMA_NOTA_REAL_SCREENSHOT, fullPage: true});

    // Altra sezione e ritorno.
    await page.click('#optykerAdminCashNav');
    await page.waitForTimeout(1500);
    assert.ok(!(await shown('optykerPrimaNotaPanel')), 'Chiusure cassa sostituisce la Prima nota');
    assert.ok(!(await page.evaluate(() => document.getElementById('optykerPrimaNotaNav').classList.contains('active'))));
    await page.click('#optykerPrimaNotaNav');
    await page.waitForTimeout(1500);
    assert.ok(await shown('optykerPrimaNotaPanel'), 'di nuovo la Prima nota');

    // Excel di un anno dalla pagina reale.
    await page.waitForSelector('#opnDays');
    await page.selectOption('#opnExportKind', 'year');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('[data-act="excel"]')]);
    const book = fx.readXlsx(fs.readFileSync(await dl.path()));
    assert.match(dl.suggestedFilename(), /^Prima nota \d{4}\.xlsx$/);
    assert.equal(book.names[0], 'Riepilogo');
    assert.ok(book.names.includes('Movimenti') && book.names.includes('Cassa contanti'));
    assert.ok(calls.every((c) => /^\d{4}-\d{2}-\d{2}$/.test(c.from) && /^\d{4}-\d{2}-\d{2}$/.test(c.to)));

    assert.deepEqual(errors.filter((e) => /prima.?nota|opn/i.test(e)), [], 'nessun errore del modulo');
    console.log('Prima nota sulla pagina reale: voce in Amministrazione, pagina stabile, cambio sezione ed Excel OK');
  } finally {
    await browser.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });
