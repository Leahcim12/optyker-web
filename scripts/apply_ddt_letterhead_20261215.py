"""DDT 20261215: intestazione dell'azienda sul documento di trasporto stampato.

Il DDT usciva con la sola scritta «Ottica Visual Care». Ora in alto a sinistra ha il logo dell'ottica di Lallio,
Ottica Visual Care, Mologni Company S.r.l., indirizzo, partita IVA, telefono e sito; a destra «Documento di
trasporto» con numero e data (gg/mm/aaaa). La stampa è una sola (printDdt), quindi l'intestazione vale per
«Nuovo DDT › Salva e stampa», «Visualizza / Stampa» e «Modifica › Salva e stampa».

optykerPrintDdt apre l'anteprima e fa partire subito la stampa; come optykerViewDdt accetta una finestra già
aperta: «Modifica › Salva e stampa» la apre al tocco, perché Safari su iPad blocca le finestre aperte dopo una
risposta del server.

Il logo è dentro la pagina (data URL): la stampa non deve aspettare un'immagine dalla rete.
Si ferma se la stampa del DDT è cambiata: meglio una build ferma che un documento senza intestazione.
"""
from pathlib import Path
import base64

ROOT = Path(__file__).resolve().parent.parent
SITE = ROOT / '_site'
MARK = 'OPTYKER_DDT_LETTERHEAD_20261215'
ENTRIES = ('index.html', 'gestionale-v2/index.html', 'gestionale-v3/index.html')

BRAND = 'OTTICA VISUAL CARE'
LEGAL = 'MOLOGNI COMPANY S.R.L.'
INFO = (
    'Via Primo Maggio 4 · 24040 Lallio (BG)',
    'P.IVA 04679780165',
    'Tel. 331 357 6467 · otticavisualcare.it',
)

logo = (ROOT / 'ovc-letterhead-logo.png').read_bytes()
if logo[:8] != b'\x89PNG\r\n\x1a\n':
    raise SystemExit('DDT: ovc-letterhead-logo.png non è un PNG')

HELPERS = (
    "/* " + MARK + ": logo e dati dell'azienda in testa al DDT stampato. */\n"
    "  var DDT_LOGO='data:image/png;base64," + base64.b64encode(logo).decode('ascii') + "';\n"
    "  function ddtDate(v){var m=/^(\\d{4})-(\\d{2})-(\\d{2})/.exec(String(v||''));return m?m[3]+'/'+m[2]+'/'+m[1]:String(v||'')}\n"
    "  "
)

# (testo attuale della stampa, testo nuovo, descrizione per l'errore)
CHANGES = (
    ("function printDdt(r,preview){if(!r)return;var w=window.open('','_blank','width=900,height=720');",
     HELPERS + "function printDdt(r,preview,win){if(!r)return;var w=win&&!win.closed?win:window.open('','_blank','width=900,height=720');",
     'apertura della stampa'),
    (".head{display:flex;justify-content:space-between;border-bottom:2px solid #17334b;padding-bottom:10px}.brand{font-size:20px;font-weight:800}",
     ".head{display:flex;justify-content:space-between;align-items:center;gap:24px;border-bottom:2px solid #17334b;padding-bottom:12px}"
     ".seller{display:flex;align-items:center;gap:16px;min-width:0}"
     ".sellerLogo{display:block;width:108px;height:108px;flex:0 0 108px;object-fit:contain}"
     ".brand{font-size:20px;font-weight:800;letter-spacing:.02em;white-space:nowrap}"
     ".legal{margin-top:2px;font-size:13px;font-weight:800}"
     ".sellerInfo{margin-top:6px;font-size:11px;line-height:1.5}"
     ".docKind{margin-bottom:6px;font-size:12px;letter-spacing:.05em;white-space:nowrap}"
     ".docDate{margin-top:4px;font-size:12px}",
     'stile della testata'),
    ('<div class="head"><div><div class="brand">Ottica Visual Care</div><div class="muted">Documento di trasporto</div></div><div class="num">\'+',
     '<div class="head"><div class="seller"><img class="sellerLogo" src="\'+DDT_LOGO+\'" alt="Ottica Visual Care"><div>'
     '<div class="brand">' + BRAND + '</div><div class="legal">' + LEGAL + '</div>'
     '<div class="sellerInfo">' + '<br>'.join(INFO) + '</div></div></div>'
     '<div class="num"><div class="docKind">DOCUMENTO DI TRASPORTO</div>\'+',
     'testata del documento'),
    ("+'<div class=\"muted\">Data '+esc(r.document_date||'')+'</div></div></div>",
     "+'<div class=\"docDate\">Data '+esc(ddtDate(r.document_date))+'</div></div></div>",
     'data del documento'),
    ('if(!document.querySelector(".ddtPreviewToolbar"))setTimeout(',
     'if(!document.querySelector(".ddtPreviewToolbar:not([data-auto])"))setTimeout(',
     'avvio della stampa'),
    ("'<body><div class=\"ddtPreviewToolbar\"><button ",
     "'<body><div class=\"ddtPreviewToolbar\"'+(preview==='auto'?' data-auto':'')+'><button ",
     'pulsanti dell\'anteprima'),
    ('window.optykerViewDdt=function(r){printDdt(r,true)};',
     "window.optykerViewDdt=function(r,win){printDdt(r,true,win)};window.optykerPrintDdt=function(r,win){printDdt(r,'auto',win)};",
     'anteprima'),
)

for rel in ENTRIES:
    path = SITE / rel
    html = path.read_text(encoding='utf-8')
    if MARK in html:
        continue
    for old, new, label in CHANGES:
        if html.count(old) != 1:
            raise SystemExit('DDT: ' + label + ' non trovata una sola volta in ' + rel)
        html = html.replace(old, new, 1)
    for needle in (MARK, BRAND, LEGAL) + INFO:
        if needle not in html:
            raise SystemExit('DDT: intestazione incompleta in ' + rel + ' (' + needle + ')')
    path.write_text(html, encoding='utf-8')
print('DDT: intestazione con logo e dati di Mologni Company sulla stampa, nei tre accessi desktop')
