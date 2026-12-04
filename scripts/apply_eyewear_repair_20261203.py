"""Occhiali 20261203: scheda «Riparazione occhiale», costo 0 nella scheda LAC, consegna senza scontrino a € 0,00.

- Carica eyewear-repair.js (nome con hash del contenuto) nei tre accessi desktop: finestra della riparazione con
  lavori e prezzi liberi (anche 0), riferimenti RIP-n/aa, «+ Nuova riparazione» nel raccoglitore Occhiali del
  cliente e «Riparazione» nel modulo Occhiali (API optyker_eyewear_repair_api).
- Laboratorio (script optykerLaboratoryScript): le riparazioni hanno l'etichetta «OCCHIALI · RIPARAZIONE» e
  mostrano occhiale, lavori, prezzi e totale.
- Scheda LAC: «Continua → Compila Dati» accetta un costo di 0,00 (il costo va comunque scritto).
- Cassa: inserisce cash-free-delivery.js in fondo alla chiusura di cash-register.js: con le sole voci di buste,
  LAC e riparazioni a € 0,00 il pulsante diventa «Consegna senza scontrino» (API optyker_cash_free_delivery_api).
Se una delle parti da modificare cambia forma la build si ferma, invece di pubblicare una pagina a metà.

Uso: python scripts/apply_eyewear_repair_20261203.py [cartella del sito, predefinita _site]
"""
from pathlib import Path
import hashlib
import json
import re
import sys

ROOT = Path(__file__).resolve().parent.parent
SITE = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / '_site'
RELEASE = '20261203-repair1'
CASH_VERSION = '20261203-free1'
MARK = 'OPTYKER_EYEWEAR_REPAIR_20261203'
CASH_MARK = 'OPTYKER_CASH_FREE_DELIVERY_20261203'
SCRIPT_ID = 'optykerEyewearRepairJs'
ENTRIES = ('index.html', 'gestionale-v2/index.html', 'gestionale-v3/index.html')
LAB_SCRIPT = re.compile(r'(<script\b[^>]*\bid="optykerLaboratoryScript"[^>]*>)(.*?)(</script>)', re.S)

LAB_PILL_OLD = "(o.order_type==='eyewear_busta'?'OCCHIALI · BUSTA':'LAC · BUSTA')"
LAB_PILL_NEW = ("(o.order_type==='eyewear_busta'?'OCCHIALI · BUSTA':o.order_type==='eyewear_repair'"
                "?'OCCHIALI · RIPARAZIONE':'LAC · BUSTA')")
LAB_PRODUCTS_OLD = 'function productsFor(o){'
LAB_PRODUCTS_NEW = ("function productsFor(o){if(o&&o.order_type==='eyewear_repair'){var rl=window.OPTYKER_REPAIR&&"
                    "window.OPTYKER_REPAIR.labLines?window.OPTYKER_REPAIR.labLines(o):null;if(rl&&rl.length)return rl;"
                    "var rs=o.payload&&o.payload.summary_text;return rs?[String(rs)]:[];}")

LAC_COST_FN = ("function costFor(eye){return parseMoney(e(eye==='OD'?'lacOdCost':'lacOsCost')?"
               "e(eye==='OD'?'lacOdCost':'lacOsCost').value:'');}")
LAC_COST_READY = ("function costReady(eye){var f=e(eye==='OD'?'lacOdCost':'lacOsCost'),raw=f?String(f.value||'')"
                  ".replace(/[\\s\\u00a0€]/g,''):'';if(!raw)return false;if(raw.indexOf(',')>=0)raw=raw.replace(/\\./g,'')"
                  ".replace(',','.');return /^\\d{1,6}(\\.\\d{1,2})?$/.test(raw);}")
LAC_CHECKS = (
    ("!(costFor('OD')>0)){alert('Definisci un costo valido per OD.')", "!costReady('OD')){alert('Scrivi il costo per OD: va bene anche 0,00.')"),
    ("!(costFor('OS')>0)){alert('Definisci un costo valido per OS.')", "!costReady('OS')){alert('Scrivi il costo per OS: va bene anche 0,00.')"),
)
CASH_NEEDS = ('function payableCartRows', 'function applyCheckoutCart', 'function clientCartBeforeCheckout',
              'clientCartVersions={}', 'function clientCartHasPending', 'function paymentLabel', 'function euro',
              "id=\"optykerCashCheckoutBtn\"", 'var receiptReissueNativeCheckout=checkout;')


