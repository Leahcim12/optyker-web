/* OPTYKER_CLIENT_IMAGES_20261221
   Clienti › Galleria: immagini, video e file del cliente (foto, referti, topografie, fondo oculare, PDF…).
   Si apre dalla barra del cliente (Anagrafica · Schede cliente · Ordini · Documenti · Galleria · Chat).
   «+ Carica» sceglie uno o più file di qualsiasi tipo (sull'iPad anche «Fotocamera» per foto e video); si possono
   anche trascinare sulla galleria o incollare con Ctrl+V. Filtri Tutto · Immagini · Video · File.
   - Immagini: ridotte nella pagina (lato lungo al massimo 2560 px, JPEG, senza EXIF come la posizione GPS) con la
     miniatura da 400 px; file nel database (API optyker_client_images_api con le credenziali dell'operatore).
   - Video e file (fino a 50 MB l'uno): la funzione optyker-client-media controlla l'operatore e dà un indirizzo
     firmato per inviarli direttamente all'archivio privato «optyker-client-media», con la barra di avanzamento;
     per i video la pagina prepara anche un fotogramma come miniatura e ne legge la durata. Per vederli o
     scaricarli la funzione dà indirizzi firmati validi un'ora. Programmi e pagine web non si caricano.
   Una voce si apre grande: frecce o scorrimento per le altre, video con i comandi, PDF da sfogliare qui
   (pagine, zoom; PDF.js da /vendor/pdfjs-4.10.38/), altri documenti con «Apri» e «Scarica», nota ed Elimina (con conferma).
   - Video che il browser non sa riprodurre (AVI dei dispositivi, WMV, MPG…, o un formato che questo browser non
     legge): la pagina prepara una volta sola una versione per la visione (MP4 H.264, FFmpeg in WebAssembly da
     /vendor/ffmpeg-core-0.12.10/) e la salva accanto all'originale; da lì in poi si apre subito su ogni dispositivo.
     Succede subito dopo il caricamento o, per i video caricati prima, alla prima apertura. */
