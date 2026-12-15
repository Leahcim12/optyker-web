@echo off
setlocal
title Optyker - Correzione ristampa RCH
set "OVC_REPRINT_UPDATE_SELF=%~f0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "$s=[IO.File]::ReadAllText($env:OVC_REPRINT_UPDATE_SELF);$m=':: INIZIO'+' SCRIPT';$i=$s.LastIndexOf($m);if($i -lt 0){exit 1};& ([scriptblock]::Create($s.Substring($i+$m.Length)))"
echo.
pause
exit /b
:: INIZIO SCRIPT
# Aggiorna la ristampa nel connettore Optyker RCH installato su questo PC.
# Sostituisce solo le funzioni elencate qui sotto, dopo una copia di sicurezza, e riavvia il connettore.
# Se il connettore aggiornato non parte, rimette da solo la versione precedente.
# Non emette, non annulla e non stampa nessuno scontrino; non esegue chiusure.
$ErrorActionPreference='Stop'
$ReprintFunctions=[ordered]@{}
$ReprintFunctions['Request-Printer']=@'
function Request-Printer([string]$method,[string]$body='',[int]$timeoutMs=10000) {
  $req = [System.Net.HttpWebRequest]::Create($PrinterUrl)
  $req.Method = $method
  $req.AllowAutoRedirect = $false
  $req.Proxy = $null
  $req.ServicePoint.Expect100Continue = $false
  $req.KeepAlive = $false
  $req.SendChunked = $false
  $req.Timeout = $timeoutMs
  $req.ReadWriteTimeout = $timeoutMs
  if($method -eq 'POST'){
    $req.ContentType = 'application/xml'
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($body)
    $req.ContentLength = $bytes.Length
    $stream = $req.GetRequestStream()
    try {$stream.Write($bytes,0,$bytes.Length)} finally {$stream.Dispose()}
  }
  $response = $req.GetResponse()
  try {
    if([int]$response.StatusCode -ne 200){throw "Risposta HTTP RCH $([int]$response.StatusCode)."}
    $reader = New-Object System.IO.StreamReader($response.GetResponseStream())
    try {
      $buffer = New-Object char[] 4096
      $result = New-Object System.Text.StringBuilder
      while(($n = $reader.Read($buffer,0,$buffer.Length)) -gt 0){
        if($result.Length+$n -gt 1048576){throw 'Risposta RCH troppo grande.'}
        [void]$result.Append($buffer,0,$n)
      }
      return $result.ToString()
    } finally {$reader.Dispose()}
  } finally {$response.Dispose()}
}
'@
$ReprintFunctions['Send-RchCommand']=@'
function Send-RchCommand([string]$command,[int]$timeoutMs=10000) {
  return Request-Printer 'POST' (Build-RchXml $command) $timeoutMs
}
'@
$ReprintFunctions['Assert-ReprintJournal']=@'
function Assert-ReprintJournal([string]$raw,$job) {
  # OPTYKER_REPRINT_JOURNAL_V3: a day with two daily closures returns several management documents,
  # before and after the receipt. They are accepted but never used as evidence.
  $status=Parse-Rch $raw
  if(-not $status.ok -or $status.lastCmd -ne 1){throw 'Lettura documento RCH non confermata.'}
  $xml=Read-SafeXml $raw;$nodes=$xml.SelectNodes('/Service/EJ')
  if($nodes.Count -ne 1){throw 'Documento non trovato nel giornale RCH.'}
  $text=$nodes[0].InnerText.Replace("`r",'')
  # The range may select ONE commercial document only: the chosen receipt.
  $numbers=[regex]::Matches($text,'(?m)^[ \t]*DOCUMENTO(?:[ \t]+COMMERCIALE)?[ \t]+N[.\u00b0]?[ \t]*(\d{4}-\d{4})[ \t]*$')
  if($numbers.Count -ne 1 -or $numbers[0].Groups[1].Value -cne $job.document_number){throw 'Il documento nel giornale non corrisponde allo scontrino selezionato.'}
  # Isolate the receipt: from the closest title above its number to the next document title.
  $at=$numbers[0].Index;$after=$at+$numbers[0].Length;$start=0;$end=$text.Length
  $title='(?m)^[ \t]*DOCUMENTO (?:COMMERCIALE|GESTIONALE)[ \t]*$'
  $above=[regex]::Matches($text.Substring(0,$at),$title)
  if($above.Count){$start=$above[$above.Count-1].Index}
  $below=[regex]::Match($text.Substring($after),$title)
  if($below.Success){$end=$after+$below.Index}
  $head=$text.Substring($start,$at-$start);$tail=$text.Substring($after,$end-$after)
  # Value printed closest to the number: just above it, otherwise just below.
  $closest={param([string]$pattern)
    $found=[regex]::Matches($head,$pattern)
    if($found.Count){return $found[$found.Count-1].Groups[1].Value}
    return [regex]::Match($tail,$pattern).Groups[1].Value
  }
  $printed=([string](& $closest '(?m)^[ \t]*(\d{2}[-/]\d{2}[-/]\d{4})[ \t]+\d{2}:\d{2}(?::\d{2})?[ \t]*$')).Replace('/','-')
  $date=[datetime]::MinValue
  if(-not [datetime]::TryParseExact($printed,'dd-MM-yyyy',[Globalization.CultureInfo]::InvariantCulture,[Globalization.DateTimeStyles]::None,[ref]$date) -or $date.ToString('yyyy-MM-dd') -cne $job.document_date -or -not [regex]::IsMatch($head+$tail,'(?<![A-Z0-9])'+[regex]::Escape([string]$job.serial)+'(?![A-Z0-9])')){throw 'Data o matricola del documento non corrispondente.'}
  if($null -ne $job.total){
    $total=[string](& $closest '(?m)^[ \t]*TOTALE COMPLESSIVO[ \t]+(\d{1,3}(?:\.\d{3})*,\d{2}|\d+,\d{2})[ \t]*(?:EUR|\u20ac)?[ \t]*$')
    if(-not $total){throw 'Importo dello scontrino non leggibile nel giornale.'}
    $amount=[decimal]::Parse($total.Replace('.','').Replace(',','.'),[Globalization.CultureInfo]::InvariantCulture)
    if($amount -ne [decimal]$job.total){throw 'Importo dello scontrino non corrispondente.'}
  }
}
'@
$ReprintFunctions['Reprint-Receipt']=@'
function Reprint-Receipt($request) {
  Assert-WindowsFiscalPlatform
  $job=Get-ReprintJob $request
  if([string]$job.id -cne [string]$request.jobId){throw 'Operazione cloud non corrispondente alla richiesta.'}
  if($job.state -cne 'completed' -or $job.serial -cne '72IV6003831' -or [string]$job.document_number -cnotmatch '^[0-9]{4}-[0-9]{4}$'){throw 'Lo scontrino deve avere numero e data confermati.'}
  $date=[datetime]::MinValue
  if(-not [datetime]::TryParseExact([string]$job.document_date,'yyyy-MM-dd',[Globalization.CultureInfo]::InvariantCulture,[Globalization.DateTimeStyles]::None,[ref]$date) -or $date.Year -lt 2015 -or $date.Year -gt 2099 -or $date.Date -gt [datetime]::Now.Date){throw 'Data documento non valida.'}
  $parts=([string]$job.document_number).Split('-');$number=[int]$parts[1]
  if([int]$parts[0] -le 0 -or $number -le 0){throw 'Numero documento non valido.'}
  # Manuale PRINT!F v14, p24. Limit both ends to ONE document; verify the full number (including closure) before printing.
  $range='/&'+$date.ToString('ddMMyy',[Globalization.CultureInfo]::InvariantCulture)+'/['+$number+'/]'+$number
  New-Item -ItemType Directory -Force -Path $JournalRoot | Out-Null
  $lock=[IO.File]::Open((Join-Path $JournalRoot 'printer.lock'),[IO.FileMode]::OpenOrCreate,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None)
  $printStarted=$false
  try {
    Assert-IdleRegister
    if((Read-RchValue '<</?m' 'm') -cne $job.serial){throw 'La RCH collegata non corrisponde alla matricola dello scontrino.'}
    Sync-VerifiedReprintJournal $job
    Assert-NoUncertainReceipt
    try {
      $z=Parse-Rch (Send-RchCommand '=C3')
      if(-not $z.ok -or $z.lastCmd -ne 1){throw 'Accesso al giornale RCH non confermato.'}
      Assert-ReprintJournal (Send-RchCommand ('=C452/$0'+$range) 30000) $job
      $printStarted=$true
      $ack=Parse-Rch (Send-RchCommand ('=C452/$1'+$range) 60000)
      if(-not $ack.ok -or $ack.lastCmd -ne 1){throw 'Ristampa non confermata.'}
    } finally {
      # A copy with several documents may still be printing: =C1 only selects REG and is safe to repeat.
      $reg=$null
      for($i=0;$i -lt 12 -and -not ($reg -and $reg.ok -and $reg.lastCmd -eq 1);$i++){
        if($i){Start-Sleep -Milliseconds 1500}
        try{$reg=Parse-Rch (Send-RchCommand '=C1')}catch{$reg=$null}
      }
      if(-not $reg -or -not $reg.ok -or $reg.lastCmd -ne 1){throw 'Verifica il ritorno della RCH in REG.'}
      for($i=0;$i -lt 8;$i++){
        try{Assert-IdleRegister;break}catch{if($i -eq 7){throw};Start-Sleep -Milliseconds 1000}
      }
    }
    return @{ok=$true;reprinted=$true;documentNumber=$job.document_number;documentDate=$job.document_date;emittedFiscalDocument=$false}
  } catch {
    if($printStarted){throw 'Comando di ristampa inviato, ma esito non confermato. Controlla carta, documento e ritorno in REG prima di riprovare.'}
    throw
  } finally {$lock.Dispose()}
}
'@
function Get-PatchedReprintSource([string]$source) {
  $tokens=$null;$errors=$null
  $ast=[Management.Automation.Language.Parser]::ParseInput($source,[ref]$tokens,[ref]$errors)
  if($errors.Count){throw 'Il connettore installato contiene errori di sintassi.'}
  $newline=if($source.Contains("`r`n")){"`r`n"}else{"`n"}
  $edits=@()
  foreach($name in @($ReprintFunctions.Keys)){
    $found=@($ast.FindAll({param($node) $node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -ceq $name},$true))
    if($found.Count -ne 1){throw ('Funzione '+$name+' non riconosciuta: nessun aggiornamento applicato.')}
    $edits+=[pscustomobject]@{start=$found[0].Extent.StartOffset;end=$found[0].Extent.EndOffset;text=$ReprintFunctions[$name].Replace("`r`n","`n").Replace("`n",$newline)}
  }
  $patched=$source
  foreach($edit in ($edits | Sort-Object start -Descending)){$patched=$patched.Substring(0,$edit.start)+$edit.text+$patched.Substring($edit.end)}
  if(-not $patched.Contains('reprintJournalV3=$true;')){
    if(([regex]::Matches($patched,[regex]::Escape('reprintReceipt=$true;'))).Count -ne 1){throw 'Configurazione ristampa non riconosciuta.'}
    $patched=$patched.Replace('reprintReceipt=$true;','reprintJournalV3=$true;reprintReceipt=$true;')
  }
  $errors=$null
  $null=[Management.Automation.Language.Parser]::ParseInput($patched,[ref]$tokens,[ref]$errors)
  if($errors.Count){throw 'Verifica aggiornamento fallita: nessuna modifica applicata.'}
  return $patched
}

