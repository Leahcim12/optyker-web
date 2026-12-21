/* Galleria immagini del cliente (client-images.js): funzioni pure, senza browser né rete. */
process.env.TZ = 'Europe/Rome';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const h = require('../client-images.js');

test('versione e marcatore attesi dalla build', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'client-images.js'), 'utf8');
  assert.match(src, /OPTYKER_CLIENT_IMAGES_20261221/);
  assert.equal(h.VERSION, '20261221-images1');
  assert.match(src, new RegExp("var VERSION = '" + h.VERSION + "'"));
});

test('riduzione: lato lungo al massimo, proporzioni conservate, mai ingrandite', () => {
  assert.deepEqual(h.fitSize(4032, 3024, 2560), {width: 2560, height: 1920});
  assert.deepEqual(h.fitSize(3024, 4032, 2560), {width: 1920, height: 2560});
  assert.deepEqual(h.fitSize(3000, 2000, 2560), {width: 2560, height: 1707});
  assert.deepEqual(h.fitSize(1000, 800, 2560), {width: 1000, height: 800});
  assert.deepEqual(h.fitSize(4032, 3024, 400), {width: 400, height: 300});
  assert.deepEqual(h.fitSize(10000, 10, 400), {width: 400, height: 1});
  assert.deepEqual(h.fitSize(0, 0, 400), {width: 1, height: 1});
});

test('nota su una riga, come la salva l\'API', () => {
  assert.equal(h.cleanNote('  Topografia\tOD \n prima   applicazione  '), 'Topografia OD prima applicazione');
  assert.equal(h.cleanNote(null), '');
  assert.equal(h.cleanNote('x'.repeat(400)).length, 300);
});

test('riconosce le immagini dal tipo o dal nome (anche HEIC dell\'iPhone)', () => {
  assert.equal(h.isImageFile({type: 'image/jpeg', name: 'foto.jpg'}), true);
  assert.equal(h.isImageFile({type: '', name: 'IMG_0001.HEIC'}), true);
  assert.equal(h.isImageFile({type: 'image/png', name: ''}), true);
  assert.equal(h.isImageFile({type: 'application/pdf', name: 'referto.pdf'}), false);
  assert.equal(h.isImageFile({type: 'text/plain', name: 'note.txt'}), false);
  assert.equal(h.isImageFile(null), false);
});

test('giorni in italiano: oggi, ieri e date precedenti', () => {
  const now = '2026-12-21T15:00:00+01:00';
  assert.equal(h.dayLabel('2026-12-21T09:30:00Z', now), 'Oggi · lunedì 21 dicembre 2026');
  assert.equal(h.dayLabel('2026-12-20T22:30:00Z', now), 'Ieri · domenica 20 dicembre 2026');
  assert.equal(h.dayLabel('2026-12-15T10:00:00Z', now), 'Martedì 15 dicembre 2026');
  // Ora di Roma: le 23:30 UTC del 31/12 sono già il 1° gennaio.
  assert.equal(h.dayKey('2026-12-31T23:30:00Z'), '2027-01-01');
  assert.equal(h.dayLabel('', now), 'Senza data');
});

test('gruppi per giorno nell\'ordine delle immagini', () => {
  const items = [
    {id: 'c', created_at: '2026-12-21T10:00:00Z'},
    {id: 'b', created_at: '2026-12-21T08:00:00Z'},
    {id: 'a', created_at: '2026-11-02T08:00:00Z'},
  ];
  const g = h.groupByDay(items, '2026-12-21T12:00:00Z');
  assert.deepEqual(g.map((x) => x.key), ['2026-12-21', '2026-11-02']);
  assert.deepEqual(g[0].items.map((x) => x.id), ['c', 'b']);
  assert.equal(g[1].label, 'Lunedì 2 novembre 2026');
});

test('elenchi uniti senza doppioni, dal più recente', () => {
  const current = [{id: '1', created_at: '2026-12-20T10:00:00Z', note: 'vecchia'}, {id: '2', created_at: '2026-12-19T10:00:00Z'}];
  const incoming = [{id: '1', created_at: '2026-12-20T10:00:00Z', note: 'nuova'}, {id: '3', created_at: '2026-12-21T10:00:00Z'}];
  const out = h.mergeItems(current, incoming);
  assert.deepEqual(out.map((x) => x.id), ['3', '1', '2']);
  assert.equal(out[1].note, 'nuova');
  assert.deepEqual(h.sortItems([{id: 'a', created_at: 'x'}, {id: 'b', created_at: '2026-01-01T00:00:00Z'}]).map((x) => x.id), ['b', 'a']);
});

test('dimensioni, nome per il download e messaggi del server', () => {
  assert.equal(h.sizeLabel(850000), '830 KB');
  assert.equal(h.sizeLabel(1300000), '1,2 MB');
  assert.equal(h.sizeLabel(10), '1 KB');
  assert.equal(h.downloadName({file_name: 'IMG_0001.jpg', created_at: '2026-12-21T09:30:00Z'}, 'ROSSI / MARIO'), 'ROSSI MARIO - 21-12-2026 - IMG_0001.jpg');
  assert.equal(h.downloadName({file_name: '', created_at: ''}, ''), 'Immagine.jpg');
  assert.equal(h.apiError(404, {code: 'PGRST202', message: 'Could not find the function'}), 'La galleria non è ancora attiva sul server: riprova tra qualche minuto.');
  assert.equal(h.apiError(200, {ok: false, auth: false, error: 'Credenziali non valide'}), 'Accesso non riuscito (Credenziali non valide): esci e accedi di nuovo.');
  assert.equal(h.apiError(200, {ok: false, error: 'Immagine troppo grande: massimo 5 MB.'}), 'Immagine troppo grande: massimo 5 MB.');
  assert.equal(h.apiError(500, null), 'Errore del server (500).');
  assert.equal(h.esc('<img src=x onerror="y">'), '&lt;img src=x onerror=&quot;y&quot;&gt;');
});

test('il raccoglitore del cliente ha «Immagini» tra Documenti e Chat', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'client-dossier.js'), 'utf8');
  assert.match(src, /\['documenti','Documenti'\],\['immagini','Immagini'\],\['chat','Chat'\]/);
  assert.match(src, /OPTYKER_CLIENT_IMAGES/);
  assert.match(src, /\['anagrafica','schede','ordini','documenti','immagini','chat'\]\.includes\(mapped\)/);
});