def once(text, old, new, what, where):
    if text.count(old) != 1:
        raise SystemExit('Riparazioni: ' + what + ' cambiato in ' + where + ' (' + str(text.count(old)) + ' occorrenze)')
    return text.replace(old, new, 1)


def patch_lab(html, rel):
    found = LAB_SCRIPT.findall(html)
    if len(found) != 1:
        raise SystemExit('Riparazioni: script del Laboratorio assente o duplicato in ' + rel)
    head, body, tail = found[0]
    if 'OCCHIALI · RIPARAZIONE' not in body:
        body = once(body, LAB_PILL_OLD, LAB_PILL_NEW, 'etichetta delle buste del Laboratorio', rel)
        body = once(body, LAB_PRODUCTS_OLD, LAB_PRODUCTS_NEW, 'elenco prodotti delle buste del Laboratorio', rel)
    return LAB_SCRIPT.sub(lambda m: m.group(1) + body + m.group(3), html, count=1)


def patch_lac(html, rel):
    if 'function costReady(eye)' in html:
        return html
    html = once(html, LAC_COST_FN, LAC_COST_FN + LAC_COST_READY, 'costo della scheda LAC', rel)
    for old, new in LAC_CHECKS:
        html = once(html, old, new, 'controllo del costo LAC', rel)
    return html


def patch_cash(js):
    if CASH_MARK in js:
        return js
    for needle in CASH_NEEDS:
        if needle not in js:
            raise SystemExit('Riparazioni: la Cassa (cash-register.js) è cambiata, manca ' + needle)
    addon = (ROOT / 'cash-free-delivery.js').read_text(encoding='utf-8')
    if CASH_MARK not in addon:
        raise SystemExit('Riparazioni: marcatore mancante in cash-free-delivery.js')
    pos = js.rfind('})();')
    if pos < 0 or js[pos:].strip() != '})();':
        raise SystemExit('Riparazioni: chiusura di cash-register.js non trovata')
    return js[:pos] + '\n' + addon + '\n' + js[pos:]


def main():
    raw = (ROOT / 'eyewear-repair.js').read_bytes()
    if MARK.encode() not in raw:
        raise SystemExit('Riparazioni: marcatore mancante in eyewear-repair.js')
    digest = hashlib.sha256(raw).hexdigest()
    name = 'eyewear-repair.' + digest[:12] + '.js'
    (SITE / name).write_bytes(raw)
    tag = '<script id="' + SCRIPT_ID + '" defer src="/' + name + '"></script>'
    previous = re.compile(r'<script[^>]*id="' + SCRIPT_ID + r'"[^>]*></script>\n?')

    cash_path = SITE / 'cash-register.js'
    cash = patch_cash(cash_path.read_text(encoding='utf-8'))
    cash_path.write_text(cash, encoding='utf-8')
    for alias in ('gestionale-v2', 'gestionale-v3'):
        copy = SITE / alias / 'cash-register.js'
        if copy.exists():
            copy.write_text(cash, encoding='utf-8')

    for rel in ENTRIES:
        path = SITE / rel
        html = path.read_text(encoding='utf-8')
        html = patch_lab(html, rel)
        html = patch_lac(html, rel)
        html = re.sub(r'(cash-register\.js)\?v=[^"\'\s<>&]*', lambda m: m.group(1) + '?v=' + CASH_VERSION, html)
        html = previous.sub('', html)
        if html.count('</head>') < 1:
            raise SystemExit('Riparazioni: intestazione della pagina cambiata in ' + rel)
        html = html.replace('</head>', tag + '\n</head>', 1)
        if html.count('id="' + SCRIPT_ID + '"') != 1:
            raise SystemExit('Riparazioni: modulo duplicato in ' + rel)
        if 'cash-register.js' in html and 'cash-register.js?v=' + CASH_VERSION not in html:
            raise SystemExit('Riparazioni: versione della Cassa non aggiornata in ' + rel)
        path.write_text(html, encoding='utf-8')

    (SITE / 'eyewear-repair-version.json').write_text(json.dumps({
        'release': RELEASE,
        'file': name,
        'sha256': digest,
        'cash_version': CASH_VERSION,
        'cash_sha256': hashlib.sha256(cash.encode('utf-8')).hexdigest(),
        'api': ['optyker_eyewear_repair_api', 'optyker_cash_free_delivery_api'],
    }, indent=2) + '\n', encoding='utf-8')
    print('Riparazioni occhiale, costo 0 LAC e consegna senza scontrino nei tre accessi desktop (' + name + ')')


if __name__ == '__main__':
    main()
