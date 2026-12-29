/* Storico acquisti sulla pagina reale della build: Clienti › cliente › Ordini. Accesso e API simulati, nessun dato reale. */
const fs = require('fs'), path = require('path'), assert = require('node:assert/strict'), playwright = require('playwright');
const ENGINE = process.env.ENGINE || 'chromium', SITE = path.resolve(process.argv[2] || '_site'), SHOTS = process.env.SHOTS || '';
const A = 'c1111111-1111-4111-8111-111111111111', B = 'c2222222-2222-4222-8222-222222222222';
const client = (id, name, surname) => ({id, name, surname, phone: '3331234567', email: 'prova@example.com', birth: '1980-01-01', city: 'Lallio', created_at: '2026-11-01T09:00:00Z', updated_at: '2026-11-01T09:00:00Z'});
const CLIENTS = [client(A, 'MARIO', 'PROVA'), client(B, 'LUCIA', 'ESEMPIO')];
const DATA = {[A]: {totals: {count: 3, total: 415, due: 200}, cart: [{title: 'Occhiale · BU-1', variant: 'BU-1', quantity: 1, unit_price: 300, state: 'deposit'}, {title: 'Gocce', quantity: 2, unit_price: 15, state: null}], sales: [
  {id: '1', date: '2026-12-20T10:00:00Z', total: 300, due: 200, paid: 100, method: 'cash', operator: 'MICHAEL MOLOGNI', receipts: ['1284-0005'], payments: [{stage: 'deposit', method: 'cash', amount: 100, date: '2026-12-20T10:00:00Z'}], items: [{title: 'Occhiale · BU-1', variant: 'BU-1', quantity: 1, unit_price: 300, total: 300}]},
  {id: '2', date: '2026-11-20T10:00:00Z', total: 100, due: 0, voided: false, delivered_at: '2026-11-20T10:00:00Z', method: 'card', receipts: [], payments: [], items: [{title: 'PURA CARE', variant: '360 ml / 1', quantity: 2, unit_price: 50, total: 100}]},
  {id: '3', date: '2026-10-20T10:00:00Z', total: 40, due: 0, voided: true, method: 'card', receipts: [], payments: [], items: [{title: 'Progent', quantity: 1, unit_price: 40, total: 40}]},
  {id: '4', date: '2024-07-12T22:00:00Z', total: 15, due: 0, legacy: true, method: 'legacy', receipts: [], payments: [], items: [{title: 'Articoli vari', quantity: 1, unit_price: 15, total: 15}]}]},
  [B]: {totals: {count: 0, total: 0, due: 0}, cart: [], sales: []}};
