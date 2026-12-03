/* Prima nota: dati sintetici e API simulata per i test in browser (nessun cliente o incasso reale).
   L'API simulata riproduce la forma della risposta di optyker_prima_nota: giorni per metodo, riporto dal 1° gennaio,
   storico Focus senza metodo, cassa contanti dalle chiusure e movimenti con le parti dei pagamenti misti. */
const zlib = require('node:zlib');

const KEYS = ['cash', 'card', 'pagodil', 'pagolight', 'alma', 'bank', 'other'];
// Focus: totale del giorno senza metodo (fino al 12/09/2026, giorno del passaggio).
const legacy = [
  {d: '2026-01-15', total: 700},
  {d: '2026-09-01', total: 1000},
  {d: '2026-09-02', total: 500},
  {d: '2026-09-12', total: 300},
];
let seq = 0;
const pay = (d, time, method, amount, extra = {}) => Object.assign({
  id: '00000000-0000-4000-8000-' + String(++seq).padStart(12, '0'), d, at: d + 'T' + time + ':00+01:00', method, amount,
  stage: 'balance', client: 'PROVA CLIENTE ' + seq, operator: 'OPERATORE PROVA', receipt: '9' + String(seq).padStart(3, '0') + '-0001',
  invoice: null, items: 'Articolo di prova ' + seq, note: null}, extra);
const payments = [
  pay('2026-09-12', '10:30', 'card', 100),
  pay('2026-10-05', '09:40', 'cash', 50),
  pay('2026-10-05', '11:00', 'card', 200),
  pay('2026-10-05', '16:20', 'pagodil', 1200, {invoice: '90/26'}),
  pay('2026-11-02', '11:02', 'cash', 50),
  pay('2026-11-02', '15:10', 'card', 300),
  pay('2026-11-02', '17:45', 'bank', 200, {stage: 'deposit'}),
  pay('2026-11-02', '19:44', 'cash', 50),
  pay('2026-11-04', '10:00', 'alma', 800),
  pay('2026-11-04', '12:30', 'pagodil', 3000),
  pay('2026-11-07', '18:00', 'mixed', 2250, {parts: {cash: 450, card: 1800}, note: '450 contanti + 1800 carta', stage: 'delivery_balance'}),
  pay('2026-11-21', '10:02', 'pagodil', 2000, {invoice: 'richiesta'}),
  pay('2026-11-21', '12:12', 'cash', 310),
  pay('2026-11-21', '19:42', 'card', 1869),
  pay('2026-12-01', '09:30', 'card', 120),
];
for (const p of payments) if (!p.parts) p.parts = {[p.method === 'transfer' ? 'bank' : p.method]: p.amount};
// Chiusure di cassa (fondo 70 €) e un'apertura senza chiusura.
const closures = {
  '2026-11-02': {open: 70, expected: 120, counted: 120, diff: 0, safe: 50, bank: 0, next: 70, operator: 'OPERATORE PROVA', closed: true},
  '2026-11-04': {open: 70, expected: 70, counted: 70, diff: 0, safe: 0, bank: 0, next: 70, operator: 'OPERATORE PROVA', closed: true},
  '2026-11-21': {open: 70, expected: 380, counted: 375, diff: -5, safe: 300, bank: 0, next: 70, operator: 'OPERATORE PROVA', closed: true},
  '2026-10-31': {open: 70, expected: 70, counted: 70, diff: 0, safe: 0, bank: 0, next: 70, operator: 'OPERATORE PROVA', closed: true},
};
const openings = {'2026-11-07': {open: 70, operator: 'OPERATORE PROVA', closed: false}};

const r2 = (v) => Math.round((Number(v) + Number.EPSILON) * 100) / 100;
const zero = () => Object.fromEntries(KEYS.concat('legacy').map((k) => [k, 0]));

