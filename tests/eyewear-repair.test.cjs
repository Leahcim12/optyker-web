/* Riparazioni occhiale 20261203: funzioni pure del modulo (prezzi scritti a mano, importi, righe del Laboratorio,
   stampa) e forma delle modifiche alla pagina (scheda LAC, Laboratorio, Cassa). Uso: node --test tests/eyewear-repair.test.cjs */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');

function loadModule() {
  const el = () => ({ appendChild() {}, setAttribute() {}, addEventListener() {}, style: {} });
  const document = { readyState: 'complete', head: el(), body: el(), getElementById: () => null, querySelector: () => null,
    querySelectorAll: () => [], createElement: el, addEventListener() {}, removeEventListener() {}, hidden: false };
  const window = { document, optykerAuthenticated: false, setInterval() {}, addEventListener() {} };
  window.window = window;
  const ctx = vm.createContext({ window, document, setInterval() {}, setTimeout, clearTimeout, console, AbortController, CustomEvent: function () {} });
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'eyewear-repair.js'), 'utf8'), ctx, { filename: 'eyewear-repair.js' });
  return window.OPTYKER_REPAIR;
}

test('prezzi scritti dall\'operatore: 0 è un prezzo, il vuoto no', () => {
  const R = loadModule();
  assert.equal(R.version, '20261203-repair1');
  assert.equal(R.parsePrice('0'), 0);
  assert.equal(R.parsePrice('0,00'), 0);
  assert.equal(R.parsePrice(' 25 '), 25);
  assert.equal(R.parsePrice('12,5'), 12.5);
  assert.equal(R.parsePrice('1.234,50'), 1234.5);
  assert.equal(R.parsePrice('€ 7,90'), 7.9);
  assert.equal(R.parsePrice(''), '');
  assert.equal(R.parsePrice('   '), '');
  assert.equal(R.parsePrice('-5'), null);
  assert.equal(R.parsePrice('abc'), null);
  assert.equal(R.parsePrice('1,234'), null);
  assert.equal(R.parsePrice('200000'), null);
});

test('importi in formato italiano', () => {
  const R = loadModule();
  assert.equal(R.euro(0), '0,00 €');
  assert.equal(R.euro(7.5), '7,50 €');
  assert.equal(R.euro(1234.5), '1.234,50 €');
  assert.equal(R.euro(null), '0,00 €');
});

test('Laboratorio: occhiale, lavori, prezzi e totale della riparazione', () => {
  const R = loadModule();
  const order = { order_type: 'eyewear_repair', payload: { summary_text: 'Riparazione', snapshot: {
    frame: { brand: 'Persol', model: '714', description: 'Ponte rotto' },
    lavori: [{ description: 'Saldatura ponte', price: 25 }, { description: 'Viti', price: 0 }],
    pricing: { total: 25 }, notes: 'Ritira sabato' } } };
  const plain = (v) => JSON.parse(JSON.stringify(v)); // array creati in un altro contesto vm
  assert.deepEqual(plain(R.labLines(order)), ['Occhiale · Persol · 714', 'Difetto · Ponte rotto', 'Lavoro · Saldatura ponte · 25,00 €',
    'Lavoro · Viti · 0,00 €', 'Totale · 25,00 €', 'Note · Ritira sabato']);
  assert.deepEqual(plain(R.labLines({ payload: { summary_text: 'Riparazione · Viti € 0,00' } })), ['Riparazione · Viti € 0,00']);
});

test('stampa: lavori con prezzi, totale e riparazione a costo zero', () => {
  const R = loadModule();
  const row = { reference_code: 'RIP-3/26', created_at: '2026-12-03T10:00:00Z', operator: 'TEST', sheet_type: 'eyewear_repair',
    data: { frame: { brand: 'Ray-Ban' }, lavori: [{ description: 'Regolazione <b>', price: 0 }], pricing: { total: 0 } } };
  const html = R.body(row);
  assert.match(html, /RIP-3\/26/);
  assert.match(html, /<td>Regolazione &lt;b&gt;<\/td><td>0,00 €<\/td>/);
  assert.match(html, /<th>Totale<\/th><th>0,00 €<\/th>/);
  assert.match(html, /Riparazione senza costi per il cliente/);
  assert.ok(R.isRepair(row));
  assert.ok(!R.isRepair({ sheet_type: 'eyewear_job' }));
});

test('pagina: build con costo 0 nella scheda LAC, etichetta del Laboratorio e consegna in Cassa', () => {
  const apply = fs.readFileSync(path.join(ROOT, 'scripts/apply_eyewear_repair_20261203.py'), 'utf8');
  assert.match(apply, /costReady\('OD'\)/);
  assert.match(apply, /OCCHIALI · RIPARAZIONE/);
  const cash = fs.readFileSync(path.join(ROOT, 'cash-free-delivery.js'), 'utf8');
  assert.match(cash, /OPTYKER_CASH_FREE_DELIVERY_20261203/);
  assert.match(cash, /optyker_cash_free_delivery_api/);
  // Il controllo del costo LAC accetta 0 ma non il campo vuoto: stessa regola del modulo.
  const fn = apply.match(/LAC_COST_READY = \(([\s\S]*?)\)\nLAC_CHECKS/)[1];
  const js = fn.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
    const m = l.match(/^"(.*)"$/); return m ? m[1] : '';
  }).join('').replace(/\\\\/g, '\\').replace(/\\u20ac/g, '€');
  const values = { OD: '' };
  const ctx = vm.createContext({ e: () => ({ value: values.OD }) });
  vm.runInContext(js + ';this.costReady=costReady;', ctx);
  for (const [v, ok] of [['', false], ['0', true], ['0,00', true], ['12,50', true], ['1.234,50', true], ['abc', false], ['-3', false]]) {
    values.OD = v;
    assert.equal(ctx.costReady('OD'), ok, 'costo LAC «' + v + '»');
  }
});