const cors = {'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*'};
const types = {'.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml'};
async function run(browser, label, viewport) {
  const ctx = await browser.newContext({serviceWorkers: 'block', locale: 'it-IT', viewport}), page = await ctx.newPage(), calls = [], errors = [];
  let fail = true;
  page.on('pageerror', (e) => errors.push(String(e.stack || e)));
  await ctx.route('**/*', async (route) => {
    const req = route.request(), url = new URL(req.url());
    if (url.hostname.endsWith('supabase.co')) {
      if (req.method() === 'OPTIONS') return route.fulfill({status: 204, headers: cors});
      let b = {}; try { b = req.postDataJSON() || {}; } catch (e) { b = {}; }
      const m = (url.pathname.match(/\/rpc\/([a-z_]+)$/) || [])[1];
      let status = 200, data = {ok: true, data: [], rows: [], clients: [], sheets: [], orders: [], messages: []};
      if (m === 'optyker_client_purchases_api') { calls.push(b); if (fail) { fail = false; status = 500; data = {}; } else data = {ok: true, data: DATA[b.p_client_id]}; }
      if (url.pathname.includes('optyker-staff-auth')) data = {ok: true, username: b.username || 'MICHAEL MOLOGNI', needs_password: false, has_email: true};
      if (m === 'optyker_api' && b.p_action === 'list_clients') data = {ok: true, data: CLIENTS};
      if (m === 'optyker_client_sheet_actions' && b.p_action === 'list') data = {ok: true, client_id: b.p_payload && b.p_payload.client_id, data: []};
      if (url.pathname.includes('/rest/v1/') && !m) data = [];
      return route.fulfill({status, headers: cors, contentType: 'application/json', body: JSON.stringify(data)});
    }
    if (/(^|\.)optyker\.it$/.test(url.hostname)) {
      let rel = url.pathname.slice(1); if (!rel || rel.endsWith('/')) rel += 'index.html';
      const f = path.resolve(SITE, rel);
      if (f.startsWith(SITE + path.sep) && fs.existsSync(f) && fs.statSync(f).isFile()) return route.fulfill({status: 200, body: fs.readFileSync(f), contentType: types[path.extname(f)] || 'application/octet-stream'});
      return route.fulfill({status: 404, body: ''});
    }
    return route.fulfill({status: 204, body: ''});
  });
  await page.goto('https://www.optyker.it/', {waitUntil: 'domcontentloaded'});
  const ops = await page.locator('#optykerLoginOperator option').evaluateAll((a) => a.map((o) => o.value).filter(Boolean)), op = ops.find((v) => /michael/i.test(v)) || ops[0];
  for (let i = 0; ; i++) { await page.selectOption('#optykerLoginOperator', ''); await page.selectOption('#optykerLoginOperator', op);
    try { await page.waitForSelector('#optykerAuthPassword', {state: 'visible', timeout: 6000}); break; } catch (e) { if (i === 3) throw e; } }
  await page.fill('#optykerAuthPassword', 'SYNTHETIC_PASSWORD'); await page.click('.optykerLoginButton');
  await page.waitForFunction(() => window.optykerAuthenticated === true && window.OPTYKER_CLIENT_PURCHASES);
  const openClient = async (id, name) => {
    await page.evaluate(() => window.showModule('clients'));
    await page.locator('#clientsPanel').getByText(name).first().click();
    await page.waitForFunction((x) => window.clientCurrentId === x && document.getElementById('clientsPanel').dataset.cdPage === 'schede', id);
  };
  const orders = () => page.locator('#clientDossier button[data-cd-page="ordini"]').click(), box = page.locator('#optykerClientPurchases');
  await openClient(A, 'PROVA MARIO');
  assert.ok(!(await box.count()) || !(await box.isVisible()), 'nascosto fuori da Ordini');
  await orders();
  await page.waitForSelector('#optykerClientPurchases .cpError'); // server non pronto: messaggio e nuovo tentativo
  await box.locator('[data-cp-refresh]').click();
  await page.waitForSelector('#optykerClientPurchases .cpSale');
  const t = (await box.innerText()).replace(/\s+/g, ' ');
  for (const s of ['Adesso nel carrello', 'Acconto versato', 'Da pagare', 'Totale: € 415,00', 'Da saldare: € 200,00', '20/12/2026', 'PURA CARE', '2 × € 50,00', 'Annullato', '13/07/2024', 'Dal vecchio gestionale', 'Scontrino 1284-0005'])
    assert.ok(t.includes(s), label + ': manca «' + s + '» in ' + t);
  assert.ok(await page.locator('#clientOnlineOrdersSection').isVisible(), 'ordini online ancora visibili');
  assert.deepEqual([calls.at(-1).p_client_id, calls.at(-1).p_password], [A, 'SYNTHETIC_PASSWORD']);
  assert.ok(await box.evaluate((e) => e.scrollWidth <= e.clientWidth + 1), 'nessuno scorrimento orizzontale');
  if (SHOTS) { fs.mkdirSync(SHOTS, {recursive: true}); await box.scrollIntoViewIfNeeded(); await page.screenshot({path: path.join(SHOTS, ENGINE + '-' + label + '.png'), fullPage: true}); await box.screenshot({path: path.join(SHOTS, ENGINE + '-' + label + '-riquadro.png')}); }
  await page.locator('#clientDossier button[data-cd-page="documenti"]').click();
  await box.waitFor({state: 'hidden'});
  await openClient(B, 'ESEMPIO LUCIA').catch(async () => { await page.evaluate((id) => window.clientSelect(id), B); await page.waitForFunction((x) => window.clientCurrentId === x, B); });
  await page.waitForTimeout(1500);
  await orders();
  await page.waitForFunction(() => /Nessun acquisto in negozio/.test((document.querySelector('#optykerClientPurchases .cpBody') || {}).innerText || ''));
  assert.ok(!/PURA CARE/.test(await box.innerText()), 'mai i dati del cliente precedente');
  assert.deepEqual(errors.filter((e) => /client-purchases/.test(e)), []);
  await ctx.close();
  console.log(ENGINE + ' ' + label + ': ok');
}
(async () => {
  const browser = await playwright[ENGINE].launch({headless: true});
  try { await run(browser, 'pc', {width: 1440, height: 1000}); await run(browser, 'ipad', {width: 820, height: 1180}); } finally { await browser.close(); }
})().catch((e) => { console.error(e); console.log('::error::' + String(e && e.message || e).replace(/\r?\n/g, ' ').slice(0, 1500)); process.exitCode = 1; });