function primaNota(from, to, movements) {
  const yearStart = from.slice(0, 4) + '-01-01', days = new Map(), carry = zero();
  const day = (d) => { if (!days.has(d)) days.set(d, Object.assign({d, n: 0, desk: null}, zero())); return days.get(d); };
  for (const p of payments) {
    if (p.d < yearStart || p.d > to) continue;
    const target = p.d < from ? carry : day(p.d);
    for (const [k, v] of Object.entries(p.parts)) target[k] = r2(target[k] + v);
    if (p.d >= from) target.n += 1;
  }
  for (const l of legacy) {
    if (l.d < yearStart || l.d > to) continue;
    if (l.d < from) carry.legacy = r2(carry.legacy + l.total); else day(l.d).legacy = r2(day(l.d).legacy + l.total);
  }
  for (const [d, k] of Object.entries(closures)) if (d >= from && d <= to) day(d).desk = k;
  for (const [d, k] of Object.entries(openings)) if (d >= from && d <= to && days.has(d) && !days.get(d).desk) days.get(d).desk = k;
  const list = [...days.values()].sort((a, b) => a.d.localeCompare(b.d));
  for (const x of list) x.total = r2(KEYS.concat('legacy').reduce((s, k) => s + x[k], 0));
  const before = Object.keys(closures).filter((d) => d < from).sort().pop();
  return {
    from, to, first_day: '2026-01-15', last_day: '2026-12-01', optyker_start: '2026-09-12', focus_end: '2026-09-12',
    days: list,
    carry: Object.assign({year: Number(from.slice(0, 4)), from: yearStart, to: from}, carry),
    fund_in: before ? {date: before, cash: closures[before].next} : null,
    movements: movements ? payments.filter((p) => p.d >= from && p.d <= to) : null,
  };
}

// API simulata: stessa risposta di optyker-prima-nota-api, con il token di Amministrazione.
function handle(body, authorization) {
  if (authorization !== 'Bearer SYNTHETIC_ADMIN_TOKEN') return {status: 401, body: {ok: false, error: 'AUTH_REQUIRED: sessione amministrativa scaduta. Accedi nuovamente.'}};
  const p = (body && body.payload) || {};
  if (body.action !== 'prima_nota' || !/^\d{4}-\d{2}-\d{2}$/.test(p.from || '') || !/^\d{4}-\d{2}-\d{2}$/.test(p.to || '')) return {status: 400, body: {ok: false, error: 'Richiesta non valida'}};
  return {status: 200, body: {ok: true, version: 'test', data: primaNota(p.from, p.to, p.movements === true)}};
}

// Lettura dei file .xlsx scaricati (zip «stored» o «deflate»): fogli, celle con valore e formula.
function unzip(buf) {
  const files = {};
  let i = 0;
  while (i + 30 <= buf.length && buf.readUInt32LE(i) === 0x04034b50) {
    const method = buf.readUInt16LE(i + 8), size = buf.readUInt32LE(i + 18), nameLen = buf.readUInt16LE(i + 26), extra = buf.readUInt16LE(i + 28);
    const name = buf.slice(i + 30, i + 30 + nameLen).toString('utf8'), start = i + 30 + nameLen + extra, data = buf.slice(start, start + size);
    files[name] = (method === 8 ? zlib.inflateRawSync(data) : data).toString('utf8');
    i = start + size;
  }
  return files;
}
const unxml = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
function readXlsx(buf) {
  const files = unzip(buf), names = [...files['xl/workbook.xml'].matchAll(/<sheet name="([^"]+)" sheetId="(\d+)"/g)].map((m) => unxml(m[1]));
  const sheets = {};
  names.forEach((name, i) => {
    const xml = files['xl/worksheets/sheet' + (i + 1) + '.xml'], cells = {};
    for (const m of xml.matchAll(/<c r="([A-Z]+\d+)"([^>]*?)(?:\/>|>(.*?)<\/c>)/g)) {
      const inner = m[3] || '', f = /<f>(.*?)<\/f>/.exec(inner), v = /<v>(.*?)<\/v>/.exec(inner), t = /<t[^>]*>(.*?)<\/t>/.exec(inner);
      cells[m[1]] = {f: f ? unxml(f[1]) : null, v: t ? unxml(t[1]) : v ? Number(v[1]) : null};
    }
    sheets[name] = cells;
  });
  return {names, sheets, files};
}
// Riga di un foglio che inizia con un'etichetta (colonna A).
function rowOf(cells, label) {
  for (const [ref, c] of Object.entries(cells)) { const m = /^A(\d+)$/.exec(ref); if (m && c.v === label) return Number(m[1]); }
  return null;
}

module.exports = {payments, legacy, closures, primaNota, handle, readXlsx, rowOf, r2, KEYS};
