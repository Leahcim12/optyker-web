/* OPTYKER_CLIENT_IMAGES_20261221
   Clienti › Immagini: galleria di immagini del cliente (foto, referti, topografie, fondo oculare…).
   Si apre dalla barra del cliente (Anagrafica · Schede cliente · Ordini · Documenti · Immagini · Chat).
   «+ Carica immagini» sceglie una o più foto (sull'iPad anche «Scatta foto» con la fotocamera); le foto si
   possono anche trascinare sulla galleria o incollare con Ctrl+V. Ogni foto è ridotta nella pagina prima
   dell'invio (lato lungo al massimo 2560 px, JPEG, senza dati EXIF come la posizione GPS) insieme alla
   miniatura da 400 px. Una miniatura si apre grande: frecce o scorrimento per le altre, clic per ingrandire,
   Scarica, nota ed Elimina (con conferma). API optyker_client_images_api con le credenziali dell'operatore. */
(function (root) {
'use strict';
var VERSION = '20261221-images1';
var THUMB_SIDE = 400;
var MAX_BYTES = 4718592;      // 4,5 MB: sotto il limite di 5 MB dell'API
var MAX_SOURCE = 62914560;    // 60 MB: file di partenza più grandi rifiutati prima di aprirli
var PAGE = 60;
var FULL_CACHE = 6;
var STEPS = [[2560, 0.86], [2560, 0.74], [1920, 0.72], [1440, 0.7]];
var IMAGE_NAME = /\.(jpe?g|jfif|png|webp|gif|bmp|heic|heif|avif|tiff?)$/i;

function text(v) { return String(v == null ? '' : v); }
function esc(v) {
  return text(v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
}
// Dimensioni ridotte per stare entro «max» sul lato lungo; mai ingrandite.
function fitSize(w, h, max) {
  w = Math.max(1, Math.round(+w || 0)); h = Math.max(1, Math.round(+h || 0));
  var s = Math.min(1, max / Math.max(w, h));
  return { width: Math.max(1, Math.round(w * s)), height: Math.max(1, Math.round(h * s)) };
}
// Nota su una riga, come la salva l'API (al massimo 300 caratteri).
function cleanNote(v) { return text(v).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300); }
function isImageFile(f) { return !!f && (/^image\//i.test(text(f.type)) || IMAGE_NAME.test(text(f.name))); }
function asDate(v) { if (!v) return null; var d = new Date(v); return isNaN(d.getTime()) ? null : d; }
function pad(n) { return (n < 10 ? '0' : '') + n; }
function dayKey(v) { var d = asDate(v); return d ? d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) : ''; }
function dateIt(v) { var d = asDate(v); return d ? pad(d.getDate()) + '/' + pad(d.getMonth() + 1) + '/' + d.getFullYear() : ''; }
function timeIt(v) { var d = asDate(v); return d ? pad(d.getHours()) + ':' + pad(d.getMinutes()) : ''; }
function dayLabel(v, now) {
  var d = asDate(v);
  if (!d) return 'Senza data';
  var n = asDate(now) || new Date(), k = dayKey(d);
  var full = d.toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  if (k === dayKey(n)) return 'Oggi · ' + full;
  if (k === dayKey(new Date(n.getFullYear(), n.getMonth(), n.getDate() - 1))) return 'Ieri · ' + full;
  return full.charAt(0).toUpperCase() + full.slice(1);
}
// Gruppi per giorno di caricamento, nell'ordine delle immagini (dalla più recente).
function groupByDay(items, now) {
  var out = [], map = {};
  (items || []).forEach(function (it) {
    var k = dayKey(it && it.created_at) || 'senza-data';
    if (!map[k]) { map[k] = { key: k, label: dayLabel(it && it.created_at, now), items: [] }; out.push(map[k]); }
    map[k].items.push(it);
  });
  return out;
}
function sortItems(items) {
  return (items || []).slice().sort(function (a, b) {
    var ta = Date.parse(a && a.created_at) || 0, tb = Date.parse(b && b.created_at) || 0;
    return tb - ta || text(b && b.id).localeCompare(text(a && a.id));
  });
}
// Unisce due elenchi senza doppioni (per id); a parità di id vale la voce di «incoming».
function mergeItems(current, incoming) {
  var seen = {}, out = [];
  (incoming || []).concat(current || []).forEach(function (it) {
    if (it && it.id && !seen[it.id]) { seen[it.id] = 1; out.push(it); }
  });
  return sortItems(out);
}
function sizeLabel(n) {
  n = +n || 0;
  if (n >= 1048576) return (Math.round(n / 104857.6) / 10).toString().replace('.', ',') + ' MB';
  return Math.max(1, Math.round(n / 1024)) + ' KB';
}
function safeName(v) { return text(v).replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim(); }
function downloadName(item, client) {
  var day = dateIt(item && item.created_at).replace(/\//g, '-');
  return [safeName(client), day, safeName(item && item.file_name) || 'Immagine.jpg'].filter(Boolean).join(' - ');
}
// Messaggio per l'operatore dalla risposta del server.
function apiError(status, x) {
  if ((x && x.code === 'PGRST202') || status === 404) return 'La galleria non è ancora attiva sul server: riprova tra qualche minuto.';
  if (x && x.auth === false) return 'Accesso non riuscito (' + (text(x.error) || 'credenziali non valide') + '): esci e accedi di nuovo.';
  return text(x && (x.error || x.message)) || ('Errore del server (' + status + ').');
}

var helpers = { VERSION: VERSION, fitSize: fitSize, cleanNote: cleanNote, isImageFile: isImageFile, dayKey: dayKey,
  dayLabel: dayLabel, groupByDay: groupByDay, sortItems: sortItems, mergeItems: mergeItems, sizeLabel: sizeLabel,
  downloadName: downloadName, apiError: apiError, esc: esc };
if (typeof module !== 'undefined' && module.exports) module.exports = helpers;
if (!root || !root.document || root.OPTYKER_CLIENT_IMAGES) return;

var doc = root.document;
var S = {
  cid: '', user: '', host: null,
  items: [], total: 0, loaded: false, loading: false, error: '', loadSeq: 0,
  thumbs: {}, full: [], fullPending: {},
  uploads: [], uploading: false, upSeq: 0, clearTimer: 0,
  viewer: null, inputs: null, drag: 0
};

function cloud() { return root.OPTYKER_CLOUD || {}; }
function logged() { var c = cloud(); return !!(root.optykerAuthenticated && c.username && c.password && c.root && c.key); }
function clientLabel() { var n = doc.getElementById('clientWorkspaceName'); return text(n && n.textContent).replace(/\s+/g, ' ').trim(); }
function coarse() { try { return !!(root.matchMedia && root.matchMedia('(pointer: coarse)').matches); } catch (e) { return false; } }
function findItem(id) { for (var i = 0; i < S.items.length; i++) if (S.items[i].id === id) return S.items[i]; return null; }
function indexOf(id) { for (var i = 0; i < S.items.length; i++) if (S.items[i].id === id) return i; return -1; }
function btn(label, attrs, cls) { return '<button type="button" class="ciBtn' + (cls ? ' ' + cls : '') + '" ' + (attrs || '') + '>' + label + '</button>'; }
function stale() { return !logged() || text(root.clientCurrentId) !== S.cid || text(cloud().username) !== S.user; }
function busyUploads() { return S.uploads.some(function (u) { return u.state === 'waiting' || u.state === 'working'; }); }

function rpc(action, payload, ms) {
  var c = cloud();
  if (!logged()) return Promise.reject(new Error('Sessione operatore non disponibile: accedi di nuovo.'));
  var ctl = typeof AbortController === 'function' ? new AbortController() : null;
  var timer = setTimeout(function () { if (ctl) ctl.abort(); }, ms || 30000);
  return fetch(c.root + '/rest/v1/rpc/optyker_client_images_api', {
    method: 'POST', cache: 'no-store', signal: ctl ? ctl.signal : undefined,
    headers: { 'Content-Type': 'application/json', apikey: c.key, Authorization: 'Bearer ' + c.key },
    body: JSON.stringify({ p_username: text(c.username), p_password: text(c.password), p_action: action, p_payload: payload || {} })
  }).then(function (r) {
    return r.json().catch(function () { return null; }).then(function (x) {
      if (!r.ok || !x || x.ok !== true) throw new Error(apiError(r.status, x));
      return x.data;
    });
  }, function (e) {
    if (e && e.name === 'AbortError') throw new Error('Il server non ha risposto in tempo: aggiorna la galleria e riprova.');
    throw new Error('Connessione non riuscita: controlla Internet e riprova.');
  }).then(function (d) { clearTimeout(timer); return d; }, function (e) { clearTimeout(timer); throw e; });
}

/* ---------- Byte, miniature e immagini intere ---------- */
function toBlob(b64, type) {
  var bin = root.atob(text(b64)), n = bin.length, a = new Uint8Array(n);
  for (var i = 0; i < n; i++) a[i] = bin.charCodeAt(i);
  return new Blob([a], { type: type || 'image/jpeg' });
}
function toBase64(blob) {
  return new Promise(function (resolve, reject) {
    var r = new FileReader();
    r.onload = function () { var s = text(r.result), i = s.indexOf(','); resolve(i >= 0 ? s.slice(i + 1) : s); };
    r.onerror = function () { reject(new Error('Lettura dell’immagine non riuscita.')); };
    r.readAsDataURL(blob);
  });
}
function thumbUrl(it) {
  if (!it || !it.id) return '';
  if (!S.thumbs[it.id] && it.thumb_base64) {
    try { S.thumbs[it.id] = URL.createObjectURL(toBlob(it.thumb_base64, 'image/jpeg')); } catch (e) { S.thumbs[it.id] = ''; }
  }
  delete it.thumb_base64;
  return S.thumbs[it.id] || '';
}
function cachedFull(id) {
  for (var i = 0; i < S.full.length; i++) if (S.full[i].id === id) { var e = S.full.splice(i, 1)[0]; S.full.push(e); return e.url; }
  return '';
}
function rememberFull(id, url) {
  var have = cachedFull(id);
  if (have) { URL.revokeObjectURL(url); return have; }
  S.full.push({ id: id, url: url });
  var shown = S.viewer && S.viewer.id;
  while (S.full.length > FULL_CACHE) {
    var k = -1;
    for (var i = 0; i < S.full.length; i++) if (S.full[i].id !== shown) { k = i; break; }
    if (k < 0) break;
    URL.revokeObjectURL(S.full.splice(k, 1)[0].url);
  }
  return url;
}
function fullImage(it) {
  var id = it.id, have = cachedFull(id), cid = S.cid;
  if (have) return Promise.resolve(have);
  if (S.fullPending[id]) return S.fullPending[id];
  var p = rpc('get', { client_id: cid, id: id }, 60000).then(function (d) {
    if (cid !== S.cid) throw new Error('Il cliente è cambiato.');
    return rememberFull(id, URL.createObjectURL(toBlob(d.data_base64, d.mime_type)));
  });
  S.fullPending[id] = p;
  var done = function () { if (S.fullPending[id] === p) delete S.fullPending[id]; };
  p.then(done, done);
  return p;
}
function forget() {
  Object.keys(S.thumbs).forEach(function (k) { if (S.thumbs[k]) URL.revokeObjectURL(S.thumbs[k]); });
  S.full.forEach(function (e) { URL.revokeObjectURL(e.url); });
  S.thumbs = {}; S.full = []; S.fullPending = {};
}
function reset(cid) {
  closeViewer();
  forget();
  S.items = []; S.total = 0; S.loaded = false; S.loading = false; S.error = ''; S.loadSeq++;
  S.cid = text(cid); S.user = text(cloud().username);
}

/* ---------- Elenco ---------- */
function load(more) {
  if (!logged() || !S.cid || S.loading) return;
  var cid = S.cid, seq = ++S.loadSeq, offset = more ? S.items.length : 0, started = Date.now();
  S.loading = true; S.error = ''; render();
  rpc('list', { client_id: cid, offset: offset, limit: PAGE }, 45000).then(function (d) {
    if (seq !== S.loadSeq || cid !== S.cid) return;
    var items = Array.isArray(d && d.items) ? d.items : [];
    items.forEach(thumbUrl);
    if (more) S.items = mergeItems(S.items, items);
    else {
      // Le foto caricate mentre l'elenco era in viaggio restano visibili.
      var recent = S.items.filter(function (it) { return it._addedAt && it._addedAt >= started; });
      S.items = mergeItems(recent, items);
      var keep = {};
      S.items.forEach(function (it) { keep[it.id] = 1; });
      Object.keys(S.thumbs).forEach(function (k) { if (!keep[k]) { if (S.thumbs[k]) URL.revokeObjectURL(S.thumbs[k]); delete S.thumbs[k]; } });
    }
    S.total = Math.max(+(d && d.total) || 0, S.items.length);
    S.loaded = true;
  }, function (e) {
    if (seq !== S.loadSeq || cid !== S.cid) return;
    S.error = text(e && e.message) || 'Caricamento delle immagini non riuscito.';
  }).then(function () {
    if (seq !== S.loadSeq) return;
    S.loading = false; render();
    if (S.viewer && S.viewer.more) { S.viewer.more = false; if (more) step(1); else renderViewer(); }
  });
}

/* ---------- Caricamento delle foto ---------- */
function loadImage(file) {
  return new Promise(function (resolve, reject) {
    var url = URL.createObjectURL(file), img = new Image();
    img.onload = function () { resolve({ img: img, url: url }); };
    img.onerror = function () {
      URL.revokeObjectURL(url);
      reject(new Error(/\.(heic|heif)$/i.test(text(file.name)) || /hei[cf]/i.test(text(file.type))
        ? 'Foto HEIC non leggibile da questo browser: salvala in JPG oppure caricala dall’iPad.'
        : 'Immagine non leggibile: usa una foto JPG o PNG.'));
    };
    img.src = url;
  });
}
function encode(img, w, h, quality) {
  return new Promise(function (resolve, reject) {
    var cv = doc.createElement('canvas');
    cv.width = w; cv.height = h;
    var cx = cv.getContext('2d');
    if (!cx) { reject(new Error('Il browser non riesce a preparare l’immagine.')); return; }
    cx.fillStyle = '#ffffff'; cx.fillRect(0, 0, w, h);
    cx.imageSmoothingEnabled = true; cx.imageSmoothingQuality = 'high';
    cx.drawImage(img, 0, 0, w, h);
    cv.toBlob(function (b) {
      cv.width = 0; cv.height = 0; // libera subito la memoria (iPad)
      if (b && b.size) resolve(b); else reject(new Error('Il browser non riesce a preparare l’immagine.'));
    }, 'image/jpeg', quality);
  });
}
// Foto ridotta (JPEG senza EXIF) e miniatura, pronte per l'API.
function prepare(file) {
  if (file.size > MAX_SOURCE) return Promise.reject(new Error('File troppo grande (oltre 60 MB).'));
  return loadImage(file).then(function (o) {
    var img = o.img, w0 = img.naturalWidth, h0 = img.naturalHeight;
    var attempt = function (i) {
      var s = fitSize(w0, h0, STEPS[i][0]);
      return encode(img, s.width, s.height, STEPS[i][1]).then(function (b) {
        if (b.size <= MAX_BYTES || i === STEPS.length - 1) return { blob: b, size: s };
        return attempt(i + 1);
      });
    };
    var main;
    return (w0 && h0 ? attempt(0) : Promise.reject(new Error('Immagine vuota o non leggibile.'))).then(function (m) {
      if (m.blob.size > MAX_BYTES) throw new Error('Immagine troppo grande anche dopo la riduzione.');
      main = m;
      var t = fitSize(w0, h0, THUMB_SIDE);
      return encode(img, t.width, t.height, 0.72);
    }).then(function (thumb) {
      return Promise.all([toBase64(main.blob), toBase64(thumb)]).then(function (b) {
        return { data_base64: b[0], thumb_base64: b[1], width: main.size.width, height: main.size.height, mainBlob: main.blob, thumbBlob: thumb };
      });
    }).then(function (r) { URL.revokeObjectURL(o.url); return r; }, function (e) { URL.revokeObjectURL(o.url); throw e; });
  });
}
function enqueue(list, cid) {
  list = Array.prototype.slice.call(list || []);
  if (!list.length || !cid) return;
  if (S.clearTimer) { clearTimeout(S.clearTimer); S.clearTimer = 0; }
  list.forEach(function (f) {
    var ok = isImageFile(f), big = ok && f.size > MAX_SOURCE;
    S.uploads.push({ id: ++S.upSeq, cid: cid, name: text(f && f.name) || 'Immagine', file: ok && !big ? f : null,
      state: ok && !big ? 'waiting' : 'error',
      error: !ok ? 'Non è un’immagine: scegli foto JPG, PNG, HEIC o simili.' : big ? 'File troppo grande (oltre 60 MB).' : '' });
  });
  render();
  pump();
}
function pump() {
  if (S.uploading) return;
  var u = null;
  for (var i = 0; i < S.uploads.length; i++) if (S.uploads[i].state === 'waiting') { u = S.uploads[i]; break; }
  if (!u) { scheduleClear(); render(); return; }
  S.uploading = true; u.state = 'working'; render();
  var ready = null;
  prepare(u.file).then(function (p) {
    ready = p;
    return rpc('upload', { client_id: u.cid, file_name: u.name, data_base64: p.data_base64, thumb_base64: p.thumb_base64,
      width: p.width, height: p.height }, 120000);
  }, function (e) {
    u.file = null; // foto che il browser non sa leggere: riprovare non serve
    throw e;
  }).then(function (item) {
    u.state = 'done'; u.file = null;
    added(item, ready);
  }, function (e) {
    u.state = 'error'; u.error = text(e && e.message) || 'Caricamento non riuscito.';
  }).then(function () {
    ready = null; S.uploading = false; pump();
  });
}
function added(item, p) {
  if (!item || !item.id || text(item.client_id) !== S.cid) return;
  if (p && p.thumbBlob && !S.thumbs[item.id]) S.thumbs[item.id] = URL.createObjectURL(p.thumbBlob);
  thumbUrl(item);
  if (p && p.mainBlob) rememberFull(item.id, URL.createObjectURL(p.mainBlob));
  item._addedAt = Date.now();
  if (!findItem(item.id)) { S.items = mergeItems(S.items, [item]); S.total += 1; }
}
// Finiti i caricamenti senza errori, l'elenco «Caricate» sparisce da solo.
function scheduleClear() {
  if (S.clearTimer || busyUploads() || !S.uploads.length || S.uploads.some(function (u) { return u.state === 'error'; })) return;
  S.clearTimer = setTimeout(function () {
    S.clearTimer = 0;
    if (busyUploads()) return;
    S.uploads = S.uploads.filter(function (u) { return u.state === 'error'; });
    render();
  }, 5000);
}
function retry(id) {
  S.uploads.forEach(function (u) { if (u.id === id && u.state === 'error' && u.file) { u.state = 'waiting'; u.error = ''; } });
  render(); pump();
}
function clearUploads() {
  S.uploads = S.uploads.filter(function (u) { return u.cid !== S.cid || u.state === 'waiting' || u.state === 'working'; });
  render();
}
function inputs() {
  if (S.inputs && S.inputs.wrap.isConnected) return S.inputs;
  var wrap = doc.createElement('div');
  wrap.id = 'optykerClientImagesInputs';
  wrap.setAttribute('aria-hidden', 'true');
  wrap.style.cssText = 'position:fixed;left:-10000px;top:0;width:1px;height:1px;overflow:hidden;opacity:0';
  var make = function (camera) {
    var inp = doc.createElement('input');
    inp.type = 'file'; inp.accept = 'image/*'; inp.tabIndex = -1;
    if (camera) inp.setAttribute('capture', 'environment'); else inp.multiple = true;
    inp.addEventListener('change', function () {
      var list = Array.prototype.slice.call(inp.files || []), cid = text(inp.getAttribute('data-cid'));
      inp.value = '';
      if (!list.length) return;
      if (!cid || cid !== S.cid || !logged()) {
        root.alert('Il cliente è cambiato mentre sceglievi le immagini: non sono state caricate. Riprova dal cliente giusto.');
        return;
      }
      enqueue(list, cid);
    });
    wrap.appendChild(inp);
    return inp;
  };
  var files = make(false), camera = make(true);
  doc.body.appendChild(wrap);
  S.inputs = { wrap: wrap, files: files, camera: camera };
  return S.inputs;
}
function pick(camera) {
  if (!S.cid || stale()) return;
  var inp = camera ? inputs().camera : inputs().files;
  inp.setAttribute('data-cid', S.cid);
  inp.click();
}
function filesFrom(list) {
  return Array.prototype.slice.call(list || []).filter(function (f) { return f && typeof f.size === 'number'; });
}
function visible() { return !!(S.host && S.host.isConnected && S.host.offsetParent !== null); }
function onPaste(e) {
  if (!visible() || S.viewer || !logged() || !S.cid) return;
  var t = e.target;
  if (t && (t.isContentEditable || /^(input|textarea|select)$/i.test(t.tagName || ''))) return;
  var cd = e.clipboardData, list = filesFrom(cd && cd.files);
  if (!list.length && cd && cd.items) {
    for (var i = 0; i < cd.items.length; i++) if (cd.items[i].kind === 'file') { var f = cd.items[i].getAsFile(); if (f) list.push(f); }
  }
  list = list.filter(isImageFile);
  if (!list.length) return;
  e.preventDefault();
  enqueue(list, S.cid);
}

/* ---------- Galleria ---------- */
function tileHTML(it) {
  var url = thumbUrl(it), when = dateIt(it.created_at), at = timeIt(it.created_at);
  var label = 'Apri l’immagine del ' + when + (at ? ' alle ' + at : '') + (it.note ? '. Nota: ' + it.note : '');
  return '<button type="button" class="ciTile" data-ci-open="' + esc(it.id) + '" aria-label="' + esc(label) + '">' +
    (url ? '<img src="' + esc(url) + '" alt="" loading="lazy" decoding="async">' : '<span class="ciNoThumb">Anteprima non disponibile</span>') +
    '<span class="ciTileMeta"><b>' + esc(at) + '</b>' + (it.note ? '<span>' + esc(it.note) + '</span>' : '') + '</span></button>';
}
function uploadsHTML() {
  var mine = S.uploads.filter(function (u) { return u.cid === S.cid; });
  if (!mine.length) return '';
  var count = function (st) { return mine.filter(function (u) { return u.state === st; }).length; };
  var active = count('waiting') + count('working'), done = count('done'), failed = count('error');
  var title = active ? 'Caricamento ' + Math.min(mine.length, done + failed + 1) + ' di ' + mine.length + '…'
    : failed ? (done ? done + (done === 1 ? ' caricata, ' : ' caricate, ') : '') + failed + (failed === 1 ? ' non caricata' : ' non caricate')
    : (done === 1 ? 'Immagine caricata' : done + ' immagini caricate');
  var state = { waiting: 'In attesa', working: 'Riduzione e invio…', done: 'Caricata' };
  return '<section class="ciUploads' + (failed && !active ? ' ciUploadsError' : '') + '" aria-live="polite"><header><strong>' + esc(title) + '</strong>' +
    (active ? '' : btn('Chiudi', 'data-ci-clear-uploads')) + '</header><ul>' + mine.map(function (u) {
      return '<li class="ciUp ciUp-' + u.state + '"><span class="ciUpName">' + esc(u.name) + '</span><span class="ciUpState">' +
        esc(u.state === 'error' ? u.error : state[u.state]) + '</span>' +
        (u.state === 'error' && u.file ? btn('Riprova', 'data-ci-retry="' + u.id + '"') : '') + '</li>';
    }).join('') + '</ul></section>';
}
function galleryHTML() {
  var who = clientLabel(), touch = coarse();
  var sub = !S.loaded ? (S.loading ? 'Caricamento delle immagini…' : '')
    : S.total ? S.total + (S.total === 1 ? ' immagine' : ' immagini') + ' · dalla più recente' : 'Nessuna immagine';
  var h = '<section class="ciGallery" aria-label="Galleria immagini del cliente"><header class="ciHead"><div><h2>Galleria immagini</h2><p>' +
    esc(sub) + (touch ? '' : '<span class="ciHint">' + (sub ? ' · ' : '') + 'trascina qui le foto o incollale con Ctrl+V</span>') +
    '</p></div><div class="ciActions">' + btn(S.loading ? 'Aggiornamento…' : 'Aggiorna', 'data-ci-refresh' + (S.loading ? ' disabled' : '')) +
    (touch ? btn('Scatta foto', 'data-ci-camera') : '') + btn('+ Carica immagini', 'data-ci-pick', 'ciPrimary') + '</div></header>';
  h += uploadsHTML();
  if (S.error) h += '<p class="ciError" role="alert">' + esc(S.error) + '</p>';
  if (!S.loaded) {
    if (S.loading) h += '<p class="ciStatus" role="status">Caricamento delle immagini…</p>';
  } else if (!S.items.length) {
    h += '<div class="ciEmpty"><strong>Nessuna immagine' + (who ? ' per ' + esc(who) : '') + '.</strong><p>Carica foto, referti, topografie o immagini del fondo oculare con «+ Carica immagini»' +
      (touch ? ' oppure scattale con «Scatta foto».' : ', oppure trascinale qui.') + '</p></div>';
  } else {
    groupByDay(S.items).forEach(function (g) {
      h += '<section class="ciDay"><h3>' + esc(g.label) + ' <small>' + g.items.length + '</small></h3><div class="ciGrid">' + g.items.map(tileHTML).join('') + '</div></section>';
    });
    if (S.items.length < S.total) h += '<div class="ciMore">' + btn(S.loading ? 'Caricamento…' : 'Mostra altre ' + (S.total - S.items.length), 'data-ci-more' + (S.loading ? ' disabled' : '')) + '</div>';
  }
  return h + '<div class="ciDrop" aria-hidden="true"><span>Rilascia qui le immagini per caricarle</span></div></section>';
}
function render() {
  var host = S.host;
  if (!host || !host.isConnected) return;
  var active = doc.activeElement, again = active && host.contains(active) ? (active.getAttribute('data-ci-open') ? '[data-ci-open="' + active.getAttribute('data-ci-open') + '"]'
    : ['data-ci-pick', 'data-ci-camera', 'data-ci-refresh', 'data-ci-more'].filter(function (a) { return active.hasAttribute(a); }).map(function (a) { return '[' + a + ']'; })[0]) : '';
  host.innerHTML = galleryHTML();
  var q = function (s) { return host.querySelector(s); };
  if (q('[data-ci-pick]')) q('[data-ci-pick]').onclick = function () { pick(false); };
  if (q('[data-ci-camera]')) q('[data-ci-camera]').onclick = function () { pick(true); };
  if (q('[data-ci-refresh]')) q('[data-ci-refresh]').onclick = function () { load(false); };
  if (q('[data-ci-more]')) q('[data-ci-more]').onclick = function () { load(true); };
  if (q('[data-ci-clear-uploads]')) q('[data-ci-clear-uploads]').onclick = clearUploads;
  Array.prototype.forEach.call(host.querySelectorAll('[data-ci-open]'), function (b) { b.onclick = function () { openViewer(b.getAttribute('data-ci-open')); }; });
  Array.prototype.forEach.call(host.querySelectorAll('[data-ci-retry]'), function (b) { b.onclick = function () { retry(+b.getAttribute('data-ci-retry')); }; });
  // Miniatura illeggibile: al posto dell'icona dell'immagine rotta, una scritta.
  Array.prototype.forEach.call(host.querySelectorAll('.ciTile img'), function (img) {
    var broken = function () {
      if (!img.parentNode) return;
      var s = doc.createElement('span');
      s.className = 'ciNoThumb'; s.textContent = 'Anteprima non disponibile';
      img.parentNode.replaceChild(s, img);
    };
    if (img.complete && !img.naturalWidth) broken(); else img.addEventListener('error', broken, { once: true });
  });
  if (again && host.querySelector(again)) host.querySelector(again).focus();
}
function bindDrop(host) {
  if (host.__ciDrop) return;
  host.__ciDrop = true;
  var hasFiles = function (e) { var t = e.dataTransfer && e.dataTransfer.types; return !!t && Array.prototype.indexOf.call(t, 'Files') >= 0; };
  var on = function (v) { var g = host.querySelector('.ciGallery'); if (g) g.classList.toggle('ciDragOver', v); };
  host.addEventListener('dragenter', function (e) { if (!hasFiles(e)) return; e.preventDefault(); S.drag++; on(true); });
  host.addEventListener('dragover', function (e) { if (!hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
  host.addEventListener('dragleave', function (e) { if (!hasFiles(e)) return; S.drag = Math.max(0, S.drag - 1); if (!S.drag) on(false); });
  host.addEventListener('drop', function (e) {
    if (!hasFiles(e)) return;
    e.preventDefault(); S.drag = 0; on(false);
    if (logged() && S.cid) enqueue(filesFrom(e.dataTransfer.files), S.cid);
  });
}
// Chiamata dal raccoglitore del cliente (client-dossier.js) quando apre la sezione Immagini.
function mount(host, cid) {
  if (!host) return;
  cid = text(cid);
  if (!logged() || !cid) { reset(''); host.innerHTML = ''; return; }
  if (cid !== S.cid || text(cloud().username) !== S.user) reset(cid);
  S.host = host;
  bindDrop(host);
  render();
  if (!S.loading && (!S.loaded || S.error)) load(false);
}

/* ---------- Immagine grande ---------- */
function viewerHTML() {
  var v = S.viewer, it = findItem(v.id), i = indexOf(v.id);
  if (!it) return '';
  var full = cachedFull(it.id), src = full || thumbUrl(it), who = clientLabel();
  var meta = [i + 1 + ' di ' + S.total, it.created_by ? 'caricata da ' + it.created_by : '',
    it.width && it.height ? it.width + '×' + it.height : '', it.size_bytes ? sizeLabel(it.size_bytes) : ''].filter(Boolean).join(' · ');
  var h = '<div class="ciVTop"><div class="ciVMeta"><b>' + esc(dateIt(it.created_at) + (timeIt(it.created_at) ? ' · ' + timeIt(it.created_at) : '')) +
    (who ? ' · ' + esc(who) : '') + '</b><span>' + esc(meta) + '</span></div><div class="ciVActions">' +
    (full ? '<a class="ciBtn" data-ci-download href="' + esc(full) + '" download="' + esc(downloadName(it, who)) + '">Scarica</a>'
      : btn('Scarica', 'data-ci-download disabled')) +
    btn('Elimina', 'data-ci-delete' + (v.busy ? ' disabled' : ''), 'ciDanger') +
    btn('✕', 'data-ci-close aria-label="Chiudi l’immagine"', 'ciClose') + '</div></div>';
  h += '<div class="ciVStage' + (v.zoom ? ' ciZoom' : '') + '">' +
    btn('‹', 'data-ci-prev aria-label="Immagine precedente"' + (i <= 0 ? ' disabled' : ''), 'ciVNav ciVPrev') +
    (src && !v.broken ? '<img class="ciVImg' + (full ? '' : ' ciVBlur') + '" src="' + esc(src) + '" alt="' + esc('Immagine del ' + dateIt(it.created_at) + (it.note ? ': ' + it.note : '')) + '"' +
      (full ? ' title="' + (v.zoom ? 'Clic per adattare allo schermo' : 'Clic per vedere a grandezza reale') + '"' : '') + '>' : '') +
    (v.broken ? '<p class="ciVError" role="alert">Questo browser non riesce a mostrare l’immagine: scaricala con «Scarica».</p>' : '') +
    (!full && !v.error ? '<p class="ciVLoading" role="status">Caricamento dell’immagine…</p>' : '') +
    (v.error ? '<p class="ciVError" role="alert">' + esc(v.error) + ' ' + btn('Riprova', 'data-ci-reload') + '</p>' : '') +
    btn('›', 'data-ci-next aria-label="Immagine successiva"' + (i < 0 || (i >= S.items.length - 1 && S.items.length >= S.total) ? ' disabled' : ''), 'ciVNav ciVNext') + '</div>';
  h += '<div class="ciVBottom">' + (v.editing
    ? '<label class="ciVNoteEdit"><span>Nota</span><input type="text" maxlength="300" data-ci-note-input value="' + esc(it.note || '') +
      '" placeholder="Es. topografia OD, foto del fondo oculare, occhiale scelto…"></label>' + btn('Salva', 'data-ci-note-save' + (v.busy ? ' disabled' : ''), 'ciPrimary') + btn('Annulla', 'data-ci-note-cancel')
    : '<p class="ciVNote' + (it.note ? '' : ' ciVNoNote') + '">' + esc(it.note || 'Nessuna nota') + '</p>' + btn(it.note ? 'Modifica nota' : 'Scrivi una nota', 'data-ci-note')) +
    (v.message ? '<p class="ciVError" role="alert">' + esc(v.message) + '</p>' : '') + '</div>';
  return h;
}
function renderViewer(focusSel) {
  var v = S.viewer;
  if (!v) return;
  if (!findItem(v.id)) { closeViewer(); return; }
  v.el.innerHTML = viewerHTML();
  var q = function (s) { return v.el.querySelector(s); };
  if (q('[data-ci-close]')) q('[data-ci-close]').onclick = function () { closeViewer(); };
  if (q('[data-ci-prev]')) q('[data-ci-prev]').onclick = function () { step(-1); };
  if (q('[data-ci-next]')) q('[data-ci-next]').onclick = function () { step(1); };
  if (q('[data-ci-delete]')) q('[data-ci-delete]').onclick = removeCurrent;
  if (q('[data-ci-reload]')) q('[data-ci-reload]').onclick = function () { v.error = ''; renderViewer(); showFull(); };
  if (q('[data-ci-note]')) q('[data-ci-note]').onclick = function () { v.editing = true; v.message = ''; renderViewer('[data-ci-note-input]'); };
  if (q('[data-ci-note-cancel]')) q('[data-ci-note-cancel]').onclick = function () { v.editing = false; v.message = ''; renderViewer('[data-ci-note]'); };
  if (q('[data-ci-note-save]')) q('[data-ci-note-save]').onclick = saveNote;
  if (q('[data-ci-note-input]')) q('[data-ci-note-input]').onkeydown = function (e) { if (e.key === 'Enter') { e.preventDefault(); saveNote(); } };
  var img = q('.ciVImg');
  if (img && !img.classList.contains('ciVBlur')) img.onclick = function () { v.zoom = !v.zoom; renderViewer(); };
  if (img) img.addEventListener('error', function () {
    if (S.viewer !== v || !img.isConnected) return;
    if (img.classList.contains('ciVBlur')) { img.parentNode.removeChild(img); return; }
    v.broken = true; v.zoom = false; renderViewer();
  }, { once: true });
  var stage = q('.ciVStage');
  if (stage) {
    stage.addEventListener('touchstart', function (e) { v.touch = e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null; }, { passive: true });
    stage.addEventListener('touchend', function (e) {
      var t = v.touch, c = e.changedTouches && e.changedTouches[0];
      v.touch = null;
      if (!t || !c || v.zoom) return;
      var dx = c.clientX - t.x, dy = c.clientY - t.y;
      if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) step(dx < 0 ? 1 : -1);
    }, { passive: true });
  }
  var f = focusSel && q(focusSel);
  if (f) { f.focus(); if (f.select) f.select(); }
}
function showFull() {
  var v = S.viewer, it = v && findItem(v.id);
  if (!it) return;
  if (cachedFull(it.id)) { prefetch(); return; }
  fullImage(it).then(function () {
    if (!S.viewer || S.viewer.id !== it.id) return;
    S.viewer.error = '';
    var focus = S.viewer.el.contains(doc.activeElement) && doc.activeElement.hasAttribute('data-ci-next') ? '[data-ci-next]'
      : S.viewer.el.contains(doc.activeElement) && doc.activeElement.hasAttribute('data-ci-prev') ? '[data-ci-prev]' : '';
    renderViewer(focus || (S.viewer.el.contains(doc.activeElement) ? '' : '[data-ci-close]'));
    prefetch();
  }, function (e) {
    if (!S.viewer || S.viewer.id !== it.id) return;
    S.viewer.error = text(e && e.message) || 'Immagine non caricata.';
    renderViewer();
  });
}
// Prepara l'immagine successiva per scorrere senza attese.
function prefetch() {
  var v = S.viewer, i = v ? indexOf(v.id) : -1, next = i >= 0 ? S.items[i + 1] : null;
  if (next && !cachedFull(next.id)) fullImage(next).then(null, function () {});
}
function openViewer(id) {
  if (!findItem(id) || stale()) return;
  if (!S.viewer) {
    var el = doc.createElement('div');
    el.className = 'ciViewer';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-label', 'Immagine del cliente');
    doc.body.appendChild(el);
    S.viewer = { el: el, back: doc.activeElement, overflow: doc.documentElement.style.overflow };
    doc.documentElement.style.overflow = 'hidden';
    doc.addEventListener('keydown', onViewerKey, true);
  }
  var v = S.viewer;
  v.id = id; v.editing = false; v.zoom = false; v.error = ''; v.message = ''; v.busy = false; v.broken = false;
  renderViewer('[data-ci-close]');
  showFull();
}
function closeViewer() {
  var v = S.viewer;
  if (!v) return;
  S.viewer = null;
  doc.removeEventListener('keydown', onViewerKey, true);
  if (v.el && v.el.parentNode) v.el.parentNode.removeChild(v.el);
  doc.documentElement.style.overflow = v.overflow || '';
  var tile = S.host && S.host.isConnected && v.id ? S.host.querySelector('[data-ci-open="' + v.id + '"]') : null;
  if (tile) tile.focus(); else if (v.back && v.back.isConnected && v.back.focus) v.back.focus();
}
function step(d) {
  var v = S.viewer;
  if (!v || v.busy) return;
  var i = indexOf(v.id) + d;
  // Oltre le immagini già caricate: si carica la pagina successiva e si prosegue.
  if (i >= S.items.length && S.items.length < S.total) { if (!S.loading) { v.more = true; load(true); } return; }
  if (i < 0 || i >= S.items.length) return;
  v.id = S.items[i].id; v.editing = false; v.zoom = false; v.error = ''; v.message = ''; v.broken = false;
  renderViewer(d > 0 ? '[data-ci-next]' : '[data-ci-prev]');
  if (S.viewer && !S.viewer.el.contains(doc.activeElement)) { var c = S.viewer.el.querySelector('[data-ci-close]'); if (c) c.focus(); }
  showFull();
}
function onViewerKey(e) {
  var v = S.viewer;
  if (!v) return;
  if (e.key === 'Escape') {
    e.preventDefault(); e.stopPropagation();
    if (v.editing) { v.editing = false; renderViewer('[data-ci-note]'); } else closeViewer();
    return;
  }
  if (e.key === 'Tab') {
    var list = Array.prototype.filter.call(v.el.querySelectorAll('button:not([disabled]),a[href],input'), function (n) { return n.offsetParent !== null; });
    if (!list.length) return;
    var first = list[0], last = list[list.length - 1];
    if (!v.el.contains(doc.activeElement)) { e.preventDefault(); first.focus(); }
    else if (e.shiftKey && doc.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && doc.activeElement === last) { e.preventDefault(); first.focus(); }
    return;
  }
  if (v.editing || /^(input|textarea)$/i.test((e.target && e.target.tagName) || '')) return;
  if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1); }
  else if (e.key === 'ArrowRight') { e.preventDefault(); step(1); }
}
function saveNote() {
  var v = S.viewer, it = v && findItem(v.id), input = v && v.el.querySelector('[data-ci-note-input]');
  if (!it || !input || v.busy) return;
  var note = cleanNote(input.value), cid = S.cid, id = it.id;
  if (note === text(it.note)) { v.editing = false; renderViewer('[data-ci-note]'); return; }
  v.busy = true; v.message = ''; renderViewer();
  var el = v.el.querySelector('[data-ci-note-input]'); if (el) el.value = input.value;
  rpc('update', { client_id: cid, id: id, note: note }, 30000).then(function (d) {
    var x = findItem(id);
    if (x && cid === S.cid) { x.note = text(d && d.note); x.updated_at = d && d.updated_at; x.updated_by = d && d.updated_by; }
    if (S.viewer && S.viewer.id === id) { S.viewer.editing = false; S.viewer.busy = false; renderViewer('[data-ci-note]'); }
    render();
  }, function (e) {
    if (!S.viewer || S.viewer.id !== id) return;
    S.viewer.busy = false; S.viewer.message = 'Nota non salvata: ' + text(e && e.message);
    renderViewer('[data-ci-note-input]');
    var again = S.viewer.el.querySelector('[data-ci-note-input]'); if (again) again.value = input.value;
  });
}
function removeCurrent() {
  var v = S.viewer, it = v && findItem(v.id);
  if (!it || v.busy) return;
  var who = clientLabel(), cid = S.cid, id = it.id;
  if (!root.confirm('Eliminare l’immagine del ' + dateIt(it.created_at) + (timeIt(it.created_at) ? ' delle ' + timeIt(it.created_at) : '') +
    (who ? ' di ' + who : '') + '?\n\nSparisce dalla galleria del cliente; ne resta una copia di recupero nell’archivio.')) return;
  v.busy = true; v.message = ''; renderViewer();
  rpc('remove', { client_id: cid, id: id, confirm: true }, 30000).then(function () {
    if (cid !== S.cid) return;
    var i = indexOf(id);
    if (i >= 0) {
      S.items.splice(i, 1);
      S.total = Math.max(0, S.total - 1);
    }
    if (S.thumbs[id]) { URL.revokeObjectURL(S.thumbs[id]); delete S.thumbs[id]; }
    for (var k = 0; k < S.full.length; k++) if (S.full[k].id === id) { URL.revokeObjectURL(S.full.splice(k, 1)[0].url); break; }
    if (S.viewer && S.viewer.id === id) {
      var next = S.items[Math.min(Math.max(i, 0), S.items.length - 1)];
      if (next) { S.viewer.busy = false; S.viewer.id = next.id; S.viewer.zoom = false; S.viewer.broken = false; renderViewer('[data-ci-close]'); showFull(); }
      else closeViewer();
    }
    render();
  }, function (e) {
    if (!S.viewer || S.viewer.id !== id) return;
    S.viewer.busy = false; S.viewer.message = 'Immagine non eliminata: ' + text(e && e.message);
    renderViewer();
  });
}

/* ---------- Stili ---------- */
var G = '#cdImages ';
// Galleria dentro il raccoglitore: i selettori partono da #cdImages per prevalere sugli stili dei pulsanti del raccoglitore.
var CSS = [
  G + '{min-height:240px}',
  G + '.ciGallery{position:relative;border:1px solid #e1dde0;background:#fff;border-radius:15px;padding:18px;margin-top:18px;font-family:inherit;color:#27272a}',
  G + '.ciGallery *{box-sizing:border-box}',
  G + '.ciHead{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;margin-bottom:16px}',
  G + '.ciHead h2{margin:0;font-size:21px;line-height:1.25;font-weight:800}',
  G + '.ciHead p{margin:5px 0 0;font-size:12px;line-height:1.6;color:#71717c}',
  G + '.ciActions{display:flex;gap:7px;flex-wrap:wrap;justify-content:flex-end}',
  G + '.ciBtn,.ciViewer .ciBtn{font-family:inherit;cursor:pointer;min-height:42px;border:1px solid #dddde2;background:#fff;color:#41414a;border-radius:10px;padding:9px 13px;font-size:12px;font-weight:700;line-height:1.35;text-decoration:none;display:inline-flex;align-items:center;justify-content:center;gap:6px}',
  G + '.ciBtn:hover{border-color:#b62037;background:#fff7f8}',
  G + '.ciBtn:focus-visible,' + G + '.ciTile:focus-visible,.ciViewer .ciBtn:focus-visible{outline:3px solid #e393a1;outline-offset:3px}',
  G + '.ciBtn:disabled,.ciViewer .ciBtn:disabled{opacity:.55;cursor:default}',
  G + '.ciBtn.ciPrimary{background:#aa1730;color:#fff;border-color:#aa1730}',
  G + '.ciBtn.ciPrimary:hover{background:#94142a;border-color:#94142a}',
  G + '.ciError,.ciViewer .ciVError{padding:12px;background:#fff0f1;color:#9b142c;border-radius:8px;margin:10px 0;font-size:13px;line-height:1.5}',
  G + '.ciStatus{font-size:13px;color:#71717c;padding:24px 4px;margin:0}',
  G + '.ciEmpty{padding:30px 20px;background:#faf9fa;border:1px dashed #ddd5d8;border-radius:12px;font-size:13px;line-height:1.65;color:#6b6268}',
  G + '.ciEmpty p{margin:4px 0 0}',
  G + '.ciDay{margin-top:18px}',
  G + '.ciDay h3{display:flex;align-items:center;gap:8px;margin:0 0 10px;font-size:13px;font-weight:800;color:#8f2436}',
  G + '.ciDay h3 small{display:inline-flex;align-items:center;justify-content:center;min-width:22px;height:22px;padding:0 6px;border-radius:7px;background:#f2f2f5;color:#71717c;font-size:11px}',
  G + '.ciGrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px}',
  G + '.ciTile{position:relative;display:block;width:100%;height:auto;min-height:0;aspect-ratio:1/1;padding:0;margin:0;border:1px solid #e3e0e3;border-radius:12px;overflow:hidden;background:#f4f2f4;cursor:zoom-in;font:inherit;color:inherit;text-align:left}',
  G + '.ciTile:hover{border-color:#b62037;background:#f4f2f4}',
  G + '.ciTile img{position:absolute;inset:0;display:block;width:100%;height:100%;object-fit:cover;transition:transform .2s ease}',
  G + '.ciTile:hover img{transform:scale(1.03)}',
  G + '.ciTileMeta{position:absolute;left:0;right:0;bottom:0;display:flex;flex-direction:column;gap:2px;padding:20px 9px 7px;background:linear-gradient(transparent,rgba(20,12,18,.75));color:#fff;font-size:11px;line-height:1.3;font-weight:700}',
  G + '.ciTileMeta span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-weight:500}',
  G + '.ciNoThumb{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;padding:10px 10px 34px;font-size:11px;font-weight:600;color:#8a8790;text-align:center}',
  G + '.ciMore{display:flex;justify-content:center;margin-top:18px}',
  G + '.ciUploads{border:1px solid #ecdfe3;background:#fdf9fa;border-radius:12px;padding:12px 14px;margin:0 0 14px}',
  G + '.ciUploads.ciUploadsError{border-color:#efc3ca;background:#fff5f6}',
  G + '.ciUploads header{display:flex;align-items:center;justify-content:space-between;gap:10px;font-size:13px}',
  G + '.ciUploads ul{list-style:none;margin:8px 0 0;padding:0;display:grid;gap:4px}',
  G + '.ciUp{display:flex;align-items:center;gap:10px;font-size:12px;line-height:1.4;min-height:30px}',
  G + '.ciUpName{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#3f3f46}',
  G + '.ciUpState{color:#71717c;text-align:right}',
  G + '.ciUp-working .ciUpState{color:#aa1730;font-weight:700}',
  G + '.ciUp-done .ciUpState{color:#1f7a45;font-weight:700}',
  G + '.ciUp-error .ciUpState{color:#9b142c;font-weight:700}',
  G + '.ciUp .ciBtn{min-height:30px;padding:4px 10px}',
  G + '.ciDrop{display:none;position:absolute;inset:0;border:3px dashed #aa1730;border-radius:15px;background:rgba(255,247,248,.93);align-items:center;justify-content:center;font-size:16px;font-weight:800;color:#aa1730;pointer-events:none;z-index:2}',
  G + '.ciGallery.ciDragOver .ciDrop{display:flex}',
  // Immagine grande: sopra tutta l'interfaccia (barra laterale compresa), come il visore delle foto della chat.
  '.ciViewer{position:fixed;inset:0;z-index:2147483400;display:flex;flex-direction:column;background:#141014;color:#fff;font-family:"Segoe UI",Arial,sans-serif}',
  '.ciViewer *{box-sizing:border-box}',
  '.ciViewer .ciBtn{border-color:rgba(255,255,255,.28);background:rgba(255,255,255,.08);color:#fff}',
  '.ciViewer .ciBtn:hover{background:rgba(255,255,255,.18);border-color:rgba(255,255,255,.5)}',
  '.ciViewer .ciBtn.ciPrimary{background:#c21c3a;border-color:#c21c3a}',
  '.ciViewer .ciBtn.ciDanger{color:#ffb4bf;border-color:rgba(255,160,175,.5)}',
  '.ciVTop{display:flex;align-items:center;justify-content:space-between;gap:14px;padding:12px 16px;flex:0 0 auto}',
  '.ciVMeta{min-width:0;display:flex;flex-direction:column;gap:3px}',
  '.ciVMeta b{font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
  '.ciVMeta span{font-size:12px;color:rgba(255,255,255,.72)}',
  '.ciVActions{display:flex;gap:8px;flex:0 0 auto}',
  '.ciViewer .ciClose{min-width:44px;font-size:16px}',
  '.ciVStage{position:relative;flex:1 1 auto;min-height:0;display:flex;align-items:center;justify-content:center;padding:4px 70px}',
  '.ciVImg{max-width:100%;max-height:100%;object-fit:contain;border-radius:4px;cursor:zoom-in;user-select:none;-webkit-user-select:none}',
  '.ciVImg.ciVBlur{filter:blur(6px);opacity:.75;cursor:default;width:min(100%,900px);height:auto}',
  '.ciVStage.ciZoom{display:block;overflow:auto;text-align:center}',
  '.ciVStage.ciZoom .ciVImg{max-width:none;max-height:none;cursor:zoom-out}',
  '.ciVLoading{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);margin:0;padding:10px 16px;border-radius:10px;background:rgba(0,0,0,.6);font-size:13px}',
  '.ciVStage .ciVError{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);max-width:min(520px,80%);text-align:center}',
  '.ciViewer .ciVNav{position:absolute;top:50%;transform:translateY(-50%);width:50px;height:66px;min-height:0;font-size:30px;line-height:1;padding:0;z-index:1}',
  '.ciViewer .ciZoom .ciVNav{position:fixed}',
  '.ciViewer .ciVPrev{left:10px}.ciViewer .ciVNext{right:10px}',
  '.ciViewer .ciVNav:disabled{opacity:.25}',
  '.ciVBottom{flex:0 0 auto;display:flex;align-items:center;justify-content:center;gap:10px;flex-wrap:wrap;padding:12px 16px 16px}',
  '.ciVNote{margin:0;max-width:min(760px,100%);font-size:14px;line-height:1.5;text-align:center;overflow-wrap:anywhere}',
  '.ciVNoNote{color:rgba(255,255,255,.6);font-style:italic}',
  '.ciVNoteEdit{display:flex;align-items:center;gap:8px;flex:1 1 360px;max-width:640px;font-size:12px}',
  '.ciVNoteEdit input{flex:1;min-width:0;min-height:42px;border-radius:10px;border:1px solid rgba(255,255,255,.4);background:#fff;color:#1f1f27;padding:8px 12px;font:inherit;font-size:16px}',
  '.ciVBottom .ciVError{flex-basis:100%;text-align:center;margin:4px 0 0}',
  '@media (max-width:820px){' + G + '.ciHead{flex-direction:column}' + G + '.ciActions{justify-content:flex-start}' + G + '.ciGrid{grid-template-columns:repeat(auto-fill,minmax(120px,1fr))}.ciVStage{padding:4px 8px}.ciViewer .ciVNav{width:42px;height:56px;background:rgba(0,0,0,.45)}.ciVTop{flex-wrap:wrap}}',
  '@media (hover:none){' + G + '.ciTile:hover img{transform:none}}',
  '@media (prefers-reduced-motion:reduce){' + G + '.ciTile img{transition:none}}',
  '@media print{' + G + '.ciActions,' + G + '.ciUploads,' + G + '.ciDrop{display:none!important}' + G + '.ciGallery{border:0;padding:0}' + G + '.ciTile{break-inside:avoid}}'
].join('\n');

function boot() {
  if (!doc.getElementById('optykerClientImagesCss')) {
    var s = doc.createElement('style');
    s.id = 'optykerClientImagesCss';
    s.textContent = CSS;
    doc.head.appendChild(s);
  }
  doc.addEventListener('paste', onPaste);
  root.addEventListener('beforeunload', function (e) {
    if (!busyUploads()) return;
    e.preventDefault();
    e.returnValue = 'Caricamento delle immagini in corso.';
    return e.returnValue;
  });
  // Cliente cambiato, uscita dall'account o raccoglitore chiuso: niente immagini rimaste a schermo, nemmeno
  // per l'attimo prima che il raccoglitore torni alle schede del nuovo cliente.
  setInterval(function () {
    if (!S.cid && !S.viewer) return;
    if (!stale()) { if (S.viewer && !visible()) closeViewer(); return; }
    if (!logged()) S.uploads = S.uploads.filter(function (u) { return u.state === 'working'; });
    if (S.host && S.host.isConnected) S.host.innerHTML = '';
    reset('');
    S.host = null;
  }, 250);
}

root.OPTYKER_CLIENT_IMAGES = { version: VERSION, mount: mount, open: openViewer, close: closeViewer, reload: function () { load(false); }, helpers: helpers };
if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', boot, { once: true }); else boot();
})(typeof window === 'undefined' ? globalThis : window);