function Restart-RchConnector([string]$target,[string]$ip) {
  Get-CimInstance Win32_Process | Where-Object {
    $_.ProcessId -ne $PID -and $_.Name -match '^(powershell|pwsh)\.exe$' -and $_.CommandLine -and $_.CommandLine.IndexOf('rch-optyker-connector.ps1',[StringComparison]::OrdinalIgnoreCase) -ge 0
  } | ForEach-Object {Stop-Process -Id $_.ProcessId -Force}
  Start-Sleep -Milliseconds 700
  Start-Process -FilePath 'powershell.exe' -ArgumentList ('-NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File "'+$target+'" -PrinterIp '+$ip+' -Port 8765') -WindowStyle Hidden
}

function Wait-RchConnector([bool]$updated) {
  for($i=0;$i -lt 40;$i++){
    Start-Sleep -Milliseconds 500
    try {
      $h=Invoke-RestMethod -Uri 'http://127.0.0.1:8765/health' -TimeoutSec 2
      if($h.ok -eq $true -and (-not $updated -or $h.capabilities.reprintJournalV3 -eq $true)){return $true}
    } catch {}
  }
  return $false
}

function Test-ReprintProbe([string]$target,[string]$ip,[string]$probe) {
  # Prova facoltativa sulla cassa: legge uno scontrino noto con le funzioni installate. Non stampa nulla.
  if($probe -notmatch '^(\d{4}-(\d{4})),(\d{4})-(\d{2})-(\d{2}),(\d+)$'){throw 'Prova richiesta non valida.'}
  $job=[pscustomobject]@{document_number=$Matches[1];document_date=($Matches[3]+'-'+$Matches[4]+'-'+$Matches[5]);serial='72IV6003831';total=[decimal]$Matches[6]}
  $number=[int]$Matches[2]
  $range='/&'+$Matches[5]+$Matches[4]+$Matches[3].Substring(2)+'/['+$number+'/]'+$number
  . $target -PrinterIp $ip -LibraryOnly
  Assert-IdleRegister
  if((Read-RchValue '<</?m' 'm') -cne $job.serial){throw 'La cassa collegata non e quella attesa.'}
  $raw=''
  try {
    $z=Parse-Rch (Send-RchCommand '=C3')
    if(-not $z.ok){throw 'La cassa non apre il giornale.'}
    $raw=Send-RchCommand ('=C452/$0'+$range) 30000
  } finally {
    $reg=$null
    for($i=0;$i -lt 12 -and -not ($reg -and $reg.ok -and $reg.lastCmd -eq 1);$i++){
      if($i){Start-Sleep -Milliseconds 1500}
      try{$reg=Parse-Rch (Send-RchCommand '=C1')}catch{$reg=$null}
    }
  }
  Assert-IdleRegister
  Write-Host (' Documenti che la cassa restituisce per '+$job.document_number+':')
  foreach($node in (Read-SafeXml $raw).SelectNodes('/Service/EJ')){
    foreach($m in [regex]::Matches($node.InnerText.Replace("`r",''),'(?m)^[ \t]*((?:DOCUMENTO|DOC\.|CHIUSURA GIORNALIERA)[^\n]*)$')){Write-Host ('  - '+($m.Groups[1].Value -replace '\s+',' ').Trim())}
  }
  Assert-ReprintJournal $raw $job
}

