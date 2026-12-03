/* Amministrazione › Prima nota (prima-nota.js) su una pagina sintetica: riporto, totali, giorni, pagamenti misti,
   cassa contanti, Excel del mese e di tutti i mesi, sessione scaduta. API simulata con dati di prova (nessun dato reale). */
const fs = require('fs'), path = require('path'), assert = require('node:assert/strict');
const {chromium} = require('playwright');
const fx = require('./prima-nota-fixture.cjs');

const ROOT = path.resolve(__dirname, '..');
const API = 'https://whgziwaegjzqsgcntesr.supabase.co/functions/v1/optyker-prima-nota-api';
const PAGE = '<!doctype html><html lang="it"><head><meta charset="utf-8"><title>Prima nota · test</title></head><body>' +
  '<nav id="moduleNav"><div id="optykerBillingNavGroup"><button id="optykerBillingMainNav" type="button">Fatturazione</button>' +
  '<button id="otkCorrNav" class="moduleBtn" type="button">Corrispettivi</button><button id="otkTurnNav" class="moduleBtn" type="button">Fatturato e incassi</button>' +
  '<button id="optykerAdminCashNav" class="moduleBtn" type="button">Chiusure cassa</button><button id="optykerBillingSettingsNav" class="moduleBtn" type="button">⚙ Impostazioni</button></div></nav>' +
  '<main><div class="panel" id="optykerBillingPanel">Fatture emesse</div></main>' +
  '<script>window.OPTYKER_BILLING_ADMIN=true;sessionStorage.setItem("optyker_billing_admin_token",localStorage.getItem("pnToken")||"SYNTHETIC_ADMIN_TOKEN");</script>' +
  '<script src="/prima-nota.js"></script></body></html>';