(function (root) {
'use strict';
var VERSION = '20261227-media3';
var THUMB_SIDE = 400;
var MAX_BYTES = 4718592;      // 4,5 MB: sotto il limite di 5 MB dell'API
var MAX_SOURCE = 62914560;    // 60 MB: file di partenza più grandi rifiutati prima di aprirli
var PAGE = 60;
var FULL_CACHE = 6;
var STEPS = [[2560, 0.86], [2560, 0.74], [1920, 0.72], [1440, 0.7]];
var IMAGE_NAME = /\.(jpe?g|jfif|png|webp|gif|bmp|heic|heif|avif|tiff?)$/i;
var MEDIA_MAX = 52428800;     // 50 MB per video e file (archivio Storage)
var VIDEO_NAME = /\.(mp4|m4v|mov|qt|webm|mkv|avi|3gp|3g2|mts|m2ts|wmv|mpe?g|ogv)$/i;
// Come optyker_private.client_media_blocked: programmi, script e pagine web.
var BLOCKED_NAME = /\.(exe|msi|msp|bat|cmd|com|scr|pif|cpl|dll|sys|drv|ocx|vbs|vbe|js|jse|mjs|cjs|wsf|wsh|ws|ps1|psm1|psd1|sh|bash|zsh|csh|jar|apk|aab|ipa|app|dmg|pkg|deb|rpm|run|bin|html?|xhtml|shtml|mht|mhtml|svgz?|php|aspx?|jsp|cgi|pl|py|rb|hta|lnk|reg|msc|gadget|url|webloc|desktop|scf|inf|chm|appx|msix|xbap|application)$/i;
var BLOCKED_TYPE = /^(text\/html|application\/xhtml\+xml|image\/svg\+xml|application\/javascript|text\/javascript|application\/x-msdownload|application\/x-msdos-program|application\/x-sh|application\/x-executable|application\/java-archive|application\/vnd\.android\.package-archive)$/i;
var PDFJS_DIR = '/vendor/pdfjs-4.10.38/';
var PDF_ZOOMS = [1, 1.25, 1.5, 2, 3];
var PDF_MAX_PIXELS = 12000000; // sotto il limite di Safari su iPad per ogni pagina disegnata
var KINDS = [['', 'Tutto'], ['image', 'Immagini'], ['video', 'Video'], ['file', 'File']];
// Contenitori che nessun browser riproduce: si prepara subito la versione per la visione.
var NO_BROWSER_VIDEO = /\.(avi|wmv|asf|mpe?g|mpe|m2v|mts|m2ts|vob|flv|f4v|divx|xvid|dv)$/i;
var FFMPEG_DIR = '/vendor/ffmpeg-core-0.12.10/';
// MP4 H.264 + AAC che ogni browser riproduce; lato lungo al massimo 1920 px, dimensioni pari.
var CONVERT_ARGS = ['-map', '0:v:0', '-map', '0:a:0?', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p',
  '-vf', "scale='trunc(min(1920,iw)/2)*2':-2", '-c:a', 'aac', '-b:a', '128k', '-ac', '2', '-movflags', '+faststart'];
// Lavoratore (Web Worker) che carica FFmpeg e converte; testo a sé perché gira fuori dalla pagina.
var CONVERT_WORKER = [
  'var logs = [];',
  'self.onmessage = function (e) {',
  '  var m = e.data || {}, stage = "load";',
  '  if (m.type !== "convert") return;',
  '  (async function () {',
  '    importScripts(m.coreURL);',
  '    var core = await self.createFFmpegCore({ mainScriptUrlOrBlob: m.coreURL + "#" + btoa(JSON.stringify({ wasmURL: m.wasmURL, workerURL: "" })) });',
  '    stage = "exec";',
  '    core.setLogger(function (x) { logs.push(String(x && x.message || "")); if (logs.length > 300) logs.splice(0, 100); });',
  '    core.setProgress(function (x) { self.postMessage({ type: "progress", progress: x && x.progress }); });',
  '    self.postMessage({ type: "loaded" });',
  '    core.FS.writeFile("/in", new Uint8Array(m.data));',
  '    m.data = null;',
  '    core.exec.apply(core, ["-hide_banner", "-i", "/in"].concat(m.args, ["/out.mp4"]));',
  '    if (core.ret !== 0) throw new Error("ffmpeg " + core.ret);',
  '    var out = core.FS.readFile("/out.mp4");',
  '    if (!out || !out.length) throw new Error("uscita vuota");',
  '    self.postMessage({ type: "done", data: out.buffer }, [out.buffer]);',
  '  })().catch(function (err) {',
  '    self.postMessage({ type: "error", stage: stage, message: String(err && err.message || err), logs: logs.slice(-30) });',
  '  });',
  '};'
].join('\n');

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
// Tipo di caricamento: immagine (ridotta nella pagina), video o file (archivio).
function kindOf(f) {
  var t = text(f && f.type).toLowerCase(), n = text(f && f.name);
  if (/^video\//.test(t) || (!/^image\//.test(t) && VIDEO_NAME.test(n))) return 'video';
  if ((/^image\//.test(t) && !/svg/.test(t)) || (!t && IMAGE_NAME.test(n))) return 'image';
  return 'file';
}
function isBlocked(f) { return BLOCKED_NAME.test(text(f && f.name)) || BLOCKED_TYPE.test(text(f && f.type)); }
// Video che serve convertire per vederlo (nessun browser lo riproduce così com'è).
function needsPlayCopy(name) { return NO_BROWSER_VIDEO.test(text(name)); }
function fileExt(name) { var m = /\.([A-Za-z0-9]{1,8})$/.exec(text(name)); return m ? m[1].toLowerCase() : ''; }
// Sigla per la casella di un file: PDF, DOCX, XLSX…
function extLabel(it) {
  var e = fileExt(it && it.file_name), t = text(it && it.mime_type).toLowerCase();
  if (e) return e.toUpperCase().slice(0, 5);
  if (t === 'application/pdf') return 'PDF';
  if (/^video\//.test(t)) return 'VIDEO';
  if (/^image\//.test(t)) return 'IMG';
  return 'FILE';
}
function isPdf(it) { return text(it && it.mime_type).toLowerCase() === 'application/pdf' || fileExt(it && it.file_name) === 'pdf'; }
// Si apre nel browser (nuova scheda) invece di essere solo scaricato.
function opensInBrowser(it) {
  var t = text(it && it.mime_type).toLowerCase(), e = fileExt(it && it.file_name);
  return t === 'application/pdf' || e === 'pdf' || /^text\/plain/.test(t) || e === 'txt' || /^(image\/(jpeg|png|gif|webp|bmp)|audio\/|video\/)/.test(t);
}
function durationLabel(sec) {
  var s = Math.round(+sec || 0);
  if (!(s > 0)) return '';
  var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  return (h ? h + ':' + pad(m) : String(m)) + ':' + pad(x);
}
// «3 immagini · 1 video · 2 file» dai conteggi per tipo.
function countsLabel(c) {
  c = c || {};
  var out = [], n;
  if ((n = +c.image || 0)) out.push(n + (n === 1 ? ' immagine' : ' immagini'));
  if ((n = +c.video || 0)) out.push(n + ' video');
  if ((n = +c.file || 0)) out.push(n + ' file');
  return out.join(' · ');
}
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

// Messaggio per l'operatore dalla risposta della funzione dei video e file.
function mediaError(status, x) {
  if (status === 404 && !(x && x.ok === false)) return 'Video e file non sono ancora attivi sul server: riprova tra qualche minuto.';
  if (x && x.auth === false) return 'Accesso non riuscito (' + (text(x.error) || 'credenziali non valide') + '): esci e accedi di nuovo.';
  return text(x && (x.error || x.message)) || ('Errore del server (' + status + ').');
}
// Messaggio per l'operatore quando l'archivio rifiuta l'invio del file.
function storageError(status, body) {
  if (status === 413 || /maximum allowed size|too large|payload/i.test(text(body))) return 'File troppo grande per l’archivio: massimo 50 MB.';
  if (status === 400 && /mime type|not supported/i.test(text(body))) return 'L’archivio non accetta questo tipo di file.';
  if (status === 0) return 'Connessione interrotta durante l’invio: riprova.';
  return 'Invio all’archivio non riuscito (' + status + '): riprova.';
}

var helpers = { VERSION: VERSION, fitSize: fitSize, cleanNote: cleanNote, isImageFile: isImageFile, dayKey: dayKey,
  dayLabel: dayLabel, groupByDay: groupByDay, sortItems: sortItems, mergeItems: mergeItems, sizeLabel: sizeLabel,
  downloadName: downloadName, apiError: apiError, esc: esc, kindOf: kindOf, isBlocked: isBlocked, fileExt: fileExt,
  extLabel: extLabel, isPdf: isPdf, opensInBrowser: opensInBrowser, durationLabel: durationLabel, countsLabel: countsLabel,
  mediaError: mediaError, storageError: storageError, MEDIA_MAX: MEDIA_MAX, needsPlayCopy: needsPlayCopy,
  CONVERT_ARGS: CONVERT_ARGS, CONVERT_WORKER: CONVERT_WORKER, FFMPEG_DIR: FFMPEG_DIR };
if (typeof module !== 'undefined' && module.exports) module.exports = helpers;
if (!root || !root.document || root.OPTYKER_CLIENT_IMAGES) return;

var doc = root.document;
var S = {
  cid: '', user: '', host: null,
  items: [], total: 0, loaded: false, loading: false, error: '', loadSeq: 0, filter: '', counts: {},
  thumbs: {}, full: [], fullPending: {}, links: {}, linkPending: {}, progressTimer: 0, playBlobs: {},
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

// Funzione optyker-client-media: video e file nell'archivio privato.
function mediaApi(action, payload, ms) {
  var c = cloud();
  if (!logged()) return Promise.reject(new Error('Sessione operatore non disponibile: accedi di nuovo.'));
  var ctl = typeof AbortController === 'function' ? new AbortController() : null;
  var timer = setTimeout(function () { if (ctl) ctl.abort(); }, ms || 30000);
  return fetch(c.root + '/functions/v1/optyker-client-media', {
    method: 'POST', cache: 'no-store', signal: ctl ? ctl.signal : undefined,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: text(c.username), password: text(c.password), action: action, payload: payload || {} })
  }).then(function (r) {
    return r.json().catch(function () { return null; }).then(function (x) {
      if (!r.ok || !x || x.ok !== true) { var e = new Error(mediaError(r.status, x)); e.retry = !!(x && x.retry); throw e; }
      return x.data;
    });
  }, function (e) {
    if (e && e.name === 'AbortError') throw new Error('Il server non ha risposto in tempo: riprova.');
    throw new Error('Connessione non riuscita: controlla Internet e riprova.');
  }).then(function (d) { clearTimeout(timer); return d; }, function (e) { clearTimeout(timer); throw e; });
}
// Invio diretto all'archivio con l'indirizzo firmato (come uploadToSignedUrl di supabase-js), con l'avanzamento.
function putFile(url, file, name, onProgress, upsert) {
  return new Promise(function (resolve, reject) {
    var c = cloud(), xhr = new XMLHttpRequest(), fd = new FormData();
    fd.append('cacheControl', '3600');
    fd.append('', file, name || 'file');
    xhr.open('PUT', url);
    if (c.key) xhr.setRequestHeader('apikey', c.key);
    xhr.setRequestHeader('x-upsert', upsert ? 'true' : 'false');
    xhr.timeout = 30 * 60 * 1000;
    if (xhr.upload) xhr.upload.onprogress = function (e) { if (e.lengthComputable && e.total) onProgress(e.loaded / e.total); };
    xhr.onload = function () { if (xhr.status >= 200 && xhr.status < 300) { onProgress(1); resolve(); } else reject(new Error(storageError(xhr.status, xhr.responseText))); };
    xhr.onerror = function () { reject(new Error(storageError(0, ''))); };
    xhr.ontimeout = function () { reject(new Error('Invio troppo lento: riprova con una connessione migliore.')); };
    xhr.send(fd);
  });
}
// Durata, dimensioni e un fotogramma (miniatura) di un video scelto; mai un errore: senza dati la casella ha l'icona.
function videoInfo(file) {
  return new Promise(function (resolve) {
    var url = URL.createObjectURL(file), v = doc.createElement('video'), done = false, timer = 0;
    var finish = function (info) {
      if (done) return;
      done = true; clearTimeout(timer);
      try { v.removeAttribute('src'); v.load(); } catch (e) { /* già chiuso */ }
      URL.revokeObjectURL(url);
      resolve(info || {});
    };
    timer = setTimeout(function () { finish({ duration: isFinite(v.duration) ? v.duration : null, width: v.videoWidth || null, height: v.videoHeight || null }); }, 12000);
    v.muted = true; v.playsInline = true; v.setAttribute('playsinline', ''); v.setAttribute('muted', ''); v.preload = 'auto';
    v.onerror = function () { finish({}); };
    v.onloadeddata = function () {
      v.onloadeddata = null;
      var dur = isFinite(v.duration) && v.duration > 0 ? v.duration : null;
      var grab = function () {
        var w = v.videoWidth, h = v.videoHeight, info = { duration: dur, width: w || null, height: h || null };
        if (!w || !h) { finish(info); return; }
        var s = fitSize(w, h, THUMB_SIDE), cv = doc.createElement('canvas');
        cv.width = s.width; cv.height = s.height;
        try { cv.getContext('2d').drawImage(v, 0, 0, s.width, s.height); } catch (e) { finish(info); return; }
        cv.toBlob(function (b) { cv.width = 0; cv.height = 0; if (b && b.size) info.thumbBlob = b; finish(info); }, 'image/jpeg', 0.72);
      };
      var at = dur ? Math.min(1, dur / 3) : 0;
      if (at > 0.05) { v.onseeked = function () { v.onseeked = null; grab(); }; try { v.currentTime = at; } catch (e) { grab(); } }
      else grab();
    };
    v.src = url;
  });
}
function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
// Indirizzi firmati per vedere e scaricare un video o un file (validi un'ora: tenuti 50 minuti).
function freshLink(id) { var l = S.links[id]; return l && Date.now() - l.at < 50 * 60 * 1000 ? l : null; }
function mediaLink(it) {
  var id = it.id, cid = S.cid, have = freshLink(id);
  if (have) return Promise.resolve(have);
  if (S.linkPending[id]) return S.linkPending[id];
  var p = mediaApi('open', { client_id: cid, id: id }, 30000).then(function (d) {
    if (cid !== S.cid) throw new Error('Il cliente è cambiato.');
    S.links[id] = { url: text(d && d.url), download_url: text(d && d.download_url), play_url: text(d && d.play_url), at: Date.now() };
    return S.links[id];
  });
  S.linkPending[id] = p;
  var done = function () { if (S.linkPending[id] === p) delete S.linkPending[id]; };
  p.then(done, done);
  return p;
}

/* ---------- Versione per la visione dei video ---------- */
// Byte di un file come Blob, con l'avanzamento (convertitore e video dall'archivio).
function fetchBlob(url, type, onProgress, what) {
  return fetch(url).then(function (r) {
    if (!r.ok) throw new Error(what + ' non raggiungibile (' + r.status + '): riprova.');
    var total = +r.headers.get('content-length') || 0;
    if (!total || !r.body || !r.body.getReader) return r.blob().then(function (b) { return new Blob([b], { type: type }); });
    var reader = r.body.getReader(), chunks = [], got = 0;
    var next = function () {
      return reader.read().then(function (x) {
        if (x.done) return new Blob(chunks, { type: type });
        chunks.push(x.value); got += x.value.length; onProgress(Math.min(1, got / total));
        return next();
      });
    };
    return next();
  }, function () { throw new Error('Connessione non riuscita: controlla Internet e riprova.'); });
}
// FFmpeg (stessa origine) come indirizzi blob: il lavoratore li carica senza altre richieste di rete.
function loadTools(onProgress) {
  var base = FFMPEG_DIR, js = 0, wasm = 0;
  var tell = function () { onProgress(js * 0.01 + wasm * 0.99); };
  return Promise.all([
    fetchBlob(base + 'ffmpeg-core.js', 'text/javascript', function (p) { js = p; tell(); }, 'Convertitore video'),
    fetchBlob(base + 'ffmpeg-core.wasm', 'application/wasm', function (p) { wasm = p; tell(); }, 'Convertitore video')
  ]).then(function (b) { return { js: URL.createObjectURL(b[0]), wasm: URL.createObjectURL(b[1]) }; }, function (e) {
    var x = new Error('Convertitore video non scaricato: controlla la connessione e riprova.'); x.cause = e; throw x;
  });
}
// Converte in MP4 (H.264) nel browser; { promise, cancel }. data: ArrayBuffer (ceduto al lavoratore).
function convertVideo(data, tools, onProgress, onLoaded) {
  var worker = null, url = '', settle = null;
  var promise = new Promise(function (resolve, reject) {
    settle = function (err, blob) {
      if (!settle) return;
      settle = null;
      if (worker) worker.terminate();
      worker = null;
      if (url) URL.revokeObjectURL(url);
      if (err) reject(err); else resolve(blob);
    };
    try {
      url = URL.createObjectURL(new Blob([CONVERT_WORKER], { type: 'text/javascript' }));
      worker = new Worker(url);
    } catch (e) { settle(new Error('Questo browser non riesce a preparare il video.')); return; }
    worker.onmessage = function (e) {
      var m = e.data || {};
      if (m.type === 'progress') { if (onProgress) onProgress(Math.max(0, Math.min(1, +m.progress || 0))); }
      else if (m.type === 'loaded') { if (onLoaded) onLoaded(); }
      else if (m.type === 'done') { if (settle) settle(null, new Blob([m.data], { type: 'video/mp4' })); }
      else if (m.type === 'error' && settle) {
        settle(new Error(m.stage === 'load' ? 'Convertitore video non avviato su questo dispositivo: aggiorna la pagina e riprova.'
          : 'Questo video non si riesce a convertire per la visione: scaricalo con «Scarica».'));
      }
    };
    worker.onerror = function () { if (settle) settle(new Error('Convertitore video non avviato: aggiorna la pagina e riprova.')); };
    worker.postMessage({ type: 'convert', coreURL: tools.js, wasmURL: tools.wasm, data: data, args: CONVERT_ARGS }, [data]);
  });
  return { promise: promise, cancel: function () { if (settle) { var e = new Error('Annullato.'); e.cancelled = true; settle(e); } } };
}
function finishPlay(cid, id, extra, tries) {
  var payload = { client_id: cid, id: id };
  Object.keys(extra || {}).forEach(function (k) { payload[k] = extra[k]; });
  return mediaApi('finish_play', payload, 30000).then(null, function (e) {
    if (e && e.retry && tries > 0) return wait(1500).then(function () { return finishPlay(cid, id, extra, tries - 1); });
    throw e;
  });
}
// Salva la versione per la visione accanto all'originale; completa durata, dimensioni e miniatura se mancano.
function savePlay(cid, id, mp4, onProgress) {
  var info = {};
  return videoInfo(mp4).then(function (x) {
    info = x || {};
    return info.thumbBlob ? toBase64(info.thumbBlob) : '';
  }).then(function (thumb) {
    info.thumb = thumb;
    return mediaApi('prepare_play', { client_id: cid, id: id }, 30000);
  }).then(function (d) {
    if (!d || !d.upload_url) throw new Error('Risposta del server non valida: riprova.');
    return putFile(d.upload_url, mp4, 'visione.mp4', onProgress || function () {}, true);
  }).then(function () {
    return finishPlay(cid, id, { duration: info.duration || null, width: info.width || null, height: info.height || null,
      thumb_base64: info.thumb || null }, 2);
  });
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
  Object.keys(S.playBlobs).forEach(function (k) { URL.revokeObjectURL(S.playBlobs[k]); });
  S.thumbs = {}; S.full = []; S.fullPending = {}; S.links = {}; S.linkPending = {}; S.playBlobs = {};
}
function reset(cid) {
  closeViewer();
  forget();
  S.items = []; S.total = 0; S.loaded = false; S.loading = false; S.error = ''; S.loadSeq++; S.filter = ''; S.counts = {};
  S.cid = text(cid); S.user = text(cloud().username);
}

/* ---------- Elenco ---------- */
function load(more) {
  if (!logged() || !S.cid || S.loading) return;
  var cid = S.cid, seq = ++S.loadSeq, offset = more ? S.items.length : 0, started = Date.now();
  S.loading = true; S.error = ''; render();
  var kind = S.filter;
  rpc('list', { client_id: cid, offset: offset, limit: PAGE, kind: kind || null }, 45000).then(function (d) {
    if (seq !== S.loadSeq || cid !== S.cid || kind !== S.filter) return;
    S.counts = d && d.counts && typeof d.counts === 'object' ? d.counts : {};
    var items = Array.isArray(d && d.items) ? d.items : [];
    items.forEach(thumbUrl);
    if (more) S.items = mergeItems(S.items, items);
    else {
      // Le foto caricate mentre l'elenco era in viaggio restano visibili.
      var recent = S.items.filter(function (it) { return it._addedAt && it._addedAt >= started && (!kind || it.kind === kind); });
      S.items = mergeItems(recent, items);
      var keep = {};
      S.items.forEach(function (it) { keep[it.id] = 1; });
      if (!kind) Object.keys(S.thumbs).forEach(function (k) { if (!keep[k]) { if (S.thumbs[k]) URL.revokeObjectURL(S.thumbs[k]); delete S.thumbs[k]; } });
    }
    S.total = Math.max(+(d && d.total) || 0, S.items.length);
    S.loaded = true;
  }, function (e) {
    if (seq !== S.loadSeq || cid !== S.cid) return;
    S.error = text(e && e.message) || 'Caricamento della galleria non riuscito.';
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
      var e = new Error('Immagine non leggibile da questo browser.');
      e.undecodable = true; // la si carica come file, così com'è
      reject(e);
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
    var kind = kindOf(f), size = +(f && f.size) || 0, why = '';
    if (isBlocked(f)) why = 'Questo tipo di file non si può caricare (programmi, script e pagine web).';
    else if (!size) why = 'File vuoto.';
    else if (kind === 'image' ? size > MAX_SOURCE : size > MEDIA_MAX)
      why = kind === 'image' ? 'File troppo grande (oltre 60 MB).' : 'File troppo grande: massimo 50 MB' + (kind === 'video' ? ' (registra un video più corto).' : '.');
    S.uploads.push({ id: ++S.upSeq, cid: cid, kind: kind, name: text(f && f.name) || (kind === 'video' ? 'Video' : kind === 'image' ? 'Immagine' : 'File'),
      file: why ? null : f, state: why ? 'error' : 'waiting', error: why, phase: '', progress: 0 });
  });
  render();
  pump();
}
function pump() {
  if (S.uploading) return;
  var u = null;
  for (var i = 0; i < S.uploads.length; i++) if (S.uploads[i].state === 'waiting') { u = S.uploads[i]; break; }
  if (!u) { scheduleClear(); render(); return; }
  S.uploading = true; u.state = 'working'; u.phase = ''; u.progress = 0; render();
  (u.kind === 'image' ? uploadImage(u) : u.kind === 'convert' ? convertJob(u) : uploadMedia(u)).then(function (res) {
    var file = u.file;
    u.state = 'done'; u.file = null; u.mp4 = null;
    if (u.kind === 'convert') { applyPlay(u.cid, res.item); return; }
    added(res.item, res.prepared);
    // AVI, WMV, MPG…: subito la versione per la visione, così si apre su ogni dispositivo.
    if (res.convert && file) queueConvert({ cid: u.cid, itemId: res.item.id, name: u.name, file: file });
  }, function (e) {
    u.state = 'error'; u.error = text(e && e.message) || 'Caricamento non riuscito.';
    if (e && e.final) u.file = null; // riprovare non serve
  }).then(function () {
    S.uploading = false; pump();
    if (S.viewer) renderViewer();
  });
}
// Versione per la visione di un video già nella galleria: dal file appena caricato o dall'archivio.
function queueConvert(o) {
  for (var i = 0; i < S.uploads.length; i++) {
    var x = S.uploads[i];
    if (x.kind === 'convert' && x.itemId === o.itemId && x.state !== 'done') {
      if (x.state === 'error') { x.state = 'waiting'; x.error = ''; if (o.file) x.file = o.file; if (o.url) x.url = o.url; render(); pump(); }
      return x;
    }
  }
  if (S.clearTimer) { clearTimeout(S.clearTimer); S.clearTimer = 0; }
  var u = { id: ++S.upSeq, cid: o.cid, kind: 'convert', itemId: o.itemId, name: text(o.name) || 'Video', file: o.file || null,
    url: o.url || '', mp4: null, state: 'waiting', error: '', phase: '', progress: 0 };
  S.uploads.push(u);
  render();
  pump();
  return u;
}
function convertFor(id) {
  for (var i = S.uploads.length - 1; i >= 0; i--) if (S.uploads[i].kind === 'convert' && S.uploads[i].itemId === id) return S.uploads[i];
  return null;
}
function convertJob(u) {
  var cid = u.cid, id = u.itemId;
  var tools = null, data = null;
  var steps = u.mp4 ? Promise.resolve() : (u.file ? Promise.resolve(u.file)
    : u.url ? (u.phase = 'fetch', u.progress = 0, render(), fetchBlob(u.url, 'application/octet-stream', function (p) { u.progress = p; progressSoon(); }, 'Video'))
    : Promise.reject(final('Video da preparare non disponibile: riapri il video.'))).then(function (src) {
      return src.arrayBuffer();
    }).then(function (buf) {
      data = buf;
      u.phase = 'tools'; u.progress = 0; render();
      return loadTools(function (p) { u.progress = p; progressSoon(); });
    }).then(function (t) {
      tools = t;
      u.phase = 'load'; u.progress = 0; render();
      var job = convertVideo(data, tools, function (p) { u.phase = 'convert'; u.progress = p; progressSoon(); }, function () { u.phase = 'convert'; render(); });
      data = null;
      u.cancel = job.cancel;
      return job.promise;
    });
  var free = function () { if (tools) { URL.revokeObjectURL(tools.js); URL.revokeObjectURL(tools.wasm); tools = null; } };
  return steps.then(function (mp4) { free(); return mp4 || u.mp4; }, function (e) { free(); throw e; }).then(function (mp4) {
    u.cancel = null; u.mp4 = mp4; u.file = null; u.url = '';
    // Si vede subito qui; intanto si salva per gli altri dispositivi.
    if (cid === S.cid && !S.playBlobs[id]) S.playBlobs[id] = URL.createObjectURL(mp4);
    if (S.viewer && S.viewer.id === id) { S.viewer.broken = false; renderViewer(); }
    u.phase = 'save'; u.progress = 0; render();
    return savePlay(cid, id, mp4, function (p) { u.progress = p; progressSoon(); });
  }).then(function (item) {
    return { item: item };
  }, function (e) {
    u.cancel = null;
    if (u.mp4) throw new Error('Pronto da vedere qui, ma non salvato per gli altri dispositivi: ' + text(e && e.message));
    throw e;
  });
}
// La versione per la visione è salvata: la voce la usa (anteprima e durata comprese).
function applyPlay(cid, item) {
  if (!item || !item.id || cid !== S.cid) return;
  var it = findItem(item.id);
  if (it) {
    it.play_ready = true;
    ['duration_seconds', 'width', 'height'].forEach(function (k) { if (item[k] != null && it[k] == null) it[k] = item[k]; });
    if (item.thumb_base64 && !S.thumbs[it.id]) { it.thumb_base64 = item.thumb_base64; thumbUrl(it); }
  }
  // Gli indirizzi già firmati restano validi (originale e «Scarica»); qui si vede la copia preparata, altrove quella salvata.
  render();
  if (S.viewer && S.viewer.id === item.id) renderViewer();
}
function final(message) { var e = new Error(message); e.final = true; return e; }
// Immagine: ridotta nella pagina e salvata nel database; se il browser non la sa leggere (HEIC sul PC) va
// nell'archivio come file, così com'è.
function uploadImage(u) {
  return prepare(u.file).then(function (p) {
    return rpc('upload', { client_id: u.cid, file_name: u.name, data_base64: p.data_base64, thumb_base64: p.thumb_base64,
      width: p.width, height: p.height }, 120000).then(function (item) { return { item: item, prepared: p }; });
  }, function (e) {
    if (e && e.undecodable) {
      if (u.file.size > MEDIA_MAX) throw final('Immagine non leggibile da questo browser e troppo grande per l’archivio (massimo 50 MB).');
      u.kind = 'file';
      return uploadMedia(u);
    }
    throw final(text(e && e.message) || 'Immagine non leggibile.');
  });
}
// Video e file: preparazione (operatore e cliente controllati), invio diretto all'archivio, conferma.
function uploadMedia(u) {
  var f = u.file, cid = u.cid, created = null, info = {};
  u.phase = 'prepare'; render();
  return (u.kind === 'video' ? videoInfo(f) : Promise.resolve({})).then(function (x) {
    info = x || {};
    return info.thumbBlob ? toBase64(info.thumbBlob) : '';
  }).then(function (thumb) {
    return mediaApi('prepare', { client_id: cid, kind: u.kind, file_name: u.name, mime_type: text(f.type), size_bytes: f.size,
      width: info.width || null, height: info.height || null, duration: info.duration || null, thumb_base64: thumb || null }, 30000);
  }).then(function (d) {
    created = d && d.item;
    if (!created || !created.id || !d.upload_url) throw new Error('Risposta del server non valida: riprova.');
    u.phase = 'send'; u.progress = 0; render();
    return putFile(d.upload_url, f, u.name, function (p) { u.progress = p; progressSoon(); });
  }).then(function () {
    u.phase = 'finish'; render();
    return finishMedia(cid, created.id, 2);
  }).then(function (item) {
    return { item: item, prepared: { thumbBlob: info.thumbBlob || null }, convert: u.kind === 'video' && needsPlayCopy(u.name) };
  }, function (e) {
    if (created && created.id) mediaApi('abort', { client_id: cid, id: created.id }, 30000).then(null, function () {});
    throw e;
  });
}
function finishMedia(cid, id, tries) {
  return mediaApi('finish', { client_id: cid, id: id }, 30000).then(null, function (e) {
    if (e && e.retry && tries > 0) return wait(1500).then(function () { return finishMedia(cid, id, tries - 1); });
    throw e;
  });
}
// Avanzamento dell'invio: aggiorna solo le righe dei caricamenti, senza ridisegnare la galleria.
function progressSoon() {
  if (S.progressTimer) return;
  S.progressTimer = setTimeout(function () {
    S.progressTimer = 0;
    if (!S.host || !S.host.isConnected) return;
    S.uploads.forEach(function (u) {
      if (u.state !== 'working') return;
      var row = S.host.querySelector('[data-ci-up="' + u.id + '"]');
      if (row) {
        var st = row.querySelector('.ciUpState'), bar = row.querySelector('.ciUpBar i');
        if (st) st.textContent = upState(u);
        if (bar) bar.style.width = Math.round((u.progress || 0) * 100) + '%';
      }
      var vc = u.kind === 'convert' && S.viewer && S.viewer.id === u.itemId ? S.viewer.el.querySelector('.ciVConvert') : null;
      if (vc) {
        var b = vc.querySelector('b'), i = vc.querySelector('.ciUpBar i');
        if (b) b.textContent = upState(u);
        if (i) i.style.width = Math.round((u.progress || 0) * 100) + '%';
      }
    });
  }, 200);
}
function upState(u) {
  if (u.state === 'error') return u.error;
  if (u.state === 'done') return u.kind === 'convert' ? 'Pronto da vedere' : 'Caricato';
  if (u.state === 'waiting') return u.kind === 'convert' ? 'In attesa della preparazione per la visione' : 'In attesa';
  if (u.kind === 'convert') {
    var pct = Math.round((u.progress || 0) * 100) + '%';
    if (u.phase === 'fetch') return 'Lettura del video ' + pct;
    if (u.phase === 'tools') return 'Scaricamento del convertitore ' + pct;
    if (u.phase === 'convert') return 'Preparazione per la visione ' + pct;
    if (u.phase === 'save') return 'Salvataggio per gli altri dispositivi ' + pct;
    return 'Avvio della preparazione per la visione…';
  }
  if (u.kind === 'image') return 'Riduzione e invio…';
  if (u.phase === 'send') return 'Invio ' + Math.round((u.progress || 0) * 100) + '%';
  if (u.phase === 'finish') return 'Verifica…';
  return u.kind === 'video' ? 'Preparazione del video…' : 'Preparazione…';
}
function added(item, p) {
  if (!item || !item.id || text(item.client_id) !== S.cid) return;
  var kind = text(item.kind) || 'image';
  item.kind = kind;
  if (p && p.thumbBlob && !S.thumbs[item.id]) S.thumbs[item.id] = URL.createObjectURL(p.thumbBlob);
  thumbUrl(item);
  if (p && p.mainBlob) rememberFull(item.id, URL.createObjectURL(p.mainBlob));
  item._addedAt = Date.now();
  if (findItem(item.id)) return;
  S.counts[kind] = (+S.counts[kind] || 0) + 1;
  if (!S.filter || S.filter === kind) { S.items = mergeItems(S.items, [item]); S.total += 1; }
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
  S.uploads.forEach(function (u) { if (u.id === id && u.state === 'error' && (u.file || u.url || u.mp4)) { u.state = 'waiting'; u.error = ''; } });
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
    inp.type = 'file'; inp.tabIndex = -1;
    if (camera) { inp.accept = 'image/*,video/*'; inp.setAttribute('capture', 'environment'); } else inp.multiple = true;
    inp.addEventListener('change', function () {
      var list = Array.prototype.slice.call(inp.files || []), cid = text(inp.getAttribute('data-cid'));
      inp.value = '';
      if (!list.length) return;
      if (!cid || cid !== S.cid || !logged()) {
        root.alert('Il cliente è cambiato mentre sceglievi i file: non sono stati caricati. Riprova dal cliente giusto.');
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
  if (!list.length) return;
  e.preventDefault();
  enqueue(list, S.cid);
}

/* ---------- Galleria ---------- */
function tileHTML(it) {
  var kind = it.kind || 'image', url = kind === 'file' ? '' : thumbUrl(it), when = dateIt(it.created_at), at = timeIt(it.created_at);
  var what = kind === 'video' ? 'il video' : kind === 'file' ? 'il file ' + text(it.file_name) : 'l’immagine';
  var label = 'Apri ' + what + ' del ' + when + (at ? ' alle ' + at : '') + (it.note ? '. Nota: ' + it.note : '');
  var body = url ? '<img src="' + esc(url) + '" alt="" loading="lazy" decoding="async">'
    : kind === 'video' ? '<span class="ciTileIcon ciTileVideoIcon" aria-hidden="true">▶</span><span class="ciTileName">' + esc(it.file_name) + '</span>'
    : kind === 'file' ? '<span class="ciTileIcon" aria-hidden="true">' + esc(extLabel(it)) + '</span><span class="ciTileName">' + esc(it.file_name) + '</span>'
    : '<span class="ciNoThumb">Anteprima non disponibile</span>';
  var badge = kind === 'video' ? '<span class="ciTileBadge" aria-hidden="true">▶' + (durationLabel(it.duration_seconds) ? ' ' + esc(durationLabel(it.duration_seconds)) : '') + '</span>' : '';
  return '<button type="button" class="ciTile ciTile-' + kind + (url ? ' ciTileThumb' : '') + '" data-ci-open="' + esc(it.id) + '" aria-label="' + esc(label) + '">' +
    body + badge + '<span class="ciTileMeta"><b>' + esc(at) + '</b>' + (it.note ? '<span>' + esc(it.note) + '</span>' : '') + '</span></button>';
}
function uploadsHTML() {
  var mine = S.uploads.filter(function (u) { return u.cid === S.cid; });
  if (!mine.length) return '';
  var count = function (st) { return mine.filter(function (u) { return u.state === st; }).length; };
  var active = count('waiting') + count('working'), done = count('done'), failed = count('error');
  var ups = mine.filter(function (u) { return u.kind !== 'convert'; });
  var upsActive = ups.filter(function (u) { return u.state === 'waiting' || u.state === 'working'; }).length;
  var upsDone = ups.filter(function (u) { return u.state === 'done'; }).length, upsFailed = ups.filter(function (u) { return u.state === 'error'; }).length;
  var ready = mine.filter(function (u) { return u.kind === 'convert' && u.state === 'done'; }).length;
  var title = upsActive ? 'Caricamento ' + Math.min(ups.length, upsDone + upsFailed + 1) + ' di ' + ups.length + '…'
    : active ? 'Preparazione del video per la visione…'
    : failed ? (done ? done + (done === 1 ? ' caricato, ' : ' caricati, ') : '') + failed + (failed === 1 ? ' non caricato' : ' non caricati')
    : [upsDone ? (upsDone === 1 ? 'File caricato' : upsDone + ' file caricati') : '',
       ready ? (ready === 1 ? (upsDone ? 'video pronto da vedere' : 'Video pronto da vedere') : ready + ' video pronti da vedere') : ''].filter(Boolean).join(' · ');
  return '<section class="ciUploads' + (failed && !active ? ' ciUploadsError' : '') + '" aria-live="polite"><header><strong>' + esc(title) + '</strong>' +
    (active ? '' : btn('Chiudi', 'data-ci-clear-uploads')) + '</header><ul>' + mine.map(function (u) {
      var bar = u.state === 'working' && u.kind !== 'image' && /^(send|fetch|convert|save)$/.test(u.phase);
      return '<li class="ciUp ciUp-' + u.state + '" data-ci-up="' + u.id + '"><span class="ciUpName">' + esc(u.name) + '</span>' +
        (bar ? '<span class="ciUpBar" aria-hidden="true"><i style="width:' + Math.round((u.progress || 0) * 100) + '%"></i></span>' : '') +
        '<span class="ciUpState">' + esc(upState(u)) + '</span>' +
        (u.state === 'error' && (u.file || u.url || u.mp4) ? btn('Riprova', 'data-ci-retry="' + u.id + '"') : '') + '</li>';
    }).join('') + '</ul></section>';
}
function galleryHTML() {
  var who = clientLabel(), touch = coarse(), all = countsLabel(S.counts);
  var sub = !S.loaded ? (S.loading ? 'Caricamento della galleria…' : '') : all || 'Galleria vuota';
  var h = '<section class="ciGallery" aria-label="Galleria del cliente: immagini, video e file"><header class="ciHead"><div><h2>Galleria</h2><p>' +
    esc(sub) + (touch ? '' : '<span class="ciHint">' + (sub ? ' · ' : '') + 'trascina qui foto, video e file o incollali con Ctrl+V</span>') +
    '</p></div><div class="ciActions">' + btn(S.loading ? 'Aggiornamento…' : 'Aggiorna', 'data-ci-refresh' + (S.loading ? ' disabled' : '')) +
    (touch ? btn('Fotocamera', 'data-ci-camera') : '') + btn('+ Carica', 'data-ci-pick', 'ciPrimary') + '</div></header>';
  if (S.loaded && (all || S.filter)) {
    h += '<div class="ciFilters" role="group" aria-label="Mostra">' + KINDS.map(function (k) {
      var n = k[0] ? +S.counts[k[0]] || 0 : ['image', 'video', 'file'].reduce(function (a, x) { return a + (+S.counts[x] || 0); }, 0);
      return btn(esc(k[1]) + ' <small>' + n + '</small>', 'data-ci-filter="' + k[0] + '" aria-pressed="' + (S.filter === k[0]) + '"', S.filter === k[0] ? 'ciOn' : '');
    }).join('') + '</div>';
  }
  h += uploadsHTML();
  if (S.error) h += '<p class="ciError" role="alert">' + esc(S.error) + '</p>';
  if (!S.loaded) {
    if (S.loading) h += '<p class="ciStatus" role="status">Caricamento della galleria…</p>';
  } else if (!S.items.length) {
    h += S.filter
      ? '<div class="ciEmpty"><strong>Nessun elemento di questo tipo' + (who ? ' per ' + esc(who) : '') + '.</strong></div>'
      : '<div class="ciEmpty"><strong>Galleria vuota' + (who ? ' per ' + esc(who) : '') + '.</strong><p>Carica foto, video (fino a 50 MB) e documenti come PDF o referti con «+ Carica»' +
        (touch ? ', oppure usa «Fotocamera».' : ', oppure trascinali qui.') + '</p></div>';
  } else {
    groupByDay(S.items).forEach(function (g) {
      h += '<section class="ciDay"><h3>' + esc(g.label) + ' <small>' + g.items.length + '</small></h3><div class="ciGrid">' + g.items.map(tileHTML).join('') + '</div></section>';
    });
    if (S.items.length < S.total) h += '<div class="ciMore">' + btn(S.loading ? 'Caricamento…' : 'Mostra altri ' + (S.total - S.items.length), 'data-ci-more' + (S.loading ? ' disabled' : '')) + '</div>';
  }
  return h + '<div class="ciDrop" aria-hidden="true"><span>Rilascia qui per caricare</span></div></section>';
}
function render() {
  var host = S.host;
  if (!host || !host.isConnected) return;
  var active = doc.activeElement, again = active && host.contains(active) ? (active.getAttribute('data-ci-open') ? '[data-ci-open="' + active.getAttribute('data-ci-open') + '"]'
    : active.hasAttribute('data-ci-filter') ? '[data-ci-filter="' + active.getAttribute('data-ci-filter') + '"]'
    : ['data-ci-pick', 'data-ci-camera', 'data-ci-refresh', 'data-ci-more'].filter(function (a) { return active.hasAttribute(a); }).map(function (a) { return '[' + a + ']'; })[0]) : '';
  host.innerHTML = galleryHTML();
  var q = function (s) { return host.querySelector(s); };
  if (q('[data-ci-pick]')) q('[data-ci-pick]').onclick = function () { pick(false); };
  if (q('[data-ci-camera]')) q('[data-ci-camera]').onclick = function () { pick(true); };
  if (q('[data-ci-refresh]')) q('[data-ci-refresh]').onclick = function () { load(false); };
  if (q('[data-ci-more]')) q('[data-ci-more]').onclick = function () { load(true); };
  if (q('[data-ci-clear-uploads]')) q('[data-ci-clear-uploads]').onclick = clearUploads;
  Array.prototype.forEach.call(host.querySelectorAll('[data-ci-filter]'), function (b) { b.onclick = function () { setFilter(b.getAttribute('data-ci-filter')); }; });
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
function setFilter(k) {
  if (S.filter === k || !S.cid) return;
  S.filter = k; S.items = []; S.total = 0; S.loaded = false; S.loading = false; S.error = ''; S.loadSeq++;
  render();
  load(false);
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
function imageStage(v, it) {
  var full = cachedFull(it.id), src = full || thumbUrl(it);
  return (src && !v.broken ? '<img class="ciVImg' + (full ? '' : ' ciVBlur') + '" src="' + esc(src) + '" alt="' + esc('Immagine del ' + dateIt(it.created_at) + (it.note ? ': ' + it.note : '')) + '"' +
      (full ? ' title="' + (v.zoom ? 'Clic per adattare allo schermo' : 'Clic per vedere a grandezza reale') + '"' : '') + '>' : '') +
    (v.broken ? '<p class="ciVError" role="alert">Questo browser non riesce a mostrare l’immagine: scaricala con «Scarica».</p>' : '') +
    (!full && !v.error ? '<p class="ciVLoading" role="status">Caricamento dell’immagine…</p>' : '');
}
function videoTag(it, src, poster) {
  return '<video class="ciVVideo" data-ci-for="' + esc(it.id) + '" controls playsinline preload="metadata" src="' + esc(src) + '"' +
    (poster ? ' poster="' + esc(poster) + '"' : '') + '></video>';
}
function convertBox(job) {
  return '<div class="ciVConvert" role="status"><b>' + esc(job ? upState(job) : 'Avvio della preparazione per la visione…') + '</b>' +
    '<span class="ciUpBar" aria-hidden="true"><i style="width:' + Math.round(((job && job.progress) || 0) * 100) + '%"></i></span>' +
    '<small>Questo formato non si vede nel browser così com’è: Optyker ne prepara una copia da vedere, una volta sola. ' +
    'Poi il video si apre subito, anche dagli altri dispositivi; l’originale resta com’è.</small></div>';
}
// Video: copia preparata qui o salvata (MP4) se c'è; altrimenti l'originale, o la preparazione della copia per i
// formati che il browser non riproduce.
function videoStage(v, it) {
  var link = freshLink(it.id), poster = thumbUrl(it), local = S.playBlobs[it.id], job = convertFor(it.id);
  var cover = poster ? '<img class="ciVImg ciVBlur" src="' + esc(poster) + '" alt="">' : '';
  if (v.dead) return cover + '<p class="ciVError" role="alert">Questo browser non riesce a riprodurre il video: scaricalo con «Scarica».</p>';
  if (local) return videoTag(it, local, poster);
  if (link && link.play_url) return videoTag(it, link.play_url, poster);
  var active = job && (job.state === 'waiting' || job.state === 'working'), failed = job && job.state === 'error';
  if (active || (link && !failed && (v.broken || needsPlayCopy(it.file_name)))) return cover + convertBox(active ? job : null);
  if (failed) return cover + '<p class="ciVError" role="alert">' + esc(job.error) + ((job.file || job.url || job.mp4) ? ' ' + btn('Riprova', 'data-ci-convert-retry') : '') + '</p>';
  if (link) return videoTag(it, link.url, poster);
  return cover + (!v.error ? '<p class="ciVLoading" role="status">Caricamento del video…</p>' : '');
}
// Prepara la copia da vedere se il formato non si riproduce nel browser (o se l'originale non è partito).
function startConvert(it) {
  var l = it && freshLink(it.id);
  if (!l || l.play_url || S.playBlobs[it.id] || !logged()) return;
  var job = convertFor(it.id);
  if (job && job.state !== 'done') return;
  queueConvert({ cid: S.cid, itemId: it.id, name: it.file_name, url: l.url });
}
function fileStage(v, it) {
  var link = freshLink(it.id), who = clientLabel();
  if (link && isPdf(it) && !v.broken) return '<div class="ciVPdf" data-ci-for="' + esc(it.id) + '"></div>';
  return '<div class="ciVFile"><span class="ciVFileIcon" aria-hidden="true">' + esc(extLabel(it)) + '</span><b>' + esc(it.file_name) + '</b><span class="ciVFileInfo">' +
    esc([text(it.mime_type) === 'application/octet-stream' ? '' : text(it.mime_type), it.size_bytes ? sizeLabel(it.size_bytes) : ''].filter(Boolean).join(' · ')) + '</span>' +
    (link ? '<div class="ciVFileActions">' + (opensInBrowser(it) ? '<a class="ciBtn ciPrimary" data-ci-open-file href="' + esc(link.url) + '" target="_blank" rel="noopener">Apri</a>' : '') +
      '<a class="ciBtn" href="' + esc(link.download_url) + '" download="' + esc(downloadName(it, who)) + '">Scarica</a></div>' +
      (v.broken ? '<p class="ciVFileInfo" role="alert">' + esc(v.pdfError || 'Il PDF non si riesce a mostrare qui: usa «Apri» o «Scarica».') + '</p>' : '')
      : !v.error ? '<p class="ciVLoading ciVInline" role="status">Preparazione del file…</p>' : '') + '</div>';
}
/* ---------- PDF nella vista grande ---------- */
var pdfLib = null;
function loadPdfLib() {
  if (!pdfLib) {
    pdfLib = import(PDFJS_DIR + 'pdf.min.mjs').then(function (lib) {
      lib.GlobalWorkerOptions.workerSrc = PDFJS_DIR + 'pdf.worker.min.mjs';
      return lib;
    });
    pdfLib.then(null, function () { pdfLib = null; });
  }
  return pdfLib;
}
function closePdf(v) {
  var p = v && v.pdf;
  if (!p) return;
  v.pdf = null;
  p.closed = true;
  if (p.seen) p.seen.disconnect();
  if (p.resize) root.removeEventListener('resize', p.resize);
  clearTimeout(p.timer);
  p.pages.forEach(clearPdfPage);
  if (p.task) p.task.destroy().then(null, function () {});
}
function clearPdfPage(g) {
  if (g.job) { g.job.cancel(); g.job = null; }
  if (g.canvas) { g.canvas.width = 0; g.canvas.height = 0; if (g.canvas.parentNode) g.canvas.parentNode.removeChild(g.canvas); g.canvas = null; }
  g.drawn = 0;
}
// Apre il PDF nel riquadro: tutte le pagine in colonna, disegnate solo quando servono.
function openPdf(v, it, box, url) {
  var p = { id: it.id, el: box, pages: [], zoom: 0, closed: false, top: 0, left: 0 };
  v.pdf = p;
  box.innerHTML = '<div class="ciVPdfScroll" tabindex="0" role="document" aria-label="' + esc('PDF: ' + text(it.file_name)) + '"><p class="ciVLoading" role="status">Apertura del PDF…</p></div>' +
    '<div class="ciVPdfBar" hidden>' + btn('−', 'data-ci-pdf-out aria-label="Riduci"') + '<span class="ciVPdfInfo" aria-live="polite"></span>' +
    btn('+', 'data-ci-pdf-in aria-label="Ingrandisci"') + '</div>';
  var scroll = p.scroll = box.firstChild, bar = box.lastChild;
  var failed = function (e) {
    if (p.closed || S.viewer !== v) return;
    closePdf(v);
    v.broken = true;
    v.pdfError = e && e.name === 'PasswordException' ? 'Il PDF è protetto da password: usa «Apri» per inserirla.' : '';
    renderViewer();
  };
  var info = function () {
    var mid = scroll.scrollTop + scroll.clientHeight / 2, n = 1;
    p.pages.forEach(function (g, i) { if (g.el.offsetTop <= mid) n = i + 1; });
    var label = 'Pagina ' + n + ' di ' + p.pages.length + ' · ' + Math.round(PDF_ZOOMS[p.zoom] * 100) + '%', out = bar.querySelector('.ciVPdfInfo');
    if (out.textContent !== label) out.textContent = label;
    bar.querySelector('[data-ci-pdf-out]').disabled = p.zoom <= 0;
    bar.querySelector('[data-ci-pdf-in]').disabled = p.zoom >= PDF_ZOOMS.length - 1;
  };
  var layout = function () {
    var w = Math.max(200, Math.min(1000, scroll.clientWidth - 16)) * PDF_ZOOMS[p.zoom];
    p.pages.forEach(function (g) { g.el.style.width = Math.round(w) + 'px'; g.el.style.height = Math.round(w * g.ratio) + 'px'; });
  };
  var draw = function (g) {
    if (p.closed || !g.near) return;
    var w = g.el.clientWidth;
    if (!w || g.drawn === w) return;
    if (g.job) { g.job.cancel(); g.job = null; }
    g.drawn = w;
    p.doc.getPage(g.n).then(function (page) {
      if (p.closed || !g.near || g.drawn !== w) return;
      var one = page.getViewport({ scale: 1 }), ratio = one.height / one.width;
      if (Math.abs(ratio - g.ratio) > 0.001) { g.ratio = ratio; g.el.style.height = Math.round(w * ratio) + 'px'; }
      var dpr = Math.min(root.devicePixelRatio || 1, Math.sqrt(PDF_MAX_PIXELS / (w * w * ratio)));
      var view = page.getViewport({ scale: w / one.width * dpr }), cv = doc.createElement('canvas');
      cv.width = Math.max(1, Math.floor(view.width)); cv.height = Math.max(1, Math.floor(view.height));
      var job = g.job = page.render({ canvasContext: cv.getContext('2d'), viewport: view });
      return job.promise.then(function () {
        if (g.job !== job) { cv.width = 0; return; }
        g.job = null;
        var old = g.canvas;
        g.canvas = cv; g.el.appendChild(cv); g.el.setAttribute('data-ci-drawn', '1');
        if (old) { if (old.parentNode) old.parentNode.removeChild(old); old.width = 0; old.height = 0; }
      });
    }).then(null, function (e) {
      if (p.closed || (e && e.name === 'RenderingCancelledException')) return;
      if (g.n === 1 && !g.canvas) failed(e); else g.el.setAttribute('data-ci-failed', 'Pagina ' + g.n + ' non leggibile: usa «Apri».');
    });
  };
  var redraw = function () { p.pages.forEach(draw); };
  var zoomTo = function (z) {
    z = Math.max(0, Math.min(PDF_ZOOMS.length - 1, z));
    if (z === p.zoom) return;
    var y = (scroll.scrollTop + scroll.clientHeight / 2) / scroll.scrollHeight, x = (scroll.scrollLeft + scroll.clientWidth / 2) / scroll.scrollWidth;
    p.zoom = z; layout();
    scroll.scrollTop = y * scroll.scrollHeight - scroll.clientHeight / 2;
    scroll.scrollLeft = x * scroll.scrollWidth - scroll.clientWidth / 2;
    info(); redraw();
  };
  loadPdfLib().then(function (lib) {
    if (p.closed) return null;
    // isEvalSupported spento: nessun codice ricavato dal contenuto del PDF viene eseguito nella pagina.
    p.task = lib.getDocument({ url: url, isEvalSupported: false, enableXfa: false, standardFontDataUrl: PDFJS_DIR + 'standard_fonts/' });
    // Con password: si apre nel browser, che la chiede da sé.
    p.task.onPassword = function () { var e = new Error('password'); e.name = 'PasswordException'; failed(e); };
    return p.task.promise;
  }).then(function (d) {
    if (!d || p.closed) return null;
    p.doc = d;
    return d.getPage(1);
  }).then(function (first) {
    if (!first || p.closed) return;
    var one = first.getViewport({ scale: 1 });
    scroll.innerHTML = '';
    for (var n = 1; n <= p.doc.numPages; n++) {
      var el = doc.createElement('div');
      el.className = 'ciVPdfPage';
      el.setAttribute('role', 'img');
      el.setAttribute('aria-label', 'Pagina ' + n);
      scroll.appendChild(el);
      p.pages.push({ n: n, el: el, ratio: one.height / one.width, near: false, drawn: 0, canvas: null, job: null });
    }
    bar.hidden = false;
    layout(); info();
    p.seen = new IntersectionObserver(function (list) {
      list.forEach(function (x) {
        if (!scroll.isConnected) return;
        var g = p.pages.filter(function (y) { return y.el === x.target; })[0];
        if (!g) return;
        g.near = x.isIntersecting;
        if (g.near) draw(g); else clearPdfPage(g); // le pagine lontane liberano la memoria
      });
    }, { root: scroll, rootMargin: '100% 0px' });
    p.pages.forEach(function (g) { p.seen.observe(g.el); });
    scroll.addEventListener('scroll', function () { if (!scroll.isConnected) return; p.top = scroll.scrollTop; p.left = scroll.scrollLeft; info(); }, { passive: true });
    bar.querySelector('[data-ci-pdf-out]').onclick = function () { zoomTo(p.zoom - 1); };
    bar.querySelector('[data-ci-pdf-in]').onclick = function () { zoomTo(p.zoom + 1); };
    p.resize = function () { clearTimeout(p.timer); p.timer = setTimeout(function () { if (!p.closed) { layout(); info(); redraw(); } }, 150); };
    root.addEventListener('resize', p.resize);
  }).then(null, failed);
}
function viewerHTML() {
  var v = S.viewer, it = findItem(v.id), i = indexOf(v.id);
  if (!it) return '';
  var kind = it.kind || 'image', who = clientLabel(), noun = kind === 'video' ? 'Video' : kind === 'file' ? 'File' : 'Immagine';
  var meta = [i + 1 + ' di ' + S.total, it.created_by ? 'caricato da ' + it.created_by : '',
    kind !== 'file' && it.width && it.height ? it.width + '×' + it.height : '', durationLabel(it.duration_seconds),
    it.size_bytes ? sizeLabel(it.size_bytes) : ''].filter(Boolean).join(' · ');
  var full = kind === 'image' ? cachedFull(it.id) : '', link = kind === 'image' ? null : freshLink(it.id);
  var dl = full || (link && link.download_url);
  var h = '<div class="ciVTop"><div class="ciVMeta"><b>' + esc(dateIt(it.created_at) + (timeIt(it.created_at) ? ' · ' + timeIt(it.created_at) : '')) +
    (who ? ' · ' + esc(who) : '') + '</b><span>' + esc(meta) + '</span></div><div class="ciVActions">' +
    (link && isPdf(it) && !v.broken ? '<a class="ciBtn" data-ci-open-file href="' + esc(link.url) + '" target="_blank" rel="noopener">Apri a parte</a>' : '') +
    (dl ? '<a class="ciBtn" data-ci-download href="' + esc(dl) + '" download="' + esc(downloadName(it, who)) + '">Scarica</a>'
      : btn('Scarica', 'data-ci-download disabled')) +
    btn('Elimina', 'data-ci-delete' + (v.busy ? ' disabled' : ''), 'ciDanger') +
    btn('✕', 'data-ci-close aria-label="Chiudi: ' + noun.toLowerCase() + '"', 'ciClose') + '</div></div>';
  h += '<div class="ciVStage ciVStage-' + kind + (v.zoom ? ' ciZoom' : '') + '">' +
    btn('‹', 'data-ci-prev aria-label="Precedente"' + (i <= 0 ? ' disabled' : ''), 'ciVNav ciVPrev') +
    (kind === 'video' ? videoStage(v, it) : kind === 'file' ? fileStage(v, it) : imageStage(v, it)) +
    (v.error ? '<p class="ciVError" role="alert">' + esc(v.error) + ' ' + btn('Riprova', 'data-ci-reload') + '</p>' : '') +
    btn('›', 'data-ci-next aria-label="Successivo"' + (i < 0 || (i >= S.items.length - 1 && S.items.length >= S.total) ? ' disabled' : ''), 'ciVNav ciVNext') + '</div>';
  h += '<div class="ciVBottom">' + (v.editing
    ? '<label class="ciVNoteEdit"><span>Nota</span><input type="text" maxlength="300" data-ci-note-input value="' + esc(it.note || '') +
      '" placeholder="Es. topografia OD, video lampada a fessura, referto oculista…"></label>' + btn('Salva', 'data-ci-note-save' + (v.busy ? ' disabled' : ''), 'ciPrimary') + btn('Annulla', 'data-ci-note-cancel')
    : '<p class="ciVNote' + (it.note ? '' : ' ciVNoNote') + '">' + esc(it.note || 'Nessuna nota') + '</p>' + btn(it.note ? 'Modifica nota' : 'Scrivi una nota', 'data-ci-note')) +
    (v.message ? '<p class="ciVError" role="alert">' + esc(v.message) + '</p>' : '') + '</div>';
  return h;
}
var KEEP_FOCUS = ['data-ci-close', 'data-ci-next', 'data-ci-prev', 'data-ci-delete', 'data-ci-note', 'data-ci-note-input', 'data-ci-download', 'data-ci-open-file', 'data-ci-reload'];
function renderViewer(focusSel) {
  var v = S.viewer;
  if (!v) return;
  if (!findItem(v.id)) { closeViewer(); return; }
  // Il fuoco resta sul pulsante che lo aveva (o su Chiudi) quando la vista si ridisegna, per esempio all'arrivo
  // dell'immagine intera o dell'indirizzo del video.
  var a = doc.activeElement, had = !!(a && v.el.contains(a));
  var keep = !focusSel && had ? KEEP_FOCUS.filter(function (k) { return a.hasAttribute(k); }).map(function (k) { return '[' + k + ']'; })[0] || '' : '';
  // Il video in riproduzione resta lo stesso elemento (non riparte) mentre si scrive la nota.
  var playing = v.el.querySelector('.ciVVideo');
  v.el.innerHTML = viewerHTML();
  var q = function (s) { return v.el.querySelector(s); };
  var fresh = q('.ciVVideo');
  if (playing && fresh && playing.getAttribute('data-ci-for') === fresh.getAttribute('data-ci-for') && playing.getAttribute('src') === fresh.getAttribute('src')) {
    fresh.parentNode.replaceChild(playing, fresh);
    fresh = null;
  }
  // Anche il PDF aperto resta lo stesso, alla stessa pagina e con lo stesso zoom.
  var box = q('.ciVPdf'), pdf = v.pdf, top = pdf ? pdf.top : 0, left = pdf ? pdf.left : 0;
  if (pdf && box && pdf.id === box.getAttribute('data-ci-for')) {
    box.parentNode.replaceChild(pdf.el, box);
    pdf.scroll.scrollTop = top; pdf.scroll.scrollLeft = left;
  } else {
    closePdf(v);
    if (box) openPdf(v, findItem(v.id), box, freshLink(v.id).url);
  }
  if (q('[data-ci-close]')) q('[data-ci-close]').onclick = function () { closeViewer(); };
  if (q('[data-ci-prev]')) q('[data-ci-prev]').onclick = function () { step(-1); };
  if (q('[data-ci-next]')) q('[data-ci-next]').onclick = function () { step(1); };
  if (q('[data-ci-delete]')) q('[data-ci-delete]').onclick = removeCurrent;
  if (q('[data-ci-reload]')) q('[data-ci-reload]').onclick = function () { v.error = ''; delete S.links[v.id]; renderViewer(); showFull(); };
  if (q('[data-ci-convert-retry]')) q('[data-ci-convert-retry]').onclick = function () { var j = convertFor(v.id); if (j) retry(j.id); renderViewer('[data-ci-close]'); };
  var video = fresh;
  if (video) {
    var vid = v.id, src = video.getAttribute('src') || '', lk = S.links[vid];
    var copy = src === S.playBlobs[vid] || !!(lk && lk.play_url && src === lk.play_url);
    // Il formato non si riproduce qui: copia da vedere; se nemmeno la copia parte, resta «Scarica».
    var unplayable = function () {
      if (S.viewer !== v || v.id !== vid || !video.isConnected) return;
      if (copy) { v.dead = true; renderViewer(); return; }
      v.broken = true; startConvert(findItem(vid)); renderViewer();
    };
    video.addEventListener('error', function () {
      if (S.viewer !== v || v.id !== vid || !video.isConnected) return;
      var l = S.links[vid];
      // Indirizzo scaduto (pagina aperta a lungo): uno nuovo, una volta sola.
      if (!copy && l && !l.retried) {
        delete S.links[vid];
        mediaLink(findItem(vid)).then(function (n) { n.retried = true; renderViewer(); }, unplayable);
        return;
      }
      unplayable();
    });
    // Letto ma senza immagini (es. HEVC su un PC che non lo decodifica): serve la copia da vedere.
    video.addEventListener('loadedmetadata', function () { if (!video.videoWidth && !video.videoHeight) unplayable(); });
  }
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
      if (!t || !c || v.zoom || (v.pdf && v.pdf.zoom) || (e.target && e.target.tagName === 'VIDEO')) return;
      var dx = c.clientX - t.x, dy = c.clientY - t.y;
      if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) step(dx < 0 ? 1 : -1);
    }, { passive: true });
  }
  var f = (focusSel || keep) ? q(focusSel || keep) : null;
  if (f && f.disabled) f = null;
  if (!f && had && !v.el.contains(doc.activeElement)) f = q('[data-ci-close]');
  if (f) { f.focus(); if (focusSel && f.select) f.select(); }
}
function showFull() {
  var v = S.viewer, it = v && findItem(v.id);
  if (!it) return;
  if ((it.kind || 'image') !== 'image') {
    if (freshLink(it.id)) { if (it.kind === 'video' && needsPlayCopy(it.file_name)) { startConvert(it); renderViewer(); } return; }
    mediaLink(it).then(function () {
      if (!S.viewer || S.viewer.id !== it.id) return;
      S.viewer.error = '';
      if (it.kind === 'video' && needsPlayCopy(it.file_name)) startConvert(it);
      renderViewer(S.viewer.el.contains(doc.activeElement) ? '' : '[data-ci-close]');
    }, function (e) {
      if (!S.viewer || S.viewer.id !== it.id) return;
      S.viewer.error = text(e && e.message) || 'File non raggiungibile.';
      renderViewer();
    });
    return;
  }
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
  if (next && (next.kind || 'image') === 'image' && !cachedFull(next.id)) fullImage(next).then(null, function () {});
}
function openViewer(id) {
  if (!findItem(id) || stale()) return;
  if (!S.viewer) {
    var el = doc.createElement('div');
    el.className = 'ciViewer';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-label', 'Galleria del cliente');
    doc.body.appendChild(el);
    S.viewer = { el: el, back: doc.activeElement, overflow: doc.documentElement.style.overflow };
    doc.documentElement.style.overflow = 'hidden';
    doc.addEventListener('keydown', onViewerKey, true);
  }
  var v = S.viewer;
  v.id = id; v.editing = false; v.zoom = false; v.error = ''; v.message = ''; v.busy = false; v.broken = false; v.dead = false;
  renderViewer('[data-ci-close]');
  showFull();
}
function closeViewer() {
  var v = S.viewer;
  if (!v) return;
  S.viewer = null;
  closePdf(v);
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
  v.id = S.items[i].id; v.editing = false; v.zoom = false; v.error = ''; v.message = ''; v.broken = false; v.dead = false;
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
    var list = Array.prototype.filter.call(v.el.querySelectorAll('button:not([disabled]),a[href],input,[tabindex="0"]'), function (n) { return n.offsetParent !== null; });
    if (!list.length) return;
    var first = list[0], last = list[list.length - 1];
    if (!v.el.contains(doc.activeElement)) { e.preventDefault(); first.focus(); }
    else if (e.shiftKey && doc.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && doc.activeElement === last) { e.preventDefault(); first.focus(); }
    return;
  }
  if (v.editing || /^(input|textarea|video|audio)$/i.test((e.target && e.target.tagName) || '')) return;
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
  var who = clientLabel(), cid = S.cid, id = it.id, kind = it.kind || 'image';
  var what = kind === 'video' ? 'il video' : kind === 'file' ? 'il file «' + text(it.file_name) + '»' : 'l’immagine';
  if (!root.confirm('Eliminare ' + what + ' del ' + dateIt(it.created_at) + (timeIt(it.created_at) ? ' delle ' + timeIt(it.created_at) : '') +
    (who ? ' di ' + who : '') + '?\n\nSparisce dalla galleria del cliente; ne resta una copia di recupero nell’archivio.')) return;
  v.busy = true; v.message = ''; renderViewer();
  rpc('remove', { client_id: cid, id: id, confirm: true }, 30000).then(function () {
    if (cid !== S.cid) return;
    var i = indexOf(id);
    if (i >= 0) {
      S.items.splice(i, 1);
      S.total = Math.max(0, S.total - 1);
      S.counts[kind] = Math.max(0, (+S.counts[kind] || 0) - 1);
    }
    delete S.links[id];
    if (S.thumbs[id]) { URL.revokeObjectURL(S.thumbs[id]); delete S.thumbs[id]; }
    for (var k = 0; k < S.full.length; k++) if (S.full[k].id === id) { URL.revokeObjectURL(S.full.splice(k, 1)[0].url); break; }
    if (S.viewer && S.viewer.id === id) {
      var next = S.items[Math.min(Math.max(i, 0), S.items.length - 1)];
      if (next) { S.viewer.busy = false; S.viewer.id = next.id; S.viewer.zoom = false; S.viewer.broken = false; S.viewer.dead = false; renderViewer('[data-ci-close]'); showFull(); }
      else closeViewer();
    }
    render();
  }, function (e) {
    if (!S.viewer || S.viewer.id !== id) return;
    S.viewer.busy = false; S.viewer.message = 'Non eliminato: ' + text(e && e.message);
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
  G + '.ciFilters{display:flex;gap:6px;flex-wrap:wrap;margin:0 0 14px}',
  G + '.ciFilters .ciBtn{min-height:36px;padding:6px 12px;border-radius:999px}',
  G + '.ciFilters .ciBtn small{display:inline-flex;align-items:center;justify-content:center;min-width:20px;height:20px;padding:0 6px;border-radius:999px;background:#f2f2f5;color:#71717c;font-size:11px}',
  G + '.ciFilters .ciBtn.ciOn{background:#aa1730;color:#fff;border-color:#aa1730}',
  G + '.ciFilters .ciBtn.ciOn small{background:#ffffff2e;color:#fff}',
  G + '.ciTile-file{background:#faf7f8;cursor:pointer}',
  G + '.ciTile-video:not(.ciTileThumb){background:#2a2128}',
  G + '.ciTileIcon{position:absolute;left:50%;top:38%;transform:translate(-50%,-50%);display:flex;align-items:center;justify-content:center;min-width:62px;height:62px;padding:0 10px;border-radius:14px;background:#aa1730;color:#fff;font-size:15px;font-weight:900;letter-spacing:.04em}',
  G + '.ciTileVideoIcon{border-radius:50%;width:62px;background:rgba(255,255,255,.16);font-size:24px}',
  G + '.ciTileName{position:absolute;left:8px;right:8px;top:66%;transform:translateY(-50%);font-size:11px;font-weight:700;line-height:1.3;color:#3f3f46;text-align:center;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow-wrap:anywhere}',
  G + '.ciTile-video .ciTileName{color:#f1ecef}',
  G + '.ciTileBadge{position:absolute;right:7px;top:7px;padding:3px 7px;border-radius:7px;background:rgba(20,12,18,.72);color:#fff;font-size:11px;font-weight:800;line-height:1.2}',
  G + '.ciTile-file .ciTileMeta{background:none;color:#71717c;padding-top:0}',
  G + '.ciUpBar{flex:0 0 90px;height:6px;border-radius:999px;background:#f0e3e7;overflow:hidden}',
  G + '.ciUpBar i{display:block;height:100%;width:0;background:#aa1730;transition:width .2s ease}',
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
  '.ciVVideo{max-width:100%;max-height:100%;min-width:min(640px,100%);border-radius:6px;background:#000}',
  '.ciVFile{display:flex;flex-direction:column;align-items:center;gap:10px;max-width:min(520px,100%);padding:28px 24px;border-radius:18px;background:rgba(255,255,255,.06);text-align:center}',
  '.ciVFileIcon{display:flex;align-items:center;justify-content:center;min-width:92px;height:92px;padding:0 14px;border-radius:20px;background:#aa1730;color:#fff;font-size:22px;font-weight:900;letter-spacing:.04em}',
  '.ciVFile b{font-size:16px;overflow-wrap:anywhere}',
  '.ciVFile .ciVFileInfo{font-size:12px;color:rgba(255,255,255,.7)}',
  '.ciVPdf{position:relative;width:100%;height:100%;min-height:0;display:flex;flex-direction:column}',
  '.ciVPdfScroll{position:relative;flex:1 1 auto;min-height:0;overflow:auto;-webkit-overflow-scrolling:touch;border-radius:6px;background:#2a252a;padding:8px;outline-offset:-3px}',
  '.ciVPdfPage{position:relative;margin:0 auto 10px;background:#fff;overflow:hidden}',
  '.ciVPdfPage canvas{position:absolute;inset:0;width:100%;height:100%;display:block}',
  '.ciVPdfPage[data-ci-failed]::after{content:attr(data-ci-failed);position:absolute;left:0;right:0;top:40%;text-align:center;color:#9b142c;font-size:14px}',
  '.ciVPdfBar{flex:0 0 auto;display:flex;align-items:center;justify-content:center;gap:10px;padding-top:8px;font-size:13px}',
  '.ciVPdfBar[hidden]{display:none}',
  '.ciVPdfBar .ciBtn{min-width:44px;font-size:18px;line-height:1}',
  '.ciVPdfInfo{min-width:150px;text-align:center}',
  '.ciVFileActions{display:flex;gap:8px;margin-top:6px;flex-wrap:wrap;justify-content:center}',
  '.ciViewer .ciVLoading.ciVInline{position:static;transform:none}',
  '.ciVConvert{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);display:flex;flex-direction:column;align-items:center;gap:10px;width:min(460px,86%);padding:22px 24px;border-radius:16px;background:rgba(20,12,18,.86);text-align:center}',
  '.ciVConvert b{font-size:15px;line-height:1.4}',
  '.ciVConvert small{font-size:12px;line-height:1.55;color:rgba(255,255,255,.72)}',
  '.ciVConvert .ciUpBar{display:block;width:100%;height:6px;border-radius:999px;background:rgba(255,255,255,.18);overflow:hidden}',
  '.ciVConvert .ciUpBar i{display:block;height:100%;width:0;background:#e0485f;transition:width .2s ease}',
  '.ciVStage .ciVError .ciBtn{margin-left:8px}',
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
    e.returnValue = 'Caricamento in corso nella galleria.';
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
