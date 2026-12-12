/* Scheda LAC 20261212 sulla pagina reale della build (_site): barra «Cerca la lente» per il marchio Commerciale.
   Accesso operatore, API e catalogo del sito simulati (lenti sintetiche): nessun cliente, scheda o ordine reale
   viene letto o scritto. Uso: node tests/lac-commercial-search-real-page.browser.cjs [_site]
   Variabili facoltative: LAC_SEARCH_SCREENSHOTS (cartella per le immagini), CHROME_EXECUTABLE_PATH, BROWSER_PROXY. */
const fs = require('fs'), path = require('path'), assert = require('node:assert/strict');
const {chromium} = require('playwright');

const SITE = path.resolve(process.argv[2] || '_site');
const SHOTS = process.env.LAC_SEARCH_SCREENSHOTS || '';
const CID = 'c1111111-1111-4111-8111-111111111111';
const CLIENT = {id: CID, name: 'MARIO', surname: 'PROVA', phone: '3331234567', email: 'prova@example.com', reference_code: '9001C',
  reference_no: '9001C', birth: '1980-01-01', city: 'Lallio', created_at: '2026-11-01T09:00:00Z', updated_at: '2026-11-01T09:00:00Z'};
// Catalogo del sito simulato: nomi come quelli del listino Commerciale, più tante voci di riempimento.
const NAMES = ['MyDay MiSight 1 Day', '1 Day FUSION Astigma', 'Acuvue OASYS MAX 1 Day', 'Bausch + Lomb ULTRA One',
  'Air Optix HydraGlyde Toric', 'DAILIES TOTAL 1 For Astigmatism', 'Acuvue OASYS MAX 1 Day for astigmatism', 'Biofinity Multifocal Toric',
  'Acuvue oasys', 'DAILIES TOTAL 1', 'Xtensa RX Torica - lenti a contatto morbide mensili', 'Proclear Compatible Toric',
  'Miru 1 Month Toric', 'Biofinity XR Toric', 'Biofinity Toric', '1 Day FUSION', 'Acuvue oasys for Astigmatism', 'Clariti 1 Day'];
for (let i = 1; i <= 70; i++) NAMES.push('Catalogo prova ' + String(i).padStart(2, '0'));
const PRODUCTS = NAMES.map((title, i) => ({id: 9000 + i, title, handle: 'prova-' + i,
  variants: i % 3 ? [{price: (20 + i).toFixed(2)}, {price: (25 + i).toFixed(2)}] : [{price: (20 + i).toFixed(2)}]}));
const PRICE = (title) => 20 + NAMES.indexOf(title);
const euro = (n) => new Intl.NumberFormat('it-IT', {style: 'currency', currency: 'EUR'}).format(n).replace(/\s/g, ' ');
const flat = (s) => String(s).replace(/\s+/g, ' ').trim();

async function login(page) {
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
  await page.waitForFunction(() => window.OPTYKER_LAC_COMMERCIAL_SEARCH && window.OPTYKER_LAC_COMMERCIAL_SEARCH.version === '20261212-lac-search1');
}
// Clienti › PROVA MARIO › nuova scheda LAC › Busta.
async function newLacSheet(page) {
  await page.evaluate(() => window.showModule && window.showModule('clients'));
  await page.locator('#clientsPanel').getByText('PROVA MARIO').first().click();
  await page.waitForFunction((id) => window.clientCurrentId === id, CID);
  await page.evaluate(() => window.clientCreateNewLacSheet());
  await page.waitForFunction(() => { const b = document.getElementById('lacProductBuilder'); return b && b.offsetHeight > 0; });
  await page.click('#lacDocEnvelopeBtn');
  await page.waitForSelector('#lacProductForm', {state: 'visible'});
}
async function brand(page, name) {
  await page.click('#lacBrand' + name);
  await page.waitForFunction((n) => document.getElementById('lacSelectedBrand').textContent.trim() === n, name);
  await page.waitForTimeout(50);
}
const bar = (page, eye) => page.locator('[data-lac-com-search="' + eye + '"]');
const input = (page, eye) => page.locator('[data-lac-com-search="' + eye + '"] input.lacComSearchInput');
const results = (page, eye) => page.locator('#lacComResults' + eye + ' .lacComResult .lacComResultName');
const resultNames = async (page, eye) => (await results(page, eye).evaluateAll((a) => a.map((n) => {
  const c = n.cloneNode(true); c.querySelectorAll('.lacComResultNow').forEach((x) => x.remove()); return c.textContent;
}))).map(flat);

