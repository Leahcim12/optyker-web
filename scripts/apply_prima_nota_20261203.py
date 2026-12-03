"""Amministrazione 20261203: voce «Prima nota».

Carica prima-nota.js (nome con hash del contenuto) nei tre accessi desktop. Il modulo aggiunge alla barra di
Amministrazione la voce «Prima nota» (dopo «Fatturato e incassi»): incassi giorno per giorno per metodo di pagamento,
riporto dei progressivi da un mese all'altro, cassa contanti dalle chiusure e download Excel di un mese, di un anno
o di tutti i mesi (API optyker-prima-nota-api, token di Amministrazione).

L'Amministrazione (billing-admin.js) ogni 700 ms rimette in primo piano la Fatturazione, tranne che per le sezioni
aggiunte elencate in optykerAdminAddonPanel(): qui la Prima nota entra in quell'elenco, altrimenti la sua pagina
sparirebbe subito. Se l'elenco cambia forma la build si ferma invece di pubblicare una voce che non resta aperta.

Uso: python scripts/apply_prima_nota_20261203.py [cartella del sito, predefinita _site]
"""
from pathlib import Path
import hashlib
import json
import re
import sys

ROOT = Path(__file__).resolve().parent.parent
SITE = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / '_site'
MARK = 'OPTYKER_PRIMA_NOTA_20261203'
SCRIPT_ID = 'optykerPrimaNotaJs'
ENTRIES = ('index.html', 'gestionale-v2/index.html', 'gestionale-v3/index.html')
ALIASES = ('gestionale-v2', 'gestionale-v3')
ADDON_MAP = "var map={optykerOfficeAdminNav:'optykerOfficeAdminPanel',otkCorrNav:'otkCorrPanel',otkTurnNav:'otkTurnPanel'"
ADDON_ENTRY = ",optykerPrimaNotaNav:'optykerPrimaNotaPanel'"


def patch_billing(text, where):
    if ADDON_ENTRY in text:
        return text
    if text.count(ADDON_MAP) != 1:
        raise SystemExit('Prima nota: elenco delle sezioni di Amministrazione cambiato in ' + where)
    text = text.replace(ADDON_MAP, ADDON_MAP + ADDON_ENTRY, 1)
    if text.count(ADDON_ENTRY) != 1 or 'optykerAdminAddonPanel()' not in text:
        raise SystemExit('Prima nota: Amministrazione non aggiornata in ' + where)
    return text


def main():
    raw = (ROOT / 'prima-nota.js').read_bytes()
    if MARK.encode() not in raw:
        raise SystemExit('Prima nota: marcatore mancante in prima-nota.js')
    digest = hashlib.sha256(raw).hexdigest()
    name = 'prima-nota.' + digest[:12] + '.js'
    (SITE / name).write_bytes(raw)
    tag = '<script id="' + SCRIPT_ID + '" defer src="/' + name + '"></script>'
    previous = re.compile(r'<script[^>]*id="' + SCRIPT_ID + r'"[^>]*></script>\n?')

    for rel in ENTRIES:
        path = SITE / rel
        html = path.read_text(encoding='utf-8')
        if 'optykerBillingAdminScript' not in html:
            raise SystemExit('Prima nota: Amministrazione (billing-admin.js) non caricata in ' + rel)
        html = previous.sub('', html)
        if html.count('</head>') < 1:
            raise SystemExit('Prima nota: intestazione della pagina cambiata in ' + rel)
        html = html.replace('</head>', tag + '\n</head>', 1)
        if html.count('id="' + SCRIPT_ID + '"') != 1:
            raise SystemExit('Prima nota: modulo duplicato in ' + rel)
        path.write_text(html, encoding='utf-8')

    billing_path = SITE / 'billing-admin.js'
    billing = patch_billing(billing_path.read_text(encoding='utf-8'), 'billing-admin.js')
    billing_path.write_text(billing, encoding='utf-8')
    for alias in ALIASES:
        target = SITE / alias / 'billing-admin.js'
        if target.exists():
            target.write_text(patch_billing(target.read_text(encoding='utf-8'), alias + '/billing-admin.js'), encoding='utf-8')

    (SITE / 'prima-nota-version.json').write_text(json.dumps({
        'release': '20261203-primanota1',
        'file': name,
        'sha256': digest,
        'api': 'optyker-prima-nota-api',
        'rpc': 'optyker_prima_nota',
        'billing_admin_sha256': hashlib.sha256(billing.encode('utf-8')).hexdigest(),
    }, indent=2) + '\n', encoding='utf-8')
    print('Amministrazione: voce «Prima nota» nei tre accessi desktop (' + name + ')')


if __name__ == '__main__':
    main()
