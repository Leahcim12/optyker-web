# Connettore Optyker RCH su Windows

## Attivazione automatica

Dal PC della cassa scaricare ed eseguire **Attiva-Avvio-Automatico-RCH.bat**, disponibile anche nella finestra RCH di Optyker alla voce **Attiva avvio automatico Windows**.

Eseguire il file con lo stesso utente Windows usato per la cassa. Non servono privilegi di amministratore. Dal successivo accesso a quell'utente Windows il connettore parte in background. L'avvio avviene all'accesso, non prima della schermata di login.

Se il connettore è già installato, l'attivazione modifica soltanto il collegamento `Optyker RCH.lnk` nella cartella Esecuzione automatica dell'utente. Non ferma il processo in funzione, non emette documenti e non modifica il registro locale delle emissioni. Se manca il connettore, viene eseguita l'installazione iniziale dal sito Optyker.

Il collegamento usa direttamente Windows PowerShell, senza eseguire VBScript. Il processo resta nello stesso contesto utente necessario per i dati protetti con DPAPI. Non vengono modificate le impostazioni di sicurezza di Windows o lo stato di approvazione delle applicazioni all'avvio. Se Windows mostra Optyker RCH disabilitato, abilitarlo in **Impostazioni → App → Avvio**.

Configurazione predefinita: registratore `192.168.1.10`, connettore locale `127.0.0.1:8765`. Per una configurazione diversa, lo script PowerShell accetta `-PrinterIp` e `-Port`; specificarli anche quando si riattiva l'avvio automatico.

## Verifica e rimozione

Dopo il successivo accesso a Windows, aprire Optyker e premere **Test collegamento RCH**. Il test del collegamento non equivale all'emissione di uno scontrino. La cassa deve essere in modalità REG per emettere.

**Rimuovi avvio automatico** esegue `Disinstalla-RCH-Optyker.ps1`: elimina soltanto il collegamento all'avvio. Conserva il connettore, i dati delle emissioni e il processo eventualmente in funzione.

## Verifiche di sviluppo

`pwsh -NoProfile -File tests/rch-autostart.test.ps1` verifica la sintassi, i percorsi con spazi, la riattivazione e la rimozione senza perdita di dati. Le operazioni sui collegamenti Windows sono simulate: il test non sostituisce la verifica sul PC Windows dopo l'accesso. `node --test tests/rch-loader.test.mjs` verifica la pubblicazione del modulo cassa e dei relativi riferimenti nella pagina.
# Numero e importo automatici (15 settembre 2026)

Sul PC della cassa eseguire `Aggiorna-Riferimenti-RCH.bat`, poi ricaricare
Optyker. L'aggiornamento conserva versione, configurazione POS, scontrini a zero,
ristampa, personalizzazioni e giornale locale. Richiede RCH libera in REG.

Per le nuove vendite autorizzate dal server, il connettore legge l'identità
dell'ultimo documento prima e dopo la normale emissione, sotto lo stesso blocco
esclusivo della stampante. Usa il numero effettivamente letto dal giornale e
accetta solo il documento immediatamente successivo, con matricola, data,
importo e codice fiscale corrispondenti. La lettura usa la stessa sequenza
`=C3`, `=C453/$0`, `=C1` già presente in `Read-PrintedReceipt`: non aggiunge
comandi fiscali, QR o marcatori alla vendita e non esegue chiusure giornaliere.

Un errore di lettura lascia lo scontrino emesso in attesa di riferimento manuale.
Il recupero di un esito salvato non accede alla stampante. Le vecchie operazioni
senza osservazione iniziale e gli annulli richiedono la verifica del documento.
I test usano risposte sintetiche: il recupero sul registratore reale deve essere
verificato dopo l'aggiornamento, alla prima vendita ordinaria.

# Guardiano RCH (18 dicembre 2026)