(async () => {
  const html = fs.readFileSync(path.join(SITE, 'index.html'), 'utf8');
  assert.equal((html.match(/id="optykerLacCommercialSearchJs"/g) || []).length, 1, 'modulo caricato una volta');
  const src = html.match(/<script id="optykerLacCommercialSearchJs" defer src="\/(lac-commercial-search\.[0-9a-f]{12}\.js)"><\/script>/);
  assert.ok(src && fs.existsSync(path.join(SITE, src[1])), 'file del modulo pubblicato con la sua impronta');
  for (const alias of ['gestionale-v2', 'gestionale-v3']) assert.equal(fs.readFileSync(path.join(SITE, alias, 'index.html'), 'utf8'), html);

  const browser = await chromium.launch({headless: true, ...(process.env.CHROME_EXECUTABLE_PATH ? {executablePath: process.env.CHROME_EXECUTABLE_PATH} : {}),
    ...(process.env.BROWSER_PROXY ? {proxy: {server: process.env.BROWSER_PROXY}} : {})});
  const errors = [], seen = {catalog: 0};
  async function newPage(options) {
    const context = await browser.newContext({serviceWorkers: 'block', locale: 'it-IT', timezoneId: 'Europe/Rome', ...options});
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(String(e && e.stack || e)));
    page.on('dialog', (d) => d.dismiss());
    await context.route('**/*', async (route) => {
      const req = route.request(), url = new URL(req.url());
      const cors = {'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'content-type, authorization, apikey', 'Access-Control-Allow-Methods': 'POST,GET,OPTIONS'};
      if (url.hostname.endsWith('supabase.co')) {
        if (req.method() === 'OPTIONS') return route.fulfill({status: 204, headers: cors});
        let b = {}; try { b = req.postDataJSON() || {}; } catch (e) { b = {}; }
        let data = {ok: true, data: [], rows: [], clients: [], sheets: [], orders: [], messages: []};
        if (url.pathname.includes('optyker-staff-auth')) data = {ok: true, username: b.username || 'MICHAEL MOLOGNI', needs_password: false, has_email: true};
        const m = url.pathname.match(/\/rest\/v1\/rpc\/([a-z_]+)$/);
        if (m && m[1] === 'optyker_api' && b.p_action === 'list_clients') data = {ok: true, data: [CLIENT]};
        if (m && m[1] === 'optyker_client_sheet_actions' && b.p_action === 'list') data = {ok: true, client_id: CID, data: []};
        if (url.pathname.includes('/rest/v1/') && !url.pathname.includes('/rpc/')) data = [];
        return route.fulfill({status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify(data)});
      }
      if (url.hostname === 'otticavisualcare.it' && url.pathname === '/collections/lenti-a-contatto/products.json') {
        seen.catalog++;
        return route.fulfill({status: 200, headers: {'Access-Control-Allow-Origin': '*'}, contentType: 'application/json', body: JSON.stringify({products: PRODUCTS})});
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
    // Marchio, occhi e risultati aperti nella stessa immagine, senza spostare il fuoco.
    await page.evaluate(() => { const g = document.querySelector('.lacBrandChooser'); window.scrollBy(0, g.getBoundingClientRect().top - 12); });
    const vp = page.viewportSize();
    await page.screenshot({path: path.join(SHOTS, name), clip: {x: 0, y: 0, width: vp.width, height: Math.min(vp.height, 760)}});
  };

  try {
    /* ---------- Computer (mouse e tastiera) ---------- */
    const page = await newPage({viewport: {width: 1440, height: 1000}});
    await login(page);
    await newLacSheet(page);

    // Esoform (marchio iniziale): nessuna barra, menu come prima.
    assert.equal(await bar(page, 'Od').count(), 1, 'una barra per OD');
    assert.equal(await bar(page, 'Os').count(), 1, 'una barra per OS');
    assert.equal(await bar(page, 'Od').isVisible(), false, 'con Esoform la barra non compare');
    for (const b of ['Wave', 'TS']) { await brand(page, b); assert.equal(await bar(page, 'Os').isVisible(), false, 'con ' + b + ' la barra non compare'); }

    // Commerciale: barra sopra ciascun menu, catalogo del sito caricato.
    await brand(page, 'Commerciale');
    assert.equal(seen.catalog, 1, 'catalogo del sito letto una volta');
    assert.match(await page.innerText('#lacCatalogTitle'), /Commerciale · LIVE/);
    for (const eye of ['Od', 'Os']) {
      assert.ok(await bar(page, eye).isVisible(), 'barra visibile per ' + eye);
      assert.equal(await page.evaluate((e) => document.querySelector('[data-lac-com-search="' + e + '"]').nextElementSibling.id, eye), 'lac' + eye + 'Product', 'barra subito sopra il menu ' + eye);
      assert.equal(await input(page, eye).getAttribute('id'), null, 'la barra non ha id e non entra nei dati della scheda');
    }
    assert.equal(await page.locator('#lacOdProduct option').count(), NAMES.length + 1, 'il menu ha ancora tutte le lenti');
    await shot(page, '1-commerciale-barre.png');

    // OD: più parole in qualsiasi ordine, frecce e Invio.
    await input(page, 'Od').click();
    await input(page, 'Od').pressSequentially('toric biof');
    await page.waitForSelector('#lacComResultsOd:not([hidden])');
    assert.deepEqual(await resultNames(page, 'Od'), ['Biofinity Toric', 'Biofinity XR Toric', 'Biofinity Multifocal Toric']);
    assert.equal(await page.locator('#lacComResultsOd .lacComResult').first().locator('mark').count(), 2, 'parole trovate evidenziate');
    assert.equal(flat(await page.innerText('[data-lac-com-search="Od"] .lacComSearchStatus')), '3 lenti trovate');
    await shot(page, '2-od-risultati.png');
    await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown');
    assert.equal(await page.locator('#lacComResultsOd .lacComResult.isActive').count(), 1);
    assert.equal(flat(await page.locator('#lacComResultsOd .lacComResult.isActive .lacComResultName').innerText()), 'Biofinity XR Toric');
    await page.keyboard.press('Enter');
    const xr = PRODUCTS[NAMES.indexOf('Biofinity XR Toric')];
    assert.equal(await page.inputValue('#lacOdProduct'), 'shopify_' + xr.id, 'OD: lente scelta dal menu');
    assert.equal(await input(page, 'Od').inputValue(), '', 'barra svuotata dopo la scelta');
    assert.equal(await page.locator('#lacComResultsOd').isHidden(), true, 'risultati chiusi dopo la scelta');
    assert.equal(flat(await page.innerText('#lacOdPrice')), euro(PRICE('Biofinity XR Toric')), 'prezzo OD aggiornato');
    assert.equal(await page.inputValue('#lacOdCost'), PRICE('Biofinity XR Toric').toFixed(2).replace('.', ','), 'costo OD dal listino');
    assert.equal(flat(await page.innerText('[data-lac-com-search="Od"] .lacComSearchStatus')), 'Lente inserita per OD: Biofinity XR Toric');
    await shot(page, '3-od-scelta.png');

    // OS: clic sulla lente; «1day» trova «1 Day»; «già scelta» se la lente è quella del menu.
    await input(page, 'Os').fill('oasys');
    await page.waitForSelector('#lacComResultsOs:not([hidden])');
    assert.deepEqual((await resultNames(page, 'Os')).slice(0, 2), ['Acuvue oasys', 'Acuvue OASYS MAX 1 Day']);
    await page.locator('#lacComResultsOs .lacComResult').nth(1).click();
    const max = PRODUCTS[NAMES.indexOf('Acuvue OASYS MAX 1 Day')];
    assert.equal(await page.inputValue('#lacOsProduct'), 'shopify_' + max.id, 'OS: lente scelta con il clic');
    assert.equal(flat(await page.innerText('#lacOsPrice')), euro(PRICE('Acuvue OASYS MAX 1 Day')));
    assert.equal(flat(await page.innerText('#lacProductTotal')), euro(PRICE('Biofinity XR Toric') + PRICE('Acuvue OASYS MAX 1 Day')), 'totale OD + OS');
    assert.equal(await page.inputValue('#lacOdProduct'), 'shopify_' + xr.id, 'OD non cambia');
    await input(page, 'Os').fill('1day max');
    await page.waitForSelector('#lacComResultsOs:not([hidden])');
    assert.equal(await page.locator('#lacComResultsOs .lacComResultNow').count(), 1, 'la lente già nel menu è segnata');
    assert.match(await page.locator('#lacComResultsOs .lacComResult').first().innerText(), /già scelta/);

    // Nessun risultato, Esc, clic fuori.
    await input(page, 'Os').fill('zzzz');
    assert.match(await page.innerText('#lacComResultsOs'), /Nessuna lente trovata per «zzzz»/);
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#lacComResultsOs').isHidden(), true, 'Esc chiude i risultati');
    assert.equal(await input(page, 'Os').inputValue(), 'zzzz');
    await page.keyboard.press('Escape');
    assert.equal(await input(page, 'Os').inputValue(), '', 'secondo Esc svuota la barra');
    assert.equal(await page.isVisible('#lacPanel'), true, 'Esc non chiude la scheda');
    await input(page, 'Od').fill('clariti');
    await page.waitForSelector('#lacComResultsOd:not([hidden])');
    await page.click('#lacCatalogTitle');
    assert.equal(await page.locator('#lacComResultsOd').isHidden(), true, 'clic fuori chiude i risultati');
    await page.locator('[data-lac-com-search="Od"] .lacComSearchClear').click();
    assert.equal(await input(page, 'Od').inputValue(), '', 'la × svuota la barra');

    // Scelta a mano nel menu: funziona come prima e toglie il messaggio della barra.
    await page.selectOption('#lacOdProduct', 'shopify_' + PRODUCTS[NAMES.indexOf('Clariti 1 Day')].id);
    assert.equal(flat(await page.innerText('#lacOdPrice')), euro(PRICE('Clariti 1 Day')));
    assert.equal(flat(await page.innerText('[data-lac-com-search="Od"] .lacComSearchStatus')), '');

    // Dati della scheda: lenti scelte sì, testo cercato no.
    await input(page, 'Od').fill('testo-cercato-non-salvato');
    const snap = await page.evaluate(() => window.lacCaptureClientSheet());
    assert.equal(snap.lacState.brand, 'Commerciale');
    assert.equal(snap.lacState.odProductId, 'shopify_' + PRODUCTS[NAMES.indexOf('Clariti 1 Day')].id);
    assert.equal(snap.lacState.osProductId, 'shopify_' + max.id);
    assert.match(snap.lacState.osProductName, /^Acuvue OASYS MAX 1 Day — da /);
    assert.equal(JSON.stringify(snap).includes('testo-cercato-non-salvato'), false, 'il testo cercato non entra nella scheda');
    await page.keyboard.press('Escape'); await page.keyboard.press('Escape');

    // Riapertura di una scheda salvata: menu con le lenti salvate, barre vuote.
    await page.evaluate((s) => window.lacRestoreClientSheet(s), snap);
    await page.waitForFunction((id) => document.getElementById('lacOsProduct').value === id, 'shopify_' + max.id);
    assert.equal(await page.inputValue('#lacOdProduct'), snap.lacState.odProductId);
    await page.evaluate(() => window.lacSwitchTab('product'));
    assert.ok(await bar(page, 'Os').isVisible(), 'barra presente nella scheda riaperta');
    assert.equal(await input(page, 'Os').inputValue(), '');

    // Altro marchio: barre nascoste e svuotate; di nuovo Commerciale: barre pronte.
    await input(page, 'Os').fill('biof');
    await brand(page, 'Esoform');
    assert.equal(await bar(page, 'Os').isVisible(), false, 'con Esoform la barra sparisce');
    assert.equal(await input(page, 'Os').inputValue(), '', 'e si svuota');
    assert.ok(await page.locator('#lacOdProduct option', {hasText: 'Ortok'}).count() > 0, 'menu Esoform invariato');
    await brand(page, 'Commerciale');
    assert.ok(await bar(page, 'Os').isVisible());
    assert.equal(await page.locator('#lacComResultsOs').isHidden(), true);
    await page.close();

    /* ---------- iPad (tocco) ---------- */
    const pad = await newPage({viewport: {width: 1180, height: 820}, hasTouch: true, isMobile: true, deviceScaleFactor: 2});
    await login(pad);
    await newLacSheet(pad);
    await brand(pad, 'Commerciale');
    assert.equal(await input(pad, 'Os').evaluate((n) => getComputedStyle(n).fontSize), '16px', 'su iPad 16px: niente zoom quando si scrive');
    await input(pad, 'Os').tap();
    await input(pad, 'Os').pressSequentially('miru');
    await pad.waitForSelector('#lacComResultsOs:not([hidden])');
    await shot(pad, '4-ipad-risultati.png');
    await pad.locator('#lacComResultsOs .lacComResult').first().tap();
    assert.equal(await pad.inputValue('#lacOsProduct'), 'shopify_' + PRODUCTS[NAMES.indexOf('Miru 1 Month Toric')].id, 'iPad: lente scelta con il tocco');
    assert.equal(flat(await pad.innerText('#lacOsPrice')), euro(PRICE('Miru 1 Month Toric')));
    await shot(pad, '5-ipad-scelta.png');
    await pad.close();

    if (process.env.SHOW_PAGE_ERRORS) console.log(errors.map((e) => e.split('\n').slice(0, 3).join(' | ')));
    const mine = errors.filter((e) => /lac-commercial-search|lacCom|OPTYKER_LAC_COMMERCIAL/i.test(e));
    assert.deepEqual(mine, []);
    console.log(JSON.stringify({ok: true, checks: ['barra solo con Commerciale', 'parole in qualsiasi ordine', 'frecce e Invio', 'clic', 'tocco su iPad',
      'prezzo, costo e totale aggiornati', 'testo cercato fuori dai dati', 'scheda riaperta', 'cambio marchio'], other_page_errors: errors.length}));
  } finally { await browser.close(); }
})().catch((e) => { console.error(e); process.exitCode = 1; });