(async () => {
  const browser = await chromium.launch({headless: true, ...(process.env.CHROME_EXECUTABLE_PATH ? {executablePath: process.env.CHROME_EXECUTABLE_PATH} : {})});
  const context = await browser.newContext({viewport: {width: 1366, height: 900}, locale: 'it-IT', timezoneId: 'Europe/Rome', acceptDownloads: true});
  const page = await context.newPage(), errors = [], calls = [];
  page.on('pageerror', (e) => errors.push(String(e && e.stack || e)));
  await context.route('**/*', async (route) => {
    const req = route.request(), url = req.url();
    if (url.startsWith(API)) {
      if (req.method() === 'OPTIONS') return route.fulfill({status: 204, headers: {'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'content-type, authorization'}});
      const body = req.postDataJSON() || {};
      calls.push(body.payload || {});
      const r = fx.handle(body, req.headers()['authorization']);
      return route.fulfill({status: r.status, contentType: 'application/json', headers: {'Access-Control-Allow-Origin': '*'}, body: JSON.stringify(r.body)});
    }
    const u = new URL(url);
    if (u.hostname === 'optyker.test' && u.pathname === '/') return route.fulfill({status: 200, contentType: 'text/html; charset=utf-8', body: PAGE});
    if (u.hostname === 'optyker.test' && u.pathname === '/prima-nota.js') return route.fulfill({status: 200, contentType: 'text/javascript', body: fs.readFileSync(path.join(ROOT, 'prima-nota.js'))});
    return route.abort();
  });
  const text = (sel) => page.locator(sel).innerText();
  const headers = () => page.locator('#opnDays thead th').allInnerTexts();
  async function cellOf(rowSel, header) {
    const hs = (await headers()).map((h) => h.trim().toUpperCase()), i = hs.indexOf(header.toUpperCase());
    assert.ok(i >= 0, 'colonna ' + header + ' presente: ' + hs.join(', '));
    return (await page.locator(rowSel + ' td').nth(i).innerText()).trim();
  }
  async function download(kind) {
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('[data-export="' + kind + '"]')]);
    const file = await dl.path();
    return {name: dl.suggestedFilename(), book: fx.readXlsx(fs.readFileSync(file))};
  }
  try {
    await page.goto('https://optyker.test/', {waitUntil: 'domcontentloaded'});
    await page.waitForSelector('#optykerPrimaNotaNav');
    assert.equal(await page.evaluate(() => document.getElementById('optykerPrimaNotaNav').previousElementSibling.id), 'otkTurnNav', 'Prima nota subito dopo Fatturato e incassi');

    await page.click('#optykerPrimaNotaNav');
    await page.waitForSelector('#optykerPrimaNotaPanel #opnDays');
    assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById('optykerBillingPanel')).display), 'none', 'Fatturazione nascosta');
    assert.ok(await page.evaluate(() => document.getElementById('optykerPrimaNotaNav').classList.contains('active')));

    // Novembre 2026: riporto dal 1° gennaio, giorni, totale e progressivo da riportare.
    await page.selectOption('#opnYear', '2026');
    await page.selectOption('#opnMonth', '11');
    await page.waitForSelector('tr[data-day="2026-11-02"]');
    assert.equal(calls.at(-1).from, '2026-11-01'); assert.equal(calls.at(-1).to, '2026-11-30'); assert.equal(calls.at(-1).movements, true);
    assert.match(await text('.opnKpiMain'), /10\.829,00 €/);
    assert.match(await text('.opnKpiMain'), /4 giorni · 10 pagamenti/);
    const hs = (await headers()).map((h) => h.trim());
    assert.deepEqual(hs, ['GIORNO', 'CONTANTI', 'POS / CARTE', 'PAGODIL', 'ALMA', 'BONIFICO', 'FOCUS', 'TOTALE GIORNO', 'PROGRESSIVO 2026'], 'colonne visibili: ' + hs.join(', '));
    assert.equal(await cellOf('#opnDays tr.opnCarry', 'Contanti'), '50,00 €');
    assert.equal(await cellOf('#opnDays tr.opnCarry', 'Focus'), '2.500,00 €');
    assert.equal(await cellOf('#opnDays tr.opnCarry', 'Totale giorno'), '4.050,00 €');
    assert.match(await text('#opnDays tr.opnCarry td:first-child'), /Dal 1° gennaio al 31\/10\/2026/);
    assert.equal(await cellOf('tr[data-day="2026-11-02"]', 'Contanti'), '100,00 €');
    assert.equal(await cellOf('tr[data-day="2026-11-02"]', 'Progressivo 2026'), '4.650,00 €');
    // Pagamento misto: 450 in Contanti e 1.800 in POS / Carte.
    assert.equal(await cellOf('tr[data-day="2026-11-07"]', 'Contanti'), '450,00 €');
    assert.equal(await cellOf('tr[data-day="2026-11-07"]', 'POS / Carte'), '1.800,00 €');
    assert.equal(await cellOf('#opnDays tr.opnTot', 'Totale giorno'), '10.829,00 €');
    assert.equal(await cellOf('#opnDays tr.opnTot', 'PagoDil'), '5.000,00 €');
    assert.equal(await cellOf('#opnDays tr.opnOut', 'Totale giorno'), '14.879,00 €');
    assert.equal(await cellOf('#opnDays tr.opnOut', 'Contanti'), '910,00 €');
    assert.match(await text('#opnDays tr.opnOut td:first-child'), /a dicembre 2026/);
    assert.match(await text('#opnMain'), /Fino al 12\/09\/2026 la cassa era su Focus/);

    // Dettaglio del giorno (anche da tastiera).
    await page.focus('tr[data-day="2026-11-07"]'); await page.keyboard.press('Enter');
    await page.waitForSelector('#opnDetail');
    assert.match(await text('#opnDetail'), /sabato 7 novembre 2026/);
    assert.match(await text('#opnDetail'), /Contanti 450,00 € \+ POS \/ Carte 1\.800,00 €/);
    assert.match(await text('#opnDetail'), /Saldo alla consegna/);

    // Cassa contanti dalle chiusure.
    assert.match(await text('#opnCash'), /Fondo riportato dal 31\/10\/2026: 70,00 €/);
    assert.match(await text('#opnCashTbl'), /Registrati dopo la chiusura: \+50,00 €/);
    assert.match(await text('#opnCashTbl'), /Chiusura non fatta/);
    assert.match(await text('#opnCashTbl'), /Ammanco/);

    // Mesi: frecce e limiti (primo mese registrato, mese corrente).
    await page.click('[data-go="prev"]'); await page.waitForSelector('tr[data-day="2026-10-05"]');
    assert.equal(await page.inputValue('#opnMonth'), '10');
    await page.selectOption('#opnMonth', '1'); await page.waitForSelector('tr[data-day="2026-01-15"]');
    assert.ok(await page.locator('[data-go="prev"]').isDisabled(), 'gennaio 2026 è il primo mese registrato');
    assert.match(await text('#opnDays tr.opnCarry td:first-child'), /Inizio anno 2026/);
    await page.click('[data-go="today"]'); await page.waitForSelector('#opnDays');
    assert.ok(await page.locator('[data-go="next"]').isDisabled(), 'niente mesi futuri');

    // Excel: «Scarica tutto» è il pulsante principale; accanto l'anno e il solo mese visualizzato.
    await page.selectOption('#opnYear', '2026'); await page.selectOption('#opnMonth', '11'); await page.waitForSelector('tr[data-day="2026-11-02"]');
    assert.deepEqual((await page.locator('#opnMain [data-export]').allInnerTexts()).map((t) => t.trim()), ['Scarica tutto', 'Anno 2026', 'Solo novembre 2026']);
    assert.equal(await page.locator('#opnMain .opnBtnPrimary[data-export]').getAttribute('data-export'), 'all');
    // Excel del mese: foglio con riporto, totale e da riportare (formule), movimenti e cassa contanti.
    const before = calls.length;
    const month = await download('month');
    assert.equal(calls.length, before, 'il mese già aperto non viene richiesto di nuovo');
    assert.equal(month.name, 'Prima nota Novembre 2026.xlsx');
    assert.deepEqual(month.book.names, ['Novembre 2026', 'Movimenti', 'Cassa contanti']);
    const nov = month.book.sheets['Novembre 2026'];
    assert.equal(nov.A5.v, 'Riporto'); assert.equal(nov.C5.v, 50); assert.equal(nov.J5.v, 2500);
    assert.equal(nov.K5.f, 'SUM(C5:J5)'); assert.equal(nov.K5.v, 4050);
    const tot = fx.rowOf(nov, 'Totale novembre 2026'), out = fx.rowOf(nov, 'Da riportare');
    assert.ok(tot && out === tot + 1);
    assert.equal(nov['K' + tot].v, 10829); assert.equal(nov['K' + tot].f, 'SUM(K6:K' + (tot - 1) + ')');
    assert.equal(nov['K' + out].v, 14879); assert.equal(nov['K' + out].f, 'K5+K' + tot);
    assert.equal(nov['L' + (tot - 1)].f, 'L' + (tot - 2) + '+K' + (tot - 1), 'progressivo giorno per giorno');
    const mov = month.book.sheets.Movimenti, mtot = fx.rowOf(mov, 'Totale');
    assert.equal(mov['N' + mtot].v, 10829);
    const mixed = Object.keys(mov).find((r) => /^F\d+$/.test(r) && /\+/.test(String(mov[r].v)));
    const mr = mixed.slice(1);
    assert.equal(mov['G' + mr].v, 450); assert.equal(mov['H' + mr].v, 1800); assert.equal(mov['N' + mr].v, 2250);
    const cash = month.book.sheets['Cassa contanti'];
    assert.match(JSON.stringify(cash), /Registrati dopo la chiusura/);
    assert.match(month.book.files['xl/workbook.xml'], /fullCalcOnLoad="1"/);

    // Excel di tutti i mesi: riepilogo per mese con totale dell'anno, un foglio per mese, movimenti.
    const all = await download('all');
    assert.equal(calls.at(-1).from, '2026-01-15');
    assert.match(all.name, /^Prima nota completa gennaio 2026 - .+\.xlsx$/);
    assert.equal(all.book.names[0], 'Riepilogo');
    for (const n of ['Gennaio 2026', 'Settembre 2026', 'Ottobre 2026', 'Novembre 2026', 'Dicembre 2026', 'Movimenti', 'Cassa contanti']) assert.ok(all.book.names.includes(n), 'foglio ' + n);
    const rie = all.book.sheets.Riepilogo, y = fx.rowOf(rie, 'Totale 2026');
    assert.equal(rie['J' + y].v, 14999);
    const novRow = fx.rowOf(rie, 'Novembre 2026');
    assert.equal(rie['K' + novRow].v, 14879, 'progressivo 2026 a fine novembre');
    const allNov = all.book.sheets['Novembre 2026'];
    assert.equal(allNov.K5.v, 4050, 'riporto calcolato anche nel file completo');

    // Sessione di Amministrazione scaduta: messaggio chiaro, niente numeri.
    await page.evaluate(() => localStorage.setItem('pnToken', 'TOKEN_SCADUTO'));
    await page.reload({waitUntil: 'domcontentloaded'});
    await page.waitForSelector('#optykerPrimaNotaNav'); await page.click('#optykerPrimaNotaNav');
    await page.waitForSelector('#opnMain .opnErr');
    assert.match(await text('#opnMain .opnErr'), /Sessione di Amministrazione scaduta/);
    await page.evaluate(() => localStorage.removeItem('pnToken'));

    if (process.env.PRIMA_NOTA_SCREENSHOT) {
      await page.reload({waitUntil: 'domcontentloaded'});
      await page.waitForSelector('#optykerPrimaNotaNav'); await page.click('#optykerPrimaNotaNav');
      await page.selectOption('#opnYear', '2026'); await page.selectOption('#opnMonth', '11'); await page.waitForSelector('tr[data-day="2026-11-02"]');
      await page.screenshot({path: process.env.PRIMA_NOTA_SCREENSHOT, fullPage: true});
    }
    assert.deepEqual(errors, []);
    console.log('Prima nota: riporto, giorni, misti, cassa contanti, Excel mese e completo, sessione scaduta OK');
  } finally {
    await browser.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });
