const {test} = require('node:test'), assert = require('node:assert/strict');
const h = require('../client-purchases.js');
const sale = (o) => ({date: '2026-12-28T10:00:00Z', total: 100, paid: 100, due: 0, discount: 0, method: 'card', payments: [], receipts: [], items: [{title: 'Gocce', variant: 'Default Title', quantity: 2, unit_price: 50, total: 100}], ...o});
test('importi e date in italiano, con l’ora di Roma', () => {
  assert.equal(h.euro(1234567.5), '€ 1.234.567,50'); assert.equal(h.euro(-440), '-€ 440,00');
  assert.equal(h.day('2026-07-12T22:00:00+00:00'), '13/07/2026'); assert.equal(h.day(null), 'Senza data');
});
test('acquisto pagato: articoli, scontrino, metodo; niente «Default Title»', () => {
  const x = h.saleHTML(sale({receipts: ['1284-0005'], operator: 'PROVA', delivered_at: '2026-12-28T10:00:00Z'}));
  assert.match(x, /28\/12\/2026.*Pagato.*Consegnato.*€ 100,00.*Gocce.*2 × € 50,00.*Carta · Scontrino 1284-0005 · PROVA/s);
  assert.doesNotMatch(x, /Default Title/);
});
test('acconto, saldo da versare e annullati', () => {
  assert.match(h.saleHTML(sale({due: 60, payments: [{stage: 'deposit', method: 'cash', amount: 40}]})), /Da saldare € 60,00.*Acconto € 40,00 Contanti/s);
  const v = h.saleHTML(sale({voided: true, due: 60})); assert.match(v, /Annullato/); assert.doesNotMatch(v, /Da saldare|Pagato/);
});
test('carrello di adesso, cliente senza acquisti e testo sempre protetto', () => {
  const x = h.bodyHTML({cart: [{title: '<img src=x>', quantity: 1, unit_price: 10, state: 'paid'}, {title: 'B', quantity: 1, unit_price: 5, state: null}], sales: []});
  assert.match(x, /Adesso nel carrello.*Già pagato.*Da pagare.*Nessun acquisto in negozio/s); assert.doesNotMatch(x, /<img/);
});
