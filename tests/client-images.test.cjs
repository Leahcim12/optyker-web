/* Galleria del cliente (client-images.js): funzioni pure, senza browser né rete. */
process.env.TZ = 'Europe/Rome';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const h = require('../client-images.js');

test('versione e marcatore attesi dalla build', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'client-images.js'), 'utf8');
  assert.match(src, /OPTYKER_CLIENT_IMAGES_20261221/);
  assert.equal(h.VERSION, '20261227-media3');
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

test('il raccoglitore del cliente ha «Galleria» tra Documenti e Chat', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'client-dossier.js'), 'utf8');
  assert.match(src, /\['documenti','Documenti'\],\['immagini','Galleria'\],\['chat','Chat'\]/);
  assert.match(src, /OPTYKER_CLIENT_IMAGES/);
  assert.match(src, /\['anagrafica','schede','ordini','documenti','immagini','chat'\]\.includes\(mapped\)/);
});

test('tipo di caricamento: immagine, video o file', () => {
  assert.equal(h.kindOf({type: 'image/jpeg', name: 'a.jpg'}), 'image');
  assert.equal(h.kindOf({type: 'image/heic', name: 'IMG_1.HEIC'}), 'image');
  assert.equal(h.kindOf({type: '', name: 'IMG_1.heic'}), 'image');
  assert.equal(h.kindOf({type: 'video/quicktime', name: 'IMG_2.MOV'}), 'video');
  assert.equal(h.kindOf({type: '', name: 'camera.MTS'}), 'video');
  assert.equal(h.kindOf({type: 'application/octet-stream', name: 'clip.mp4'}), 'video');
  assert.equal(h.kindOf({type: 'application/pdf', name: 'referto.pdf'}), 'file');
  assert.equal(h.kindOf({type: 'image/svg+xml', name: 'logo.svg'}), 'file');
  assert.equal(h.kindOf({type: '', name: 'misure.xlsx'}), 'file');
});

test('programmi, script e pagine web non si caricano (come nel database)', () => {
  for (const name of ['setup.exe', 'SETUP.EXE', 'script.js', 'pagina.html', 'logo.svg', 'avvio.bat', 'app.apk', 'macro.vbs'])
    assert.equal(h.isBlocked({name, type: ''}), true, name);
  assert.equal(h.isBlocked({name: 'finto.pdf', type: 'text/html'}), true);
  for (const name of ['referto.pdf', 'misure.xlsx', 'lettera.docx', 'clip.mov', 'oct.dcm', 'dati.xml', 'archivio.zip'])
    assert.equal(h.isBlocked({name, type: ''}), false, name);
  const db = fs.readFileSync(path.join(__dirname, '..', 'supabase', 'migrations', fs.readdirSync(path.join(__dirname, '..', 'supabase', 'migrations')).find((f) => f.endsWith('_client_media.sql'))), 'utf8');
  const sqlList = db.match(/coalesce\(p_ext, ''\) in \(([^)]*)\)/)[1].match(/'([a-z0-9]+)'/g).map((x) => x.slice(1, -1));
  for (const ext of sqlList) assert.equal(h.isBlocked({name: 'x.' + ext, type: ''}), true, 'stessa lista del database: ' + ext);
});

test('sigle, apertura nel browser, durata e conteggi', () => {
  assert.equal(h.extLabel({file_name: 'Referto.pdf'}), 'PDF');
  assert.equal(h.extLabel({file_name: 'misure.xlsx'}), 'XLSX');
  assert.equal(h.extLabel({file_name: 'File', mime_type: 'application/pdf'}), 'PDF');
  assert.equal(h.extLabel({file_name: 'senza', mime_type: 'application/octet-stream'}), 'FILE');
  assert.equal(h.opensInBrowser({file_name: 'Referto.pdf', mime_type: 'application/pdf'}), true);
  assert.equal(h.isPdf({file_name: 'Referto.PDF', mime_type: 'application/octet-stream'}), true);
  assert.equal(h.isPdf({file_name: 'senza', mime_type: 'application/pdf'}), true);
  assert.equal(h.isPdf({file_name: 'misure.xlsx', mime_type: 'application/vnd.ms-excel'}), false);
  assert.equal(h.opensInBrowser({file_name: 'misure.xlsx', mime_type: 'application/vnd.ms-excel'}), false);
  assert.equal(h.durationLabel(3), '0:03');
  assert.equal(h.durationLabel(65.4), '1:05');
  assert.equal(h.durationLabel(3725), '1:02:05');
  assert.equal(h.durationLabel(null), '');
  assert.equal(h.countsLabel({image: 3, video: 1, file: 2}), '3 immagini · 1 video · 2 file');
  assert.equal(h.countsLabel({image: 1}), '1 immagine');
  assert.equal(h.countsLabel({}), '');
  assert.equal(h.MEDIA_MAX, 50 * 1024 * 1024);
});

test('messaggi della funzione e dell\'archivio', () => {
  assert.equal(h.mediaError(404, null), 'Video e file non sono ancora attivi sul server: riprova tra qualche minuto.');
  assert.equal(h.mediaError(401, {ok: false, auth: false, error: 'Credenziali non valide'}), 'Accesso non riuscito (Credenziali non valide): esci e accedi di nuovo.');
  assert.equal(h.mediaError(200, {ok: false, error: 'File troppo grande: massimo 50 MB.'}), 'File troppo grande: massimo 50 MB.');
  assert.equal(h.storageError(413, ''), 'File troppo grande per l’archivio: massimo 50 MB.');
  assert.equal(h.storageError(400, '{"message":"The object exceeded the maximum allowed size"}'), 'File troppo grande per l’archivio: massimo 50 MB.');
  assert.equal(h.storageError(0, ''), 'Connessione interrotta durante l’invio: riprova.');
  assert.equal(h.storageError(500, 'x'), 'Invio all’archivio non riuscito (500): riprova.');
});

test('video da convertire per vederli: formati che nessun browser riproduce', () => {
  for (const name of ['Lampada 09235394.avi', 'CLIP.AVI', 'visita.wmv', 'vecchio.mpg', 'camera.MTS', 'dvd.vob', 'nastro.dv'])
    assert.equal(h.needsPlayCopy(name), true, name);
  for (const name of ['clip.mp4', 'IMG_0001.MOV', 'prova.webm', 'film.mkv', 'referto.pdf', ''])
    assert.equal(h.needsPlayCopy(name), false, name);
});

test('convertitore: MP4 H.264 per tutti i browser, dalla cartella pubblicata dalla build', () => {
  const args = h.CONVERT_ARGS.join(' ');
  for (const part of ['-c:v libx264', '-pix_fmt yuv420p', '-movflags +faststart', '-c:a aac', '-map 0:v:0', '-map 0:a:0?'])
    assert.ok(args.includes(part), part);
  assert.ok(h.CONVERT_ARGS.includes("scale='trunc(min(1920,iw)/2)*2':-2"), 'lato lungo al massimo 1920 px, dimensioni pari');
  assert.doesNotThrow(() => new Function(h.CONVERT_WORKER), 'codice del lavoratore valido');
  assert.match(h.CONVERT_WORKER, /importScripts\(m\.coreURL\)/);
  const script = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'apply_video_converter_20261221.py'), 'utf8');
  const version = script.match(/VERSION = '([0-9.]+)'/)[1];
  assert.equal(h.FFMPEG_DIR, '/vendor/ffmpeg-core-' + version + '/');
});
