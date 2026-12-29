"""Clienti 20261229: in «Ordini» lo storico degli acquisti in negozio (carrello della Cassa).

Pubblica client-purchases.js con l'impronta del contenuto nel nome e lo carica nei tre accessi desktop. Si ferma se
nella pagina manca la sezione «Ordini online» sotto cui va il riquadro. API: optyker_client_purchases_api
(supabase/migrations/*_client_purchases.sql).

Uso: python scripts/apply_client_purchases_20261229.py [cartella del sito, predefinita _site]
"""
from pathlib import Path
import hashlib
import re
import sys

ROOT = Path(__file__).resolve().parent.parent
SITE = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / '_site'
SCRIPT_ID = 'optykerClientPurchasesJs'
CONTRACT = (r'\bid="clientOnlineOrdersSection"', r'\bid="clientsPanel"', r'<script\b[^>]*\bid="optykerClientDossierJs"[^>]*>')


def main():
    raw = (ROOT / 'client-purchases.js').read_bytes()
    if b'OPTYKER_CLIENT_PURCHASES_20261229' not in raw:
        raise SystemExit('Storico acquisti: marcatore mancante in client-purchases.js')
    name = 'client-purchases.' + hashlib.sha256(raw).hexdigest()[:12] + '.js'
    (SITE / name).write_bytes(raw)
    tag = '<script id="' + SCRIPT_ID + '" defer src="/' + name + '"></script>'
    for rel in ('index.html', 'gestionale-v2/index.html', 'gestionale-v3/index.html'):
        path = SITE / rel
        html = path.read_text(encoding='utf-8')
        for pattern in CONTRACT:
            if len(re.findall(pattern, html)) != 1:
                raise SystemExit('Storico acquisti: elemento non presente una sola volta in ' + rel + ': ' + pattern)
        html = re.sub(r'<script[^>]*id="' + SCRIPT_ID + r'"[^>]*></script>\n?', '', html)
        if '</head>' not in html:
            raise SystemExit('Storico acquisti: intestazione della pagina cambiata in ' + rel)
        path.write_text(html.replace('</head>', tag + '\n</head>', 1), encoding='utf-8')
    print('Storico acquisti del cliente nei tre accessi desktop (' + name + ')')


if __name__ == '__main__':
    main()