Il collegamento Optyker ↔ RCH ogni tanto restava bloccato finché non si riavviavano
PC e RCH. I registri del relay mostravano che durante i blocchi il PC cassa e Internet
funzionavano: era il tratto PC → RCH a non rispondere, e sul PC nessuno riavviava il
connettore da solo. In più il relay rispondeva a ogni interrogazione con un comando
vuoto ("fantasma"), che il Cloud Relay provava a eseguire: metà delle chiamate finiva
in errore.

**Cosa cambia**

- `rch-optyker-guardian.ps1` (Guardiano RCH, nuovo): ogni 15 secondi controlla che
  connettore locale e Cloud Relay siano vivi e li riavvia se mancano o non rispondono.
  Se la RCH smette di rispondere riavvia prima il connettore, poi il Cloud Relay
  (liberano le connessioni rimaste appese); se non basta prova la RCH in rete (solo
  apertura di una connessione TCP sulla porta 80) e legge la tabella ARP per riconoscere
  un conflitto di indirizzo IP. Optyker mostra accanto al badge RCH cosa fare, per
  esempio «riavvia solo la RCH», e lo ripete nel messaggio di uno scontrino rifiutato.
  Quando la RCH torna in rete riapre il collegamento da solo.
- Il guardiano **non invia mai comandi alla RCH** (niente scontrini, chiusure, cambi di
  modalità), **non modifica il connettore fiscale** e non lo riavvia mai mentre il blocco
  `receipts/printer.lock` è preso (stampa, ristampa, chiusura, ritorno in REG) o mentre il
  giornale locale ha un'emissione iniziata da meno di 10 minuti. Al massimo 10 riavvii
  del connettore l'ora, mai due in meno di 3 minuti; dopo l'accesso a Windows o una
  sospensione aspetta un minuto prima di decidere.
- Cloud Relay 2.4 (`rch-optyker-cloud-worker.ps1`, revisione `2.4-guardian`): ignora il
  comando vuoto, scrive `worker-heartbeat.json` per il guardiano, pubblica la diagnosi del
  guardiano nello stato (`diag`, `diagText`, `diagLast`), riavvia il guardiano se si ferma
  (e viceversa), registra una sola volta gli errori ripetuti, legge lo stato della RCH ogni
  15 secondi quando è ferma in REG (8 secondi negli altri casi). Flussi fiscali invariati.
- `optyker-rch-relay-api`: una coda vuota non diventa più un comando con tutti i campi nulli;
  lo stato conserva i campi della diagnosi.

**Installazione**: sul PC cassa, in Optyker → Cassa compare **Aggiorna connettore RCH**
(il PC riporta ancora la revisione 2.3). Il file `Aggiorna-Relay-REG.bat` aggiorna solo il
Cloud Relay, installa il guardiano e il suo avvio automatico (`Optyker RCH Guardiano` nella
cartella Esecuzione automatica). Se è in corso una stampa o una chiusura aspetta che finisca.

**Dove guardare**: nella cartella `%LOCALAPPDATA%\OptykerRCH` — `guardiano.log` (azioni e
cambi di stato), `guardiano-incidenti.log` (un riepilogo per ogni blocco: durata, causa,
azioni), `guardiano.json` (stato attuale). L'ultimo riepilogo arriva anche in Optyker
(`diagLast` nello stato del PC cassa).

**Disattivare**: eliminare `Optyker RCH Guardiano.lnk` dalla cartella Esecuzione automatica
e chiudere il processo `rch-optyker-guardian.ps1`; connettore e Cloud Relay restano come prima.

**Verifiche**: `pwsh -NoProfile -File tests/rch-guardian.test.ps1` (decisioni del guardiano
con orologio virtuale), `tests/rch-cloud-worker-guardian.test.ps1`, `tests/rch-relay-updater.test.ps1`,
`node tests/rch-relay-api.test.mjs`. Processi, rete e scorciatoie Windows sono simulati: la
prova reale è il primo blocco della RCH dopo l'aggiornamento.
