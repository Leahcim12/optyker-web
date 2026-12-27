"""Clienti 20261221: sezione «Galleria» nella barra del cliente, con immagini, video e file del cliente.

La barra del raccoglitore (client-dossier.js) ha «Galleria» tra «Documenti» e «Chat»; la galleria è in
client-images.js: caricamento di uno o più file (sull'iPad anche dalla fotocamera), trascinamento o Ctrl+V,
filtri Tutto · Immagini · Video · File.
- Immagini: ridotte nella pagina (lato lungo 2560 px, JPEG, senza EXIF) con la miniatura, salvate nel database
  (API optyker_client_images_api, migrazione supabase/migrations/*_client_images.sql).
- Video e file fino a 50 MB: archivio privato «optyker-client-media» con indirizzi firmati dalla funzione
  optyker-client-media (migrazione supabase/migrations/*_client_media.sql); i video hanno miniatura e durata.
Voce grande con frecce e scorrimento, video con i comandi, PDF da sfogliare (PDF.js, vendor/pdfjs-4.10.38), altri documenti con «Apri» e «Scarica», nota, download ed
eliminazione con copia di recupero. Tutto con le credenziali dell'operatore.

Il passo pubblica client-images.js con l'impronta del contenuto nel nome e lo carica nei tre accessi desktop.
Si ferma se il raccoglitore della pagina non è quello con la sezione Galleria, se mancano gli elementi usati o se il
convertitore dei video (vendor/ffmpeg-core-*, passo apply_video_converter_20261221.py) non è stato pubblicato.

Uso: python scripts/apply_client_images_20261221.py [cartella del sito, predefinita _site]
"""
from pathlib import Path
import hashlib
import json
import os
import re
import shutil
import sys

ROOT = Path(__file__).resolve().parent.parent
SITE = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / '_site'
PDFJS = 'vendor/pdfjs-4.10.38'
MARK = 'OPTYKER_CLIENT_IMAGES_20261221'
SCRIPT_ID = 'optykerClientImagesJs'
ENTRIES = ('index.html', 'gestionale-v2/index.html', 'gestionale-v3/index.html')
# Elementi della pagina usati dalla galleria e dal raccoglitore: devono esserci una sola volta.
CONTRACT = (
    (r'<script\b[^>]*\bid="optykerClientDossierJs"[^>]*>', 'raccoglitore del cliente'),
    (r'\bid="clientsPanel"', 'pannello Clienti'),
    (r'\bid="clientEditView"', 'scheda del cliente'),
    (r'\bid="clientWorkspaceHero"', 'intestazione del cliente'),
    (r'\bid="clientWorkspaceName"', 'nome del cliente'),
)
DOSSIER_NEEDS = ("['immagini','Galleria']", 'OPTYKER_CLIENT_IMAGES', "page==='immagini'")


def fail(message):
    raise SystemExit('Galleria del cliente: ' + message)


def main():
    raw = (ROOT / 'client-images.js').read_bytes()
    if MARK.encode() not in raw:
        fail('marcatore mancante in client-images.js')
    version = re.search(rb"var VERSION = '([^']+)'", raw)
    if not version:
        fail('versione mancante in client-images.js')
    # Convertitore dei video (scripts/apply_video_converter_20261221.py): deve essere già pubblicato dove lo cerca la galleria.
    ffmpeg_dir = re.search(rb"var FFMPEG_DIR = '(/vendor/[^']+/)'", raw)
    if not ffmpeg_dir:
        fail('cartella del convertitore video mancante in client-images.js')
    for part in ('ffmpeg-core.js', 'ffmpeg-core.wasm'):
        target = SITE / (ffmpeg_dir.group(1).decode().strip('/') + '/' + part)
        if not target.is_file() or target.stat().st_size < 1000:
            fail('convertitore video non pubblicato: manca ' + str(target) + ' (esegui prima apply_video_converter_20261221.py)')
    digest = hashlib.sha256(raw).hexdigest()
    name = 'client-images.' + digest[:12] + '.js'
    (SITE / name).write_bytes(raw)
    if ("var PDFJS_DIR = '/" + PDFJS + "/'").encode() not in raw:
        fail('cartella di PDF.js diversa da ' + PDFJS)
    for needed in ('pdf.min.mjs', 'pdf.worker.min.mjs', 'standard_fonts/LiberationSans-Regular.ttf'):
        if not (ROOT / PDFJS / needed).is_file():
            fail('manca ' + PDFJS + '/' + needed)
    shutil.copytree(ROOT / PDFJS, SITE / PDFJS, dirs_exist_ok=True)
    tag = '<script id="' + SCRIPT_ID + '" defer src="/' + name + '"></script>'
    previous = re.compile(r'<script[^>]*id="' + SCRIPT_ID + r'"[^>]*></script>\n?')

    for rel in ENTRIES:
        path = SITE / rel
        html = path.read_text(encoding='utf-8')
        for pattern, label in CONTRACT:
            found = len(re.findall(pattern, html))
            if found != 1:
                fail(label + ' presente ' + str(found) + ' volte in ' + rel)
        tag_dossier = re.search(r'<script\b[^>]*\bid="optykerClientDossierJs"[^>]*>', html).group(0)
        src = re.search(r'\bsrc="([^"]+)"', tag_dossier)
        if not src:
            fail('indirizzo del raccoglitore non trovato in ' + rel)
        file_part = src.group(1).split('?')[0]
        dossier = SITE / file_part.lstrip('/') if file_part.startswith('/') else path.parent / file_part
        code = dossier.read_text(encoding='utf-8') if dossier.is_file() else ''
        for needle in DOSSIER_NEEDS:
            if needle not in code:
                fail('il raccoglitore pubblicato (' + file_part + ') non ha la sezione Galleria: manca ' + needle)
        html = previous.sub('', html)
        if html.count('</head>') < 1:
            fail('intestazione della pagina cambiata in ' + rel)
        html = html.replace('</head>', tag + '\n</head>', 1)
        if html.count('id="' + SCRIPT_ID + '"') != 1:
            fail('galleria non caricata una sola volta in ' + rel)
        path.write_text(html, encoding='utf-8')

    (SITE / 'client-images-version.json').write_text(json.dumps({
        'version': version.group(1).decode(),
        'file': name,
        'sha256': digest,
        'commit': os.environ.get('VERCEL_GIT_COMMIT_SHA') or os.environ.get('GITHUB_SHA', ''),
    }, indent=2) + '\n')
    print('Galleria del cliente (immagini, video e file) nei tre accessi desktop (' + name + ')')


if __name__ == '__main__':
    main()
