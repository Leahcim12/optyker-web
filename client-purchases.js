/* OPTYKER_CLIENT_PURCHASES_20261229 — Clienti › Ordini: storico degli acquisti in negozio dal carrello della Cassa.
   Sta sotto «Ordini online», in un riquadro a sé: sola lettura (optyker_client_purchases_api). */
(function (root) {
'use strict';
var VERSION = '20261229-acquisti1';
var METHODS = {cash: 'Contanti', card: 'Carta', bank: 'Bonifico', alma: 'Alma', pagodil: 'PagoDil', pagolight: 'PagoLight',
  mixed: 'Contanti + carta', other: 'Altro', legacy: ''};
function text(v) { return String(v == null ? '' : v); }
function esc(v) { return text(v).replace(/[&<>"']/g, function (c) { return {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]; }); }
function num(v) { var n = Number(v); return isFinite(n) ? n : 0; }
function euro(v) {
  var n = Math.round(num(v) * 100) / 100, p = Math.abs(n).toFixed(2).split('.');
  return (n < 0 ? '-' : '') + '€ ' + p[0].replace(/\B(?=(\d{3})+$)/g, '.') + ',' + p[1];
}
// Il vecchio gestionale salva la mezzanotte italiana: la data va sempre letta con l'ora di Roma.
function day(v) {
  var d = new Date(v);
  return !v || isNaN(d) ? 'Senza data' : d.toLocaleDateString('it-IT', {timeZone: 'Europe/Rome', day: '2-digit', month: '2-digit', year: 'numeric'});
}
function method(k) { k = text(k); return Object.prototype.hasOwnProperty.call(METHODS, k) ? METHODS[k] : k; }
function variant(v) { v = text(v).trim(); return v === 'Default Title' ? '' : v; }
function itemHTML(i, badge) {
  var q = num(i.quantity) || 1, title = text(i.title) || 'Articolo', v = variant(i.variant);
  if (v && title.indexOf(v) >= 0) v = '';
  var total = i.total == null ? num(i.unit_price) * q : i.total;
  return '<li><span class="cpItem"><b>' + esc(title) + '</b>' + (v ? '<small>' + esc(v) + '</small>' : '') + (badge || '') + '</span>' +
    '<span class="cpQty">' + (q !== 1 ? esc(q) + ' × ' + esc(euro(i.unit_price)) : '') + '</span><span class="cpAmount">' + esc(euro(total)) + '</span></li>';
}
function badge(label, cls) { return '<span class="cpBadge ' + cls + '">' + esc(label) + '</span>'; }
function saleHTML(s) {
  var b = s.voided ? badge('Annullato', 'cpVoid') : num(s.due) > 0 ? badge('Da saldare ' + euro(s.due), 'cpDue') : badge('Pagato', 'cpPaid');
  if (!s.voided && s.delivered_at) b += badge('Consegnato', 'cpDone');
  var foot = [];
  if (num(s.discount) > 0) foot.push('Sconto ' + euro(s.discount));
  if ((s.payments || []).length > 1) foot.push(s.payments.map(function (p) {
    return (p.stage === 'deposit' ? 'Acconto' : 'Saldo') + ' ' + euro(p.amount) + ' ' + method(p.method) + ' il ' + day(p.date); }).join(' · '));
  else if ((s.payments || []).length === 1 && s.payments[0].stage === 'deposit') foot.push('Acconto ' + euro(s.payments[0].amount) + ' ' + method(s.payments[0].method));
  else if (method(s.method)) foot.push(method(s.method));
  if ((s.receipts || []).length) foot.push('Scontrino ' + s.receipts.join(', '));
  if (s.legacy) foot.push('Dal vecchio gestionale');
  else if (s.operator) foot.push(s.operator);
  return '<article class="cpSale' + (s.voided ? ' cpIsVoid' : '') + '"><header><b class="cpDate">' + esc(day(s.date)) + '</b><span class="cpBadges">' + b +
    '</span><strong>' + esc(euro(s.total)) + '</strong></header><ul>' + (s.items || []).map(function (i) { return itemHTML(i); }).join('') + '</ul>' +
    (foot.length ? '<footer>' + esc(foot.join(' · ')) + '</footer>' : '') + '</article>';
}
function bodyHTML(d) {
  var h = '', t = d.totals || {}, cart = d.cart || [], sales = d.sales || [];
  if (cart.length) h += '<section class="cpCart"><h4>Adesso nel carrello</h4><ul>' + cart.map(function (i) {
    return itemHTML(i, i.state === 'paid' ? badge('Già pagato · da consegnare', 'cpPaid') : i.state === 'deposit' ? badge('Acconto versato', 'cpDue') : badge('Da pagare', 'cpDue'));
  }).join('') + '</ul></section>';
  if (!sales.length) return h + '<p class="cpEmpty">Nessun acquisto in negozio registrato per questo cliente.</p>';
  return h + '<p class="cpTotals"><span>Acquisti: <b>' + esc(num(t.count)) + '</b></span><span>Totale: <b>' + esc(euro(t.total)) + '</b></span>' +
    (num(t.due) > 0 ? '<span class="cpDueText">Da saldare: <b>' + esc(euro(t.due)) + '</b></span>' : '') + '</p>' + sales.map(saleHTML).join('');
}
var helpers = {euro: euro, day: day, bodyHTML: bodyHTML, saleHTML: saleHTML, esc: esc};
if (typeof module !== 'undefined' && module.exports) module.exports = helpers;
if (!root || !root.document || root.OPTYKER_CLIENT_PURCHASES) return;

var doc = root.document, box = null, shown = '', seq = 0;
function $(id) { return doc.getElementById(id); }
function cloud() { return root.OPTYKER_CLOUD || {}; }
function client() { return text(root.clientCurrentId); }
function logged() { return !!(root.optykerAuthenticated && cloud().username && cloud().password); }
function open() {
  var p = $('clientsPanel');
  return logged() && !!client() && !!p && p.dataset.cdPage === 'ordini' && p.classList.contains('clientDossierReady') && root.getComputedStyle(p).display !== 'none';
}
function mount() {
  var orders = $('clientOnlineOrdersSection');
  if (!orders) return false;
  if (!box) {
    box = doc.createElement('div');
    box.id = 'optykerClientPurchases';
    box.className = 'clientBox';
    box.innerHTML = '<div class="cpHead"><div><div class="clientBoxTitle">Storico acquisti in negozio</div>' +
      '<div class="clientVisitHint">Tutto quello che il cliente ha comprato dal carrello della Cassa.</div></div>' +
      '<button type="button" class="secondary" data-cp-refresh>Aggiorna</button></div><div class="cpBody" aria-live="polite"></div>';
    box.querySelector('[data-cp-refresh]').onclick = load;
  }
  if (box.previousElementSibling !== orders) orders.after(box);
  return true;
}
async function load() {
  var id = client(), user = cloud().username, n = ++seq, body = box.querySelector('.cpBody'), button = box.querySelector('[data-cp-refresh]');
  // Mai i dati del cliente precedente mentre si aspettano quelli nuovi.
  if (body.dataset.client !== id) body.innerHTML = '<p class="cpEmpty">Caricamento acquisti…</p>';
  body.dataset.client = id; button.disabled = true;
  var html;
  try {
    var c = cloud(), key = c.key;
    if (!c.root || !key) throw new Error('Collegamento al server non disponibile. Ricarica la pagina.');
    var r = await root.fetch(c.root + '/rest/v1/rpc/optyker_client_purchases_api', {method: 'POST', cache: 'no-store',
      headers: {'Content-Type': 'application/json', apikey: key, Authorization: 'Bearer ' + key},
      body: JSON.stringify({p_username: c.username, p_password: c.password, p_client_id: id})});
    var x = await r.json().catch(function () { return {}; });
    if (!r.ok || !x.ok) throw new Error(x.error || 'Storico non disponibile (errore ' + r.status + ').');
    html = bodyHTML(x.data || {});
  } catch (e) { html = '<p class="cpError" role="alert">Impossibile caricare gli acquisti: ' + esc(e.message || e) + ' Premi Aggiorna per riprovare.</p>'; }
  if (n !== seq) return;
  button.disabled = false;
  if (client() !== id || cloud().username !== user || !logged()) return;
  body.innerHTML = html;
}
function clear() { seq++; shown = ''; if (box) { box.style.display = 'none'; var b = box.querySelector('.cpBody'); b.innerHTML = ''; b.dataset.client = ''; } }
function tick() {
  if (!open()) { if (shown || !logged()) clear(); return; }
  if (!mount()) return;
  box.style.display = 'block';
  var now = cloud().username + '|' + client();
  if (now !== shown) { shown = now; load(); }
}
var CSS = '#optykerClientPurchases{grid-column:1/-1;margin-top:16px;min-width:0}#optykerClientPurchases *{box-sizing:border-box}' +
'.cpHead{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;margin-bottom:12px}#optykerClientPurchases ul{list-style:none;margin:0;padding:0}' +
'#optykerClientPurchases li{display:grid;grid-template-columns:minmax(0,1fr) auto 92px;gap:10px;align-items:baseline;padding:8px 0;border-top:1px solid #f0f0f2;font-size:13px;color:#24242a}' +
'.cpItem{min-width:0;overflow-wrap:anywhere}.cpItem b{font-weight:600}.cpItem small{display:block;font-size:11px;color:#71717c;margin-top:2px}.cpQty{font-size:12px;color:#71717c;white-space:nowrap}.cpAmount{text-align:right;white-space:nowrap}' +
'.cpSale,.cpCart{border:1px solid #e1dde0;border-radius:12px;background:#fff;padding:12px 14px;margin-top:10px}.cpCart{background:#fff9f0;border-color:#efdcbc}.cpCart h4{margin:0 0 8px;font-size:13px}' +
'.cpSale header{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:8px}.cpSale header strong{margin-left:auto;font-size:15px}.cpDate{font-size:14px}.cpBadges{display:flex;gap:5px;flex-wrap:wrap}' +
'.cpBadge{display:inline-block;border-radius:7px;padding:3px 8px;font-size:11px;font-weight:700;background:#f2f2f5;color:#41414a}.cpItem .cpBadge{margin-top:5px}.cpPaid{background:#e8f5ec;color:#1b6b38}.cpDue{background:#fff0dc;color:#8a4b00}.cpVoid{background:#fdeaec;color:#9b142c}' +
'.cpCart .cpItem b{display:block}.cpIsVoid ul,.cpIsVoid header strong{text-decoration:line-through;opacity:.6}.cpSale footer{border-top:1px solid #f0f0f2;padding-top:8px;font-size:11.5px;line-height:1.5;color:#71717c;overflow-wrap:anywhere}' +
'.cpTotals{display:flex;gap:18px;flex-wrap:wrap;margin:14px 0 4px;font-size:13px;color:#41414a}.cpDueText{color:#8a4b00}.cpEmpty{padding:18px;background:#faf9fa;border:1px dashed #ddd5d8;border-radius:12px;font-size:13px;color:#6b6268;margin:10px 0 0}.cpError{padding:12px;background:#fff0f1;color:#9b142c;border-radius:8px;font-size:13px;margin:10px 0 0}' +
'@media(max-width:680px){#optykerClientPurchases li{grid-template-columns:minmax(0,1fr) auto}.cpQty{grid-column:1;grid-row:2}}';
function boot() {
  var s = doc.createElement('style'); s.id = 'optykerClientPurchasesCss'; s.textContent = CSS; doc.head.append(s);
  root.addEventListener('optyker:client-cart-updated', function () { if (shown && open()) load(); });
  setInterval(tick, 500); tick();
}
root.OPTYKER_CLIENT_PURCHASES = {version: VERSION, refresh: function () { if (open() && mount()) return load(); }};
if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', boot, {once: true}); else boot();
})(typeof window === 'undefined' ? null : window);
