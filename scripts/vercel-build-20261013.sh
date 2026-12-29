#!/usr/bin/env bash
# Build Vercel completa. vercel.json accetta al massimo 256 caratteri nel buildCommand,
# quindi la sequenza vive qui. Ordine invariato rispetto al buildCommand precedente,
# poi le release successive; i passi nuovi vanno aggiunti qui, non in vercel.json.
set -e
bash scripts/vercel-build-v13.sh
bash scripts/vercel-finalize-20260914.sh
node --test tests/invoice-edit.test.cjs
python scripts/apply_invoice_edit_access.py
node --check _site/customer-invoice-print.js
node --check _site/billing-admin.js

# Release 20261013: Ufficio, cliente nelle schede, logo in fattura.
node --check optyker-office.js
node --check sheet-client-picker.js
python scripts/apply_release_20261013.py
node --check _site/customer-invoice-print.js
node --check _site/billing-admin.js
node --check _site/optyker-office.js
node --check _site/sheet-client-picker.js

# Report 20261014: richiami del mese e giacenze di magazzino.
node --check optyker-report.js
python scripts/apply_report_20261014.py
node --check _site/optyker-report.js
python scripts/check_desktop_html.py

# DDT: open existing transport documents and print from the preview.
python scripts/apply_ddt_view_20261015.py
python scripts/check_desktop_html.py

# WhatsApp 20261107: pulsante "Controllo 6 mesi" nella prescrizione optometrica.
node --check wa-recall-control.js
python scripts/apply_wa_recall_20261107.py
python scripts/check_desktop_html.py

# WhatsApp 20261108: il pulsante WhatsApp della chat ricontrolla il collegamento al primo clic.
python scripts/apply_wa_chat_retry_20261108.py
python scripts/check_desktop_html.py

# WhatsApp 20261108: istruzioni di pulizia LAC (PDF) e casella Perossido nella scheda LAC.
python scripts/apply_wa_lac_care_20261108.py
python scripts/check_desktop_html.py

# Laboratorio 20261108: buste separate per stato (Inserite, In preparazione, In lavorazione, In spedizione, Pronte, Consegnate, Annullate).
node --check lab-status-tabs.js
python scripts/apply_lab_tabs_20261108.py
python scripts/check_desktop_html.py

# Laboratorio 20261127: prima dell'avviso WhatsApp «busta pronta» chiede sempre conferma; le buste già pronte
# mostrano se l'avviso è partito e il pulsante «Avvisa il cliente su WhatsApp» (API optyker_lab_ready_notice_api).
node --check lab-ready-notice.js
python scripts/apply_lab_ready_notice_20261127.py
python scripts/check_desktop_html.py

# Amministrazione 20261203: voce «Prima nota» (incassi giorno per giorno per metodo, riporto mese per mese, cassa
# contanti, Excel di mese, anno o tutti i mesi; API optyker-prima-nota-api). Resta aperta tra le sezioni di Amministrazione.
node --check prima-nota.js
python scripts/apply_prima_nota_20261203.py
python scripts/check_desktop_html.py

# Agenda 20261111: «Forza appuntamento» anche con studio o operatore occupato (avviso prima della conferma).
python scripts/apply_agenda_force_occupied_20261111.py
python scripts/check_desktop_html.py

# Scheda LAC 20261121: casella «Numero d'ordine» accanto a lotti e data di richiamo, riportata nel riepilogo.
node --check lac-order-number.js
python scripts/apply_lac_order_number_20261121.py
python scripts/check_desktop_html.py

# Cassa 20261123: niente stampa RCH finché manca la chiusura del giorno precedente (o del periodo di chiusura/ferie).
node --check cash-print-closure-guard.js
python scripts/apply_cash_print_closure_guard_20261123.py
python scripts/check_desktop_html.py

# Occhiali 20261203: scheda «Riparazione occhiale» con lavori e prezzi liberi (anche 0), riferimenti RIP-n/aa, busta
# in Laboratorio e voce nel carrello; costo 0 nella scheda LAC; in Cassa «Consegna senza scontrino» quando le voci
# scelte valgono € 0,00 (API optyker_eyewear_repair_api e optyker_cash_free_delivery_api).
node --check eyewear-repair.js
node --check cash-free-delivery.js
python scripts/apply_eyewear_repair_20261203.py
node --check _site/cash-register.js
python scripts/check_desktop_html.py

# Scheda LAC 20261212: con il marchio «Commerciale» sopra i menu OD e OS c'è la barra «Cerca la lente»: si scrive parte
# del nome (più parole in qualsiasi ordine, anche «torica» o «mensile») e si tocca la lente, che il menu prende con prezzo
# e costo di listino come una scelta fatta a mano. Esoform, Wave e TS invariati; il testo cercato non entra nella scheda.
node --check lac-commercial-search.js
node --test tests/lac-commercial-search.test.cjs
python scripts/apply_lac_commercial_search_20261212.py
python scripts/check_desktop_html.py

# DDT 20261215: la stampa del documento di trasporto ha l'intestazione dell'azienda (logo dell'ottica di Lallio, Ottica
# Visual Care, Mologni Company S.r.l., indirizzo, partita IVA, telefono e sito) e ogni DDT dell'archivio ha «Modifica»
# accanto a «Visualizza / Stampa» (optyker-documents-api, azione update_ddt; il numero non cambia).
node --check ddt-edit.js
python scripts/apply_ddt_letterhead_20261215.py
python scripts/apply_ddt_edit_20261215.py
python scripts/check_desktop_html.py

# Clienti 20261221: «Galleria» nella barra del cliente (tra Documenti e Chat): immagini, video e file del cliente.
# Caricamento di uno o più file (sull'iPad anche «Fotocamera»), trascinamento o Ctrl+V; filtri Tutto · Immagini · Video ·
# File. Foto ridotte nella pagina (lato lungo 2560 px, JPEG, senza EXIF) nel database (optyker_client_images_api); video e
# file fino a 50 MB nell'archivio privato optyker-client-media con indirizzi firmati (funzione optyker-client-media,
# migrazioni supabase/migrations/*_client_images.sql e *_client_media.sql). Vista grande con frecce e scorrimento, video con
# i comandi, PDF da sfogliare (PDF.js), nota, download ed eliminazione con copia di recupero.
# Video che il browser non sa riprodurre (AVI dei dispositivi, WMV, MPG…): la galleria ne prepara una copia MP4 da
# vedere con FFmpeg in WebAssembly, pubblicato qui nella stessa origine (vendor/ffmpeg-core-0.12.10, impronte controllate).
node --check client-images.js
node --check client-dossier.js
node --test tests/client-images.test.cjs
python scripts/apply_video_converter_20261221.py
python scripts/apply_client_images_20261221.py
python scripts/check_desktop_html.py

# Clienti 20261229: in «Ordini», sotto gli ordini online, lo storico degli acquisti in negozio dal carrello della Cassa
# (anche quelli del vecchio gestionale) e le voci che sono adesso nel carrello. Sola lettura (optyker_client_purchases_api).
node --check client-purchases.js
node --test tests/client-purchases.test.cjs
python scripts/apply_client_purchases_20261229.py
python scripts/check_desktop_html.py

# Operatori 20261215: Diego Panseri non è più un operatore (account eliminato da optyker_operator_profiles). Esce dal
# menu utenti del login e da ogni menu operatore: ensureDiego() dell'agenda non lo rimette più. Lo storico nel database
# (appuntamenti, schede, vendite) conserva il suo nome. Resta l'ultimo passo della build.
python scripts/apply_remove_operator_diego_20261215.py
python scripts/check_desktop_html.py
