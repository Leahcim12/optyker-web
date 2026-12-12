"""Scheda LAC 20261212: barra «Cerca la lente» per le lenti commerciali.

Nella scheda LAC, sezione Prodotto, con il marchio «Commerciale» il listino del sito ha decine di lenti e il menu
di OD e OS va sfogliato tutto. lac-commercial-search.js aggiunge sopra ciascun menu una barra di ricerca: si
scrive parte del nome e si tocca la lente, che il menu prende come una scelta fatta a mano (prezzo, costo e
totale come prima). Gli altri marchi restano invariati. La barra non ha id, quindi non entra nei dati salvati.

Il passo carica il modulo (con l'impronta nel nome del file) nei tre accessi desktop e si ferma se nella pagina
mancano, o sono doppi, i menu e il marchio che il modulo usa.
"""
from pathlib import Path
import hashlib
import json
import os
import re

ROOT = Path(__file__).resolve().parent.parent
SITE = ROOT / '_site'
MARK = 'OPTYKER_LAC_COMMERCIAL_SEARCH_20261212'
ENTRY = ('index.html', 'gestionale-v2/index.html', 'gestionale-v3/index.html')
# Elementi della scheda su cui lavora il modulo: devono esserci una sola volta.
CONTRACT = (
    (r'<select\b[^>]*\bid="lacOdProduct"[^>]*>', 'menu prodotto OD'),
    (r'<select\b[^>]*\bid="lacOsProduct"[^>]*>', 'menu prodotto OS'),
    (r'\bid="lacSelectedBrand"', 'marchio scelto'),
    (r'\bid="lacProductForm"', 'modulo Prodotto'),
    (r'<button\b[^>]*\bid="lacBrandCommerciale"', 'pulsante Commerciale'),
)

raw = (ROOT / 'lac-commercial-search.js').read_bytes()
if MARK.encode() not in raw:
    raise SystemExit('Scheda LAC: lac-commercial-search.js non è il modulo atteso')
digest = hashlib.sha256(raw).hexdigest()
name = 'lac-commercial-search.' + digest[:12] + '.js'
(SITE / name).write_bytes(raw)
tag = '<script id="optykerLacCommercialSearchJs" defer src="/' + name + '"></script>'

for rel in ENTRY:
    path = SITE / rel
    html = path.read_text(encoding='utf-8')
    for pattern, label in CONTRACT:
        found = len(re.findall(pattern, html))
        if found != 1:
            raise SystemExit('Scheda LAC: ' + label + ' presente ' + str(found) + ' volte in ' + rel)
    html = re.sub(r'<script[^>]*id="optykerLacCommercialSearchJs"[^>]*></script>\n?', '', html)
    if html.count('</head>') < 1:
        raise SystemExit('Scheda LAC: intestazione della pagina cambiata in ' + rel)
    html = html.replace('</head>', tag + '\n</head>', 1)
    if html.count('id="optykerLacCommercialSearchJs"') != 1:
        raise SystemExit('Scheda LAC: ricerca lenti commerciali non caricata una sola volta in ' + rel)
    path.write_text(html, encoding='utf-8')

(SITE / 'lac-commercial-search-version.json').write_text(json.dumps({
    'version': re.search(rb"VERSION='([^']+)'", raw).group(1).decode(),
    'file': name,
    'sha256': digest,
    'commit': os.environ.get('VERCEL_GIT_COMMIT_SHA') or os.environ.get('GITHUB_SHA', ''),
}, indent=2) + '\n')
print('Scheda LAC: barra «Cerca la lente» per le lenti commerciali nei tre accessi desktop (' + name + ')')
