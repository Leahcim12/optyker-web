"""Clienti 20261221: convertitore per vedere in Optyker i video che il browser non sa riprodurre (AVI dei dispositivi, WMV,
MPG…). La galleria (client-images.js) prepara nella pagina una versione MP4 H.264 con FFmpeg in WebAssembly
(@ffmpeg/core 0.12.10, a thread singolo: nessuna intestazione speciale per la pagina) e la salva accanto all'originale.

Il passo scarica il pacchetto dal registro npm, controlla l'impronta sha512 pubblicata dal registro e quelle dei due
file usati, e li pubblica nella stessa origine del sito: _site/vendor/ffmpeg-core-0.12.10/ (ffmpeg-core.js, ffmpeg-core.wasm,
LEGGIMI.txt con licenza e sorgenti). Si ferma se il pacchetto o i file non sono quelli attesi.

Uso: python scripts/apply_video_converter_20261221.py [cartella del sito, predefinita _site]
Variabile facoltativa: FFMPEG_CORE_TGZ = percorso di una copia locale del pacchetto (stessa impronta).
"""
import base64
import hashlib
import io
import os
import sys
import tarfile
import time
import urllib.request
from pathlib import Path

VERSION = '0.12.10'
TARBALL = 'https://registry.npmjs.org/@ffmpeg/core/-/core-' + VERSION + '.tgz'
INTEGRITY = 'sha512-dzNplnn2Nxle2c2i2rrDhqcB19q9cglCkWnoMTDN9Q9l3PvdjZWd1HfSPjCNWc/p8Q3CT+Es9fWOR0UhAeYQZA=='
FILES = {
    'package/dist/umd/ffmpeg-core.js': ('ffmpeg-core.js', 'b266ab5b952555881dd6310663986994a182acb2b7ff25cf10a25f7a37ac2b21'),
    'package/dist/umd/ffmpeg-core.wasm': ('ffmpeg-core.wasm', '9f57947a5bd530d8f00c5b3f2cb2a3492faa7e5d823315342d6a8656d0a6b7b7'),
}
NOTICE = """FFmpeg in WebAssembly (@ffmpeg/core {v}, a thread singolo) per la galleria dei clienti di Optyker:
converte nel browser i video che il browser non sa riprodurre (AVI, WMV, MPG…) in MP4 H.264 per vederli.

Licenza: GPL-2.0-or-later (FFmpeg con libx264). Sorgenti:
- https://github.com/ffmpegwasm/ffmpeg.wasm/tree/v{v} (pacchetto https://www.npmjs.com/package/@ffmpeg/core/v/{v})
- https://ffmpeg.org/download.html  ·  https://www.videolan.org/developers/x264.html
File pubblicati così come sono nel pacchetto npm (impronte sha256 controllate durante la build):
{sums}
"""


def fail(message):
    raise SystemExit('Convertitore video: ' + message)


def download():
    local = os.environ.get('FFMPEG_CORE_TGZ')
    if local:
        return Path(local).read_bytes()
    last = None
    for attempt in range(4):
        try:
            with urllib.request.urlopen(TARBALL, timeout=120) as r:
                return r.read()
        except Exception as exc:  # rete instabile durante la build: si riprova
            last = exc
            time.sleep(2 + attempt * 3)
    fail('pacchetto non scaricato da ' + TARBALL + ' (' + str(last) + ')')


def main():
    site = Path(sys.argv[1] if len(sys.argv) > 1 else '_site')
    if not (site / 'index.html').is_file():
        fail('cartella del sito senza index.html: ' + str(site))
    data = download()
    got = 'sha512-' + base64.b64encode(hashlib.sha512(data).digest()).decode()
    if got != INTEGRITY:
        fail('impronta del pacchetto diversa da quella del registro npm (' + got[:24] + '…)')
    out = site / 'vendor' / ('ffmpeg-core-' + VERSION)
    out.mkdir(parents=True, exist_ok=True)
    sums = []
    with tarfile.open(fileobj=io.BytesIO(data), mode='r:gz') as tar:
        for member, (name, sha) in FILES.items():
            f = tar.extractfile(member)
            if f is None:
                fail('file mancante nel pacchetto: ' + member)
            body = f.read()
            if hashlib.sha256(body).hexdigest() != sha:
                fail('impronta inattesa per ' + member)
            (out / name).write_bytes(body)
            sums.append('  ' + sha + '  ' + name)
    (out / 'LEGGIMI.txt').write_text(NOTICE.format(v=VERSION, sums='\n'.join(sums)), encoding='utf-8')
    size = sum((out / n).stat().st_size for n, _ in FILES.values())
    print('Convertitore video pubblicato in ' + str(out) + ' (' + str(round(size / 1048576, 1)) + ' MB)')


if __name__ == '__main__':
    main()
