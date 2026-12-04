/* OPTYKER_EYEWEAR_REPAIR_20261203
   Scheda «Riparazione occhiale»: lavori scritti a mano, ognuno con il suo prezzo (anche 0).
   Al salvataggio (API optyker_eyewear_repair_api) nascono insieme la scheda del cliente con riferimento
   RIP-n/aa, la busta in Laboratorio e la voce nel carrello del cliente con il totale.
   Si apre da Clienti › Schede cliente › Occhiali («+ Nuova riparazione») e dal modulo Occhiali (pulsante
   «Riparazione»); «Modifica» e «Stampa» del raccoglitore aprono e stampano la riparazione. */
(function () {
'use strict';
if (window.OPTYKER_REPAIR) return;
var VERSION = '20261203-repair1';
var SUGGEST = ['Saldatura', 'Saldatura ponte', 'Sostituzione viti', 'Sostituzione naselli', 'Terminali aste',
  'Sostituzione cerniera', 'Sostituzione asta', 'Regolazione e allineamento', 'Pulizia a ultrasuoni',
  'Montaggio lenti del cliente', 'Sostituzione filo nylon', 'Foratura / fresatura'];
var QUICK = ['Saldatura', 'Sostituzione viti', 'Sostituzione naselli', 'Terminali aste', 'Sostituzione cerniera', 'Regolazione e allineamento'];
var S = { overlay: null, cid: '', row: null, state: null, busy: false, loading: false, dirty: false };

function E(id) { return document.getElementById(id); }
function text(v) { return String(v == null ? '' : v).trim(); }
function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
function euro(n) {
  var v = Math.round(Number(n || 0) * 100) / 100, neg = v < 0, p = Math.abs(v).toFixed(2).split('.');
  p[0] = p[0].replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return (neg ? '-' : '') + p[0] + ',' + p[1] + ' €';
}
// Prezzo scritto dall'operatore: '' = non scritto, null = non valido, altrimenti il numero (anche 0).
function parsePrice(raw) {
  var s = String(raw == null ? '' : raw).replace(/[\s €]/g, '');
  if (!s) return '';
  if (s.indexOf(',') >= 0) s = s.replace(/\./g, '').replace(',', '.');
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(s)) return null;
  var n = Math.round(Number(s) * 100) / 100;
  return n > 100000 ? null : n;
}
function priceInput(n) { return n == null || n === '' ? '' : Number(n).toFixed(2).replace('.', ','); }
function dateIt(v) { try { return v ? new Date(v).toLocaleDateString('it-IT') : ''; } catch (e) { return ''; } }
function isRepair(row) { return text(row && (row.sheet_type || (row.data && row.data.sheetType))) === 'eyewear_repair'; }
function cloud() { return window.OPTYKER_CLOUD || {}; }
function clientOf(id) { var a = cloud().clients || []; for (var i = 0; i < a.length; i++) if (String(a[i].id) === String(id)) return a[i]; return null; }
function clientName(id) { var c = clientOf(id); return c ? (text(c.surname) + ' ' + text(c.name)).trim() || 'Cliente' : 'Cliente'; }
function rowsOf(cid) { var c = cloud(); return c.sheets && Array.isArray(c.sheets[cid]) ? c.sheets[cid] : []; }
function rowById(cid, id) { var a = rowsOf(cid); for (var i = 0; i < a.length; i++) if (String(a[i] && a[i].id) === String(id)) return a[i]; return null; }
function cacheRow(row) {
  var c = cloud(), cid = String(row && row.client_id || '');
  if (!cid || !c.sheets) return;
  var a = Array.isArray(c.sheets[cid]) ? c.sheets[cid].slice() : [], at = -1;
  for (var i = 0; i < a.length; i++) if (String(a[i] && a[i].id) === String(row.id)) at = i;
  if (at >= 0) a[at] = Object.assign({}, a[at], row); else a.unshift(row);
  c.sheets[cid] = a;
}

function rpc(action, payload) {
  var c = cloud();
  if (!window.optykerAuthenticated || !c.root || !c.key || !c.username) return Promise.reject(new Error('Sessione operatore non disponibile: accedi di nuovo.'));
  var ctl = typeof AbortController === 'function' ? new AbortController() : null, timer = setTimeout(function () { if (ctl) ctl.abort(); }, 20000);
  return fetch(c.root + '/rest/v1/rpc/optyker_eyewear_repair_api', {
    method: 'POST', cache: 'no-store', signal: ctl ? ctl.signal : undefined,
    headers: { 'Content-Type': 'application/json', apikey: c.key, Authorization: 'Bearer ' + c.key },
    body: JSON.stringify({ p_username: String(c.username || ''), p_password: String(c.password || ''), p_action: action, p_payload: payload || {} })
  }).then(function (r) {
    return r.json().catch(function () { return null; }).then(function (x) {
      if (!r.ok || !x || x.ok !== true) { var e = new Error(x && x.error || ('Server ' + r.status)); e.state = x && x.state; throw e; }
      return x;
    });
  }).catch(function (e) {
    if (e && e.name === 'AbortError') throw new Error('Il server non ha risposto. Controlla la riparazione nel raccoglitore prima di riprovare.');
    throw e;
  }).finally(function () { clearTimeout(timer); });
}

/* ---------- Contenuti per stampa, raccoglitore e Laboratorio ---------- */
function lines(d) { return Array.isArray(d && d.lavori) ? d.lavori : []; }
function totalOf(d) { var t = d && d.pricing && d.pricing.total; return t == null ? lines(d).reduce(function (s, l) { return s + Number(l.price || 0); }, 0) : Number(t); }
function repairBody(row, opts) {
  var d = row && row.data || {}, f = d.frame || {}, total = totalOf(d), h = '', heading = !(opts && opts.heading === false);
  var dl = function (pairs) {
    var x = pairs.filter(function (p) { return text(p[1]); });
    return x.length ? '<dl>' + x.map(function (p) { return '<div><dt>' + esc(p[0]) + '</dt><dd>' + esc(p[1]) + '</dd></div>'; }).join('') + '</dl>' : '';
  };
  h += (heading ? '<h3>Riparazione occhiale</h3>' : '') + dl([['Riferimento', row && row.reference_code], ['Data', dateIt(row && row.created_at)], ['Operatore', row && row.operator]]);
  var occ = dl([['Marca', f.brand], ['Modello', f.model], ['Colore', f.color], ['Difetto / richiesta', f.description]]);
  if (occ) h += '<h3>Occhiale del cliente</h3>' + occ;
  h += '<h3>Lavori</h3><table class="otkTable ripPrintTable"><thead><tr><th>Lavoro</th><th>Prezzo</th></tr></thead><tbody>' +
    lines(d).map(function (l) { return '<tr><td>' + esc(l.description) + '</td><td>' + esc(euro(l.price)) + '</td></tr>'; }).join('') +
    '</tbody><tfoot><tr><th>Totale</th><th>' + esc(euro(total)) + '</th></tr></tfoot></table>';
  if (Math.round(total * 100) === 0) h += '<p class="otkText">Riparazione senza costi per il cliente.</p>';
  if (text(d.notes)) h += '<h3>Note</h3><p class="ripPrintNotes">' + esc(d.notes) + '</p>';
  return h;
}
function labLines(order) {
  var p = order && order.payload || {}, d = p.snapshot || {}, f = d.frame || {}, a = [];
  var occ = [f.brand, f.model, f.color].map(text).filter(Boolean).join(' · ');
  if (occ) a.push('Occhiale · ' + occ);
  if (text(f.description)) a.push('Difetto · ' + text(f.description));
  lines(d).forEach(function (l) { a.push('Lavoro · ' + text(l.description) + ' · ' + euro(l.price)); });
  if (lines(d).length) a.push('Totale · ' + euro(totalOf(d)));
  if (text(d.notes)) a.push('Note · ' + text(d.notes));
  if (!a.length && p.summary_text) a.push(String(p.summary_text));
  return a;
}
function printRow(row) {
  if (!row) return;
  var tools = window.OPTYKER_CLIENT_TOOLS, meta = '<span><b>Cliente:</b> ' + esc(clientName(row.client_id)) + '</span><span><b>Data:</b> ' + esc(dateIt(row.created_at) || '—') + '</span><span><b>' + esc(row.reference_code || '') + '</b></span>';
  if (tools && typeof tools.printDocument === 'function') { tools.printDocument('Riparazione occhiale', meta, repairBody(row, { heading: false })); return; }
  var w = window.open('', '_blank', 'width=820,height=900');
  if (!w) { alert('Il browser ha bloccato la finestra di stampa.'); return; }
  w.document.write('<!doctype html><html><head><meta charset="utf-8"><title>Riparazione occhiale ' + esc(row.reference_code || '') + '</title><style>body{font-family:Segoe UI,Arial,sans-serif;color:#172b4d;padding:28px}h3{font-size:13px;text-transform:uppercase;margin:16px 0 6px}dl{margin:0}dl>div{display:flex;gap:14px;border-bottom:1px solid #dde3e8;padding:5px 0;font-size:13px}dt{min-width:170px;font-weight:800}dd{margin:0}table{width:100%;border-collapse:collapse;font-size:13px}th,td{border:1px solid #9aa6b2;padding:6px 8px;text-align:left}td:last-child,th:last-child{text-align:right;width:120px}</style></head><body><h2>Ottica Visual Care · Riparazione occhiale</h2><p>' + meta + '</p>' + repairBody(row, { heading: false }) + '<script>window.onload=function(){window.print()}<\/script></body></html>');
  w.document.close();
}

/* ---------- Finestra della riparazione ---------- */
function injectStyle() {
  if (E('optykerRepairCss')) return;
  var st = document.createElement('style');
  st.id = 'optykerRepairCss';
  st.textContent =
    '.ripOverlay{position:fixed;inset:0;z-index:40000;display:flex;align-items:center;justify-content:center;padding:18px;background:rgba(24,20,28,.52)}' +
    '.ripDialog{width:min(860px,100%);max-height:calc(100vh - 36px);display:flex;flex-direction:column;background:#fff;border-radius:18px;box-shadow:0 30px 80px rgba(20,10,20,.32);font-family:inherit;color:#2a2a33;overflow:hidden}' +
    '.ripHead{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;padding:18px 22px 14px;border-bottom:1px solid #ececf0}' +
    '.ripEyebrow{display:block;font-size:10px;font-weight:800;letter-spacing:.14em;text-transform:uppercase;color:#aa1730}' +
    '.ripHead h2{margin:4px 0 3px;font-size:22px;font-weight:900;color:#1f1f27}' +
    '.ripSub{margin:0;font-size:13px;color:#5b5b66}.ripRef{display:inline-block;margin-right:8px;padding:3px 9px;border-radius:999px;background:#f6e7ea;color:#8d1428;font-weight:900;font-size:12px}' +
    '.ripRef.ripRefNew{background:#f1f1f4;color:#5b5b66}' +
    '.ripClose{flex:0 0 auto;width:40px;height:40px;border:1px solid #dddde2;border-radius:10px;background:#fff;font-size:22px;line-height:1;cursor:pointer;color:#41414a}' +
    '.ripBody{padding:16px 22px;overflow:auto}' +
    '.ripLock{margin:0 0 12px;padding:10px 12px;border-radius:10px;background:#fff5e6;border:1px solid #f1d29a;color:#7a4b00;font-size:13px;font-weight:700}' +
    '.ripSection{margin:0 0 16px}.ripSection h3{margin:0 0 8px;font-size:12px;font-weight:900;letter-spacing:.08em;text-transform:uppercase;color:#6b6b76}' +
    '.ripSectionHead{display:flex;align-items:baseline;justify-content:space-between;gap:10px;flex-wrap:wrap}.ripSectionHead small{font-size:12px;color:#6b6b76}' +
    '.ripGrid3{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}' +
    '.ripDialog label{display:block;font-size:12px;font-weight:800;color:#41414a}' +
    '.ripDialog input,.ripDialog textarea{box-sizing:border-box;width:100%;margin-top:5px;min-height:40px;border:1px solid #d6d6de;border-radius:10px;padding:8px 11px;font:inherit;font-size:14px;color:#1f1f27;background:#fff}' +
    '.ripDialog textarea{min-height:58px;resize:vertical}.ripWide{margin-top:10px}' +
    '.ripDialog input:focus,.ripDialog textarea:focus{outline:3px solid #f0c3cb;border-color:#aa1730}' +
    '.ripDialog input:disabled,.ripDialog textarea:disabled{background:#f6f6f8!important;color:#4a4a55;opacity:1}.ripDialog [hidden]{display:none!important}' +
    '.ripQuick{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 10px}.ripQuick button{min-height:32px;border:1px dashed #c9c9d2;border-radius:999px;background:#fafafc;padding:4px 11px;font:inherit;font-size:12px;font-weight:700;color:#41414a;cursor:pointer}' +
    '.ripQuick button:hover{border-color:#aa1730;color:#aa1730;background:#fff7f8}' +
    '.ripLines{display:grid;gap:8px}.ripLine{display:grid;grid-template-columns:26px minmax(0,1fr) 150px 40px;gap:8px;align-items:center}' +
    '.ripLineNo{font-size:12px;font-weight:900;color:#8d8d98;text-align:center}.ripLine input{margin-top:0}' +
    '.ripPrice{display:flex;align-items:center;gap:6px}.ripPrice span{font-weight:900;color:#5b5b66}.ripPrice input{text-align:right;font-variant-numeric:tabular-nums}' +
    '.ripLine.ripBad input{border-color:#c0392b;background:#fff6f5}' +
    '.ripRemove{width:40px;height:40px;border:1px solid #dddde2;border-radius:10px;background:#fff;color:#8d1428;font-size:18px;cursor:pointer}' +
    '.ripAdd{margin-top:10px;min-height:40px;border:1px solid #aa1730;border-radius:10px;background:#fff;color:#aa1730;padding:0 14px;font:inherit;font-size:13px;font-weight:800;cursor:pointer}' +
    '.ripCheck{display:flex!important;align-items:center;gap:9px;margin-top:12px;font-weight:700!important}.ripCheck input{width:20px;height:20px;min-height:0;margin:0}' +
    '.ripFoot{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:10px 16px;align-items:center;padding:14px 22px 16px;border-top:1px solid #ececf0;background:#fbfbfc}' +
    '.ripTotal span{display:block;font-size:11px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:#6b6b76}.ripTotal b{display:block;font-size:26px;font-weight:900;color:#1f1f27;font-variant-numeric:tabular-nums}' +
    '.ripTotal small{display:block;margin-top:3px;font-size:12px;font-weight:700;color:#1d7a46}' +
    '.ripActions{display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end}.ripActions button{min-height:44px;border:1px solid #dddde2;border-radius:11px;background:#fff;padding:0 15px;font:inherit;font-size:13px;font-weight:800;color:#41414a;cursor:pointer}' +
    '.ripActions button.ripPrimary{background:#aa1730;border-color:#aa1730;color:#fff}.ripActions button:disabled{opacity:.55;cursor:wait}' +
    '.ripStatus{grid-column:1/-1;min-height:18px;font-size:13px;font-weight:700;color:#1d7a46}.ripStatus.ripBadText{color:#b02a2a}' +
    '#eyModeRepair{grid-column:1/-1}' +
    '@media(max-width:700px){.ripGrid3{grid-template-columns:1fr}.ripLine{grid-template-columns:22px minmax(0,1fr) 40px}.ripPrice{grid-column:2/3}.ripFoot{grid-template-columns:1fr}.ripActions{justify-content:stretch}.ripActions button{flex:1}}';
  document.head.appendChild(st);
}

function lineHtml(i, l) {
  return '<div class="ripLine" data-rip-line><span class="ripLineNo">' + (i + 1) + '</span>' +
    '<input class="ripDesc" list="ripSuggest" maxlength="160" placeholder="Cosa va fatto" aria-label="Lavoro ' + (i + 1) + '" value="' + esc(l.description || '') + '">' +
    '<div class="ripPrice"><span aria-hidden="true">€</span><input class="ripAmount" inputmode="decimal" autocomplete="off" placeholder="0,00" aria-label="Prezzo lavoro ' + (i + 1) + '" value="' + esc(l.price == null ? '' : priceInput(l.price)) + '"></div>' +
    '<button type="button" class="ripRemove" data-rip-remove aria-label="Togli il lavoro ' + (i + 1) + '" title="Togli il lavoro">×</button></div>';
}
function readLines() {
  var box = S.overlay && S.overlay.querySelector('#ripLines');
  if (!box) return [];
  return Array.prototype.map.call(box.querySelectorAll('[data-rip-line]'), function (row) {
    return { el: row, description: row.querySelector('.ripDesc').value, raw: row.querySelector('.ripAmount').value };
  });
}
function renumber() {
  readLines().forEach(function (l, i) {
    l.el.querySelector('.ripLineNo').textContent = String(i + 1);
    l.el.querySelector('.ripDesc').setAttribute('aria-label', 'Lavoro ' + (i + 1));
    l.el.querySelector('.ripAmount').setAttribute('aria-label', 'Prezzo lavoro ' + (i + 1));
    l.el.querySelector('[data-rip-remove]').setAttribute('aria-label', 'Togli il lavoro ' + (i + 1));
  });
}
function addLine(desc, focusPrice) {
  var box = S.overlay && S.overlay.querySelector('#ripLines');
  if (!box || locked()) return;
  var rows = readLines(), empty = rows.filter(function (l) { return !text(l.description) && !text(l.raw); })[0];
  var row = empty ? empty.el : null;
  if (!row) {
    box.insertAdjacentHTML('beforeend', lineHtml(rows.length, {}));
    row = box.lastElementChild;
  }
  if (desc) row.querySelector('.ripDesc').value = desc;
  renumber(); recalc(); S.dirty = true;
  (focusPrice ? row.querySelector('.ripAmount') : row.querySelector('.ripDesc')).focus();
}
function recalc() {
  if (!S.overlay) return;
  var total = 0, missing = 0, bad = 0, used = 0;
  readLines().forEach(function (l) {
    var p = parsePrice(l.raw), has = text(l.description) || text(l.raw);
    l.el.classList.toggle('ripBad', !!has && p === null);
    if (!has) return;
    used++;
    if (p === '') missing++; else if (p === null) bad++; else total += p;
  });
  total = Math.round(total * 100) / 100;
  S.overlay.querySelector('#ripTotal').textContent = euro(total);
  var hint = S.overlay.querySelector('#ripTotalHint');
  hint.textContent = used && !missing && !bad && Math.round(total * 100) === 0
    ? 'A costo zero: in cassa farai solo la consegna, senza scontrino.'
    : (missing ? 'Scrivi il prezzo di ogni lavoro (anche 0).' : '');
  hint.style.color = missing ? '#7a4b00' : '';
}
function locked() { return !!(S.row && S.state && S.state.editable === false); }
function setStatus(msg, bad) {
  var el = S.overlay && S.overlay.querySelector('#ripStatus');
  if (!el) return;
  el.textContent = msg || '';
  el.classList.toggle('ripBadText', !!bad);
}
function paint() {
  var o = S.overlay; if (!o) return;
  var saved = !!(S.row && S.row.id), lock = locked(), ref = o.querySelector('.ripRef');
  ref.textContent = saved ? (S.row.reference_code || 'Riparazione') : 'RIP-… al salvataggio';
  ref.classList.toggle('ripRefNew', !saved);
  var lockBox = o.querySelector('#ripLock');
  lockBox.hidden = !lock;
  lockBox.textContent = lock ? (S.state.reason || 'Riparazione non modificabile.') + ' Puoi stamparla.' : '';
  o.querySelectorAll('.ripBody input,.ripBody textarea,.ripBody [data-rip-remove],.ripQuick button,.ripAdd').forEach(function (el) {
    el.disabled = lock || S.busy || S.loading;
  });
  o.querySelectorAll('.ripQuick,.ripAdd,.ripBody [data-rip-remove]').forEach(function (el) { el.hidden = lock; });
  o.querySelector('#ripReadyBox').hidden = saved;
  var save = o.querySelector('[data-rip="save"]');
  save.hidden = lock;
  save.disabled = S.busy || S.loading;
  save.textContent = S.busy ? 'Salvataggio…' : (saved ? 'Salva modifiche' : 'Salva riparazione');
  o.querySelector('[data-rip="print"]').hidden = !saved;
  o.querySelector('[data-rip="cash"]').hidden = !(saved && S.state && S.state.in_cart && typeof window.openOptykerCash === 'function');
  o.querySelector('[data-rip="close"]').textContent = saved && !S.dirty ? 'Chiudi' : 'Annulla';
}
function fill(row) {
  var o = S.overlay, d = row && row.data || {}, f = d.frame || {};
  o.querySelector('#ripBrand').value = f.brand || '';
  o.querySelector('#ripModel').value = f.model || '';
  o.querySelector('#ripColor').value = f.color || '';
  o.querySelector('#ripProblem').value = f.description || '';
  o.querySelector('#ripNotes').value = d.notes || '';
  var ls = lines(d);
  o.querySelector('#ripLines').innerHTML = (ls.length ? ls : [{}]).map(function (l, i) { return lineHtml(i, l); }).join('');
  recalc();
}
function collect() {
  var o = S.overlay, out = [], err = '';
  readLines().forEach(function (l) {
    if (err) return;
    var d = text(l.description), p = parsePrice(l.raw), n = out.length + 1;
    if (!d && !text(l.raw)) return;
    if (!d) err = 'Lavoro ' + n + ': scrivi cosa va fatto.';
    else if (p === '') err = 'Lavoro ' + n + ' («' + d + '»): scrivi il prezzo, anche 0.';
    else if (p === null) err = 'Lavoro ' + n + ' («' + d + '»): prezzo non valido.';
    else out.push({ description: d, price: p });
  });
  if (!err && !out.length) err = 'Aggiungi almeno un lavoro con il suo prezzo (anche 0).';
  if (err) throw new Error(err);
  var payload = {
    client_id: S.cid,
    frame: { brand: o.querySelector('#ripBrand').value, model: o.querySelector('#ripModel').value, color: o.querySelector('#ripColor').value, description: o.querySelector('#ripProblem').value },
    lavori: out,
    notes: o.querySelector('#ripNotes').value
  };
  if (S.row && S.row.id) { payload.sheet_id = S.row.id; payload.expected_updated_at = S.row.updated_at; }
  else payload.ready_now = !!o.querySelector('#ripReady').checked;
  return payload;
}
function afterSave(x) {
  var fresh = !(S.row && S.row.id);
  S.row = x.data; S.state = x.state || null; S.dirty = false;
  cacheRow(x.data);
  try { window.dispatchEvent(new CustomEvent('optyker:sheet-edited', { detail: { client_id: S.cid, sheet_id: x.data.id } })); } catch (e) { /* ignore */ }
  try { window.dispatchEvent(new CustomEvent('optyker:client-cart-updated', { detail: { client_id: S.cid } })); } catch (e) { /* ignore */ }
  try { if (typeof window.cloudLoadSheets === 'function' && String(window.clientCurrentId || '') === S.cid) window.cloudLoadSheets(S.cid).catch(function () {}); } catch (e) { /* ignore */ }
  var total = totalOf(x.data.data);
  setStatus((fresh ? 'Riparazione ' + x.data.reference_code + ' salvata: è in Laboratorio e nel carrello del cliente' : 'Modifiche salvate in ' + x.data.reference_code) +
    (Math.round(total * 100) === 0 ? ' · totale € 0,00: in cassa solo consegna, senza scontrino.' : ' · totale ' + euro(total) + '.'));
}
function save() {
  if (!S.overlay || S.busy || S.loading || locked()) return;
  var payload;
  try { payload = collect(); } catch (e) { setStatus(e.message, true); return; }
  S.busy = true; setStatus('Salvataggio in corso…'); paint();
  rpc('save', payload).then(function (x) {
    afterSave(x); fill(x.data);
  }).catch(function (e) {
    if (e.state) S.state = e.state;
    setStatus(e.message || 'Salvataggio non riuscito.', true);
  }).finally(function () { S.busy = false; paint(); });
}
function close(force) {
  if (!S.overlay || (S.busy && !force)) return;
  if (!force && S.dirty && !locked() && !window.confirm('Chiudere senza salvare la riparazione?')) return;
  var shown = S.row && S.row.id;
  S.overlay.remove();
  S.overlay = null; S.row = null; S.state = null; S.dirty = false;
  document.removeEventListener('keydown', onKey, true);
  // Nel raccoglitore del cliente resta aperta la riparazione appena vista.
  if (shown) setTimeout(function () {
    var tab = document.querySelector('#clientDossier [data-cd-date="' + String(shown).replace(/["\\]/g, '') + '"]');
    if (tab && tab.getAttribute('aria-selected') !== 'true') tab.click();
  }, 60);
}
function onKey(ev) {
  if (!S.overlay) return;
  if (ev.key === 'Escape') { ev.preventDefault(); close(false); return; }
  if (ev.key === 'Tab') {
    var f = Array.prototype.filter.call(S.overlay.querySelectorAll('button,input,textarea'), function (x) { return !x.disabled && !x.hidden && x.offsetParent !== null; });
    if (!f.length) return;
    var first = f[0], last = f[f.length - 1];
    if (ev.shiftKey && document.activeElement === first) { ev.preventDefault(); last.focus(); }
    else if (!ev.shiftKey && document.activeElement === last) { ev.preventDefault(); first.focus(); }
  }
}
function build() {
  injectStyle();
  if (S.overlay) S.overlay.remove();
  var o = document.createElement('div');
  o.className = 'ripOverlay';
  o.id = 'optykerRepairOverlay';
  o.innerHTML =
    '<div class="ripDialog" role="dialog" aria-modal="true" aria-labelledby="ripTitle">' +
    '<header class="ripHead"><div><span class="ripEyebrow">Optyker · Scheda occhiali</span><h2 id="ripTitle">Riparazione occhiale</h2>' +
    '<p class="ripSub"><span class="ripRef"></span>Cliente: <b>' + esc(clientName(S.cid)) + '</b></p></div>' +
    '<button type="button" class="ripClose" data-rip="x" aria-label="Chiudi">×</button></header>' +
    '<div class="ripBody"><p class="ripLock" id="ripLock" hidden></p>' +
    '<section class="ripSection"><h3>Occhiale del cliente</h3><div class="ripGrid3">' +
    '<label>Marca<input id="ripBrand" maxlength="80" autocomplete="off"></label><label>Modello<input id="ripModel" maxlength="80" autocomplete="off"></label><label>Colore<input id="ripColor" maxlength="80" autocomplete="off"></label></div>' +
    '<label class="ripWide">Difetto / richiesta del cliente<textarea id="ripProblem" maxlength="500" placeholder="Es. ponte rotto, vite della cerniera persa, nasello staccato…"></textarea></label></section>' +
    '<section class="ripSection"><div class="ripSectionHead"><h3>Lavori e prezzi</h3><small>Ogni lavoro ha il suo prezzo. Puoi scrivere 0.</small></div>' +
    '<div class="ripQuick" aria-label="Lavori frequenti">' + QUICK.map(function (q) { return '<button type="button" data-rip-quick="' + esc(q) + '">+ ' + esc(q) + '</button>'; }).join('') + '</div>' +
    '<div id="ripLines" class="ripLines"></div><datalist id="ripSuggest">' + SUGGEST.map(function (q) { return '<option value="' + esc(q) + '">'; }).join('') + '</datalist>' +
    '<button type="button" class="ripAdd" data-rip="add">+ Aggiungi lavoro</button></section>' +
    '<section class="ripSection"><label>Note<textarea id="ripNotes" maxlength="1000" placeholder="Ritiro, accordi con il cliente, laboratorio esterno…"></textarea></label>' +
    '<div id="ripReadyBox"><label class="ripCheck"><input type="checkbox" id="ripReady"> Già pronta: va subito in «Pronto per la consegna»</label></div></section></div>' +
    '<footer class="ripFoot"><div class="ripTotal"><span>Totale riparazione</span><b id="ripTotal">0,00 €</b><small id="ripTotalHint"></small></div>' +
    '<div class="ripActions"><button type="button" data-rip="close">Annulla</button><button type="button" data-rip="print">Stampa</button>' +
    '<button type="button" data-rip="cash">Apri la cassa</button><button type="button" class="ripPrimary" data-rip="save">Salva riparazione</button></div>' +
    '<div class="ripStatus" id="ripStatus" role="status" aria-live="polite"></div></footer></div>';
  document.body.appendChild(o);
  S.overlay = o;
  o.addEventListener('click', function (ev) {
    var t = ev.target.closest('[data-rip],[data-rip-remove],[data-rip-quick]');
    if (!t) { if (ev.target === o) close(false); return; }
    if (t.hasAttribute('data-rip-remove')) {
      if (locked()) return;
      var row = t.closest('[data-rip-line]');
      if (readLines().length > 1) row.remove(); else { row.querySelector('.ripDesc').value = ''; row.querySelector('.ripAmount').value = ''; }
      renumber(); recalc(); S.dirty = true; return;
    }
    if (t.hasAttribute('data-rip-quick')) { addLine(t.getAttribute('data-rip-quick'), true); return; }
    var a = t.getAttribute('data-rip');
    if (a === 'x' || a === 'close') close(false);
    else if (a === 'add') addLine('', false);
    else if (a === 'save') save();
    else if (a === 'print') printRow(S.row);
    else if (a === 'cash') { var cid = S.cid; close(true); window.openOptykerCash(cid); }
  });
  o.addEventListener('input', function (ev) {
    if (ev.target.matches('input,textarea') && ev.target.id !== 'ripReady') { S.dirty = true; paint(); }
    if (ev.target.matches('.ripAmount,.ripDesc')) recalc();
  });
  o.addEventListener('change', function (ev) {
    if (!ev.target.matches('.ripAmount')) return;
    var p = parsePrice(ev.target.value);
    if (typeof p === 'number') ev.target.value = priceInput(p);
    recalc();
  });
  o.addEventListener('keydown', function (ev) {
    if (ev.key === 'Enter' && ev.target.matches('.ripAmount')) {
      ev.preventDefault();
      var all = readLines(), last = all[all.length - 1];
      if (last && ev.target === last.el.querySelector('.ripAmount')) addLine('', false);
      else { var next = ev.target.closest('[data-rip-line]').nextElementSibling; if (next) next.querySelector('.ripDesc').focus(); }
    }
  });
  document.addEventListener('keydown', onKey, true);
}

function openNew(cid) {
  cid = text(cid);
  if (!cid) { alert('Apri prima il cliente della riparazione.'); return false; }
  if (S.overlay && S.busy) return false;
  S.cid = cid; S.row = null; S.state = null; S.busy = false; S.loading = false; S.dirty = false;
  build(); fill(null); paint(); setStatus('');
  var first = S.overlay.querySelector('#ripBrand'); if (first) first.focus();
  return true;
}
function openRow(row) {
  if (!row || !row.id) return false;
  if (S.overlay && S.busy) return false;
  // «Ordini e gestione» è una finestra modale: va chiusa, come fa l'editor delle altre schede.
  try { if (window.OPTYKER_CLIENT_SHEETS && typeof window.OPTYKER_CLIENT_SHEETS.close === 'function') window.OPTYKER_CLIENT_SHEETS.close(); } catch (e) { /* ignore */ }
  S.cid = text(row.client_id || window.clientCurrentId); S.row = row; S.state = null; S.busy = false; S.loading = true; S.dirty = false;
  build(); fill(row); paint(); setStatus('Verifica della riparazione…');
  var id = row.id;
  rpc('get', { client_id: S.cid, sheet_id: id }).then(function (x) {
    if (!S.overlay || !S.row || S.row.id !== id) return;
    S.state = x.state || null;
    if (!S.dirty) { S.row = x.data; cacheRow(x.data); fill(x.data); }
    setStatus(S.state && S.state.editable === false ? '' : 'Puoi correggere lavori e prezzi: il carrello del cliente si aggiorna al salvataggio.');
  }).catch(function (e) {
    S.state = { editable: false, reason: 'Non riesco a verificare la riparazione (' + (e.message || e) + ').' };
    setStatus('');
  }).finally(function () { S.loading = false; paint(); });
  return true;
}

/* ---------- Punti di ingresso ---------- */
function installDossier() {
  var on = document.querySelector('#clientDossier [data-cd-type="eyewear"][aria-pressed="true"]');
  var head = document.querySelector('#clientDossier .cdBinderHead .cdActions');
  if (!on || !head || head.querySelector('[data-rip-new]')) return;
  var b = document.createElement('button');
  b.type = 'button';
  b.setAttribute('data-rip-new', '');
  b.textContent = '+ Nuova riparazione';
  b.title = 'Riparazione di un occhiale del cliente, con i prezzi dei lavori';
  b.addEventListener('click', function (ev) { ev.preventDefault(); openNew(window.clientCurrentId); });
  head.insertBefore(b, head.querySelector('[data-cd-new]'));
}
function installEyewear() {
  var sw = document.querySelector('#eyewearPanel .eyModeSwitch');
  if (!sw || E('eyModeRepair')) return;
  var b = document.createElement('button');
  b.id = 'eyModeRepair';
  b.type = 'button';
  b.className = 'eyModeBtn';
  b.innerHTML = '<b>Riparazione</b><small>Lavori sull’occhiale del cliente, con i loro prezzi</small>';
  b.addEventListener('click', function (ev) {
    ev.preventDefault();
    var cid = text(E('eyClient') && E('eyClient').value) || text(window.clientCurrentId);
    if (!cid) { alert('Scegli prima il cliente collegato (Cerca cliente), poi premi Riparazione.'); return; }
    openNew(cid);
  });
  sw.appendChild(b);
}
function wrapEditor() {
  var f = window.optykerEditClientSheet;
  if (typeof f !== 'function' || f.__repair) return;
  var w = function (id) {
    var cid = text(window.clientCurrentId), row = rowById(cid, id);
    if (isRepair(row)) return openRow(row);
    return f.apply(this, arguments);
  };
  w.__repair = VERSION; w.__original = f;
  window.optykerEditClientSheet = w;
}
function wrapSheetBody() {
  var o = window.OPTYKER_CLIENT_SHEETS;
  if (!o || typeof o.sheetBody !== 'function' || o.sheetBody.__repair) return;
  var f = o.sheetBody, w = function (row) { return isRepair(row) ? repairBody(row) : f.apply(this, arguments); };
  w.__repair = VERSION;
  try { o.sheetBody = w; } catch (e) { /* oggetto bloccato: resta la stampa generica */ }
}
// «Ordini e gestione» (client-sheet-actions.js) mostra e stampa le schede Occhiali con il proprio riepilogo:
// per una riparazione si mostrano e si stampano i lavori con i prezzi.
function repairInDialog() {
  var d = E('clientSheetDialog'), doc = d && d.querySelector('.csDocument');
  if (!doc) return null;
  if (doc.hasAttribute('data-rip-done')) return rowById(text(window.clientCurrentId), doc.getAttribute('data-rip-done'));
  var cid = text(window.clientCurrentId), row = null;
  Array.prototype.some.call(doc.querySelectorAll('dd'), function (dd) {
    var ref = text(dd.textContent);
    if (!/^RIP-\d+\/\d{2}$/.test(ref)) return false;
    row = rowsOf(cid).filter(function (r) { return isRepair(r) && r.reference_code === ref; })[0] || null;
    return !!row;
  });
  doc.setAttribute('data-rip-done', row ? row.id : '');
  if (row) doc.innerHTML = '<h2>Riparazione occhiale</h2>' + repairBody(row, { heading: false });
  return row;
}
document.addEventListener('click', function (ev) {
  var b = ev.target && ev.target.closest && ev.target.closest('#clientSheetDialog [data-cs-print]');
  if (!b) return;
  var row = repairInDialog();
  if (!row) return;
  ev.preventDefault(); ev.stopImmediatePropagation();
  printRow(row);
}, true);
var observed = null, observedDialog = null;
function tick() {
  if (!window.optykerAuthenticated) return;
  injectStyle(); installDossier(); installEyewear(); wrapEditor(); wrapSheetBody();
  if (typeof MutationObserver !== 'function') return;
  var d = E('clientDossier');
  if (d && observed !== d) {
    observed = d;
    new MutationObserver(function () { installDossier(); }).observe(d, { childList: true, subtree: true });
  }
  var dlg = E('clientSheetDialog');
  if (dlg && observedDialog !== dlg) {
    observedDialog = dlg;
    new MutationObserver(function () { repairInDialog(); }).observe(dlg, { childList: true, subtree: true });
  }
  if (dlg) repairInDialog();
}
if (typeof MutationObserver === 'function' && document.body) {
  new MutationObserver(function () { if (E('clientSheetDialog') && E('clientSheetDialog') !== observedDialog) tick(); }).observe(document.body, { childList: true });
}

window.OPTYKER_REPAIR = { version: VERSION, open: openNew, openRow: openRow, isRepair: isRepair, labLines: labLines, body: repairBody, print: printRow, parsePrice: parsePrice, euro: euro };
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', tick, { once: true }); else tick();
setInterval(function () { if (!document.hidden) tick(); }, 800);
})();