function Install-ReprintJournalPatch {
  $base=Join-Path ([string]$env:LOCALAPPDATA) 'OptykerRCH'
  $target=Join-Path $base 'rch-optyker-connector.ps1'
  $temp=Join-Path $base ('reprint-journal-'+[guid]::NewGuid()+'.tmp')
  $lock=$null
  try {
    Write-Host ''
    Write-Host ' Correzione del pulsante Ristampa di Optyker (giorni con due chiusure).'
    Write-Host ' Non stampa e non emette nessuno scontrino. Tieni libera la cassa per un minuto.'
    Write-Host ''
    if(-not (Test-Path -LiteralPath $target -PathType Leaf)){throw 'Apri questo file sul PC Windows collegato alla cassa.'}
    $h=Invoke-RestMethod -Uri 'http://127.0.0.1:8765/health' -TimeoutSec 5
    if($h.ok -ne $true -or $h.capabilities.reprintReceipt -ne $true){throw 'Avvia il connettore Optyker RCH prima di aggiornare.'}
    $address=$null
    if(-not [Net.IPAddress]::TryParse([string]$h.printer,[ref]$address) -or $address.AddressFamily -ne [Net.Sockets.AddressFamily]::InterNetwork){throw 'Indirizzo della RCH non valido.'}
    $ip=$address.ToString()
    $journal=Join-Path $base 'receipts'
    if(-not (Test-Path -LiteralPath $journal -PathType Container)){throw 'Archivio locale RCH non trovato.'}
    # Il blocco esclusivo della stampante impedisce emissioni e ristampe durante l'aggiornamento.
    $lock=[IO.File]::Open((Join-Path $journal 'printer.lock'),[IO.FileMode]::OpenOrCreate,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None)
    $status=Invoke-RestMethod -Uri 'http://127.0.0.1:8765/status' -TimeoutSec 12
    if($status.ok -ne $true -or [string]$status.mode -notmatch '^REG(?:\s*\(OP\s*\d+\))?$' -or [string]$status.idleState -cne '0'){throw 'La RCH deve essere pronta in REG, con tutti i documenti chiusi.'}
    foreach($field in @('busy','errorCode','printerError','paperEnd','coverOpen')){
      if($null -eq $status.$field -or [int]$status.$field -ne 0){throw 'La RCH segnala un errore: completa la verifica prima di aggiornare.'}
    }
    $source=[IO.File]::ReadAllText($target)
    $patched=Get-PatchedReprintSource $source
    if($patched -ceq $source -and $h.capabilities.reprintJournalV3 -eq $true){
      Write-Host ' Correzione gia installata.' -ForegroundColor Green
    } else {
      [IO.File]::WriteAllText($temp,$patched,(New-Object Text.UTF8Encoding($true)))
      $backup=$target+'.prima-ristampa-chiusure-'+(Get-Date -Format 'yyyyMMddHHmmss')+'-'+[guid]::NewGuid().ToString('N')
      [IO.File]::Replace($temp,$target,$backup)
      Restart-RchConnector $target $ip
      if(-not (Wait-RchConnector $true)){
        [IO.File]::Copy($backup,$target,$true)
        Restart-RchConnector $target $ip
        if(Wait-RchConnector $false){throw 'La versione aggiornata non si e avviata: ho rimesso quella di prima, che funziona.'}
        throw 'Ho rimesso la versione di prima. Riavvia il PC per far ripartire il collegamento con la cassa.'
      }
      Write-Host ' CORREZIONE INSTALLATA E ATTIVA.' -ForegroundColor Green
    }
    if($env:OPTYKER_REPRINT_PROBE){
      Test-ReprintProbe $target $ip $env:OPTYKER_REPRINT_PROBE
      Write-Host ' PROVA SUPERATA: il pulsante Ristampa riconosce lo scontrino. Nulla e stato stampato.' -ForegroundColor Green
    }
  } catch {
    Write-Host (' ERRORE: '+$_.Exception.Message) -ForegroundColor Red
    throw
  } finally {
    if($lock){$lock.Dispose()}
    if(Test-Path -LiteralPath $temp){Remove-Item -LiteralPath $temp -Force -ErrorAction SilentlyContinue}
  }
}
if($env:OPTYKER_REPRINT_PATCH_LIBRARY_ONLY -ne '1'){Install-ReprintJournalPatch}
