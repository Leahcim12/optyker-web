param(
  [string]$PrinterIp='192.168.1.10',
  [int]$Port=8765,
  [switch]$NoPause,
  [switch]$LibraryOnly
)

$ErrorActionPreference='Stop'
trap {
  $m=if($_.Exception -and $_.Exception.Message){$_.Exception.Message}else{[string]$_}
  Write-Host ''
  Write-Host 'ERRORE AGGIORNAMENTO COLLEGAMENTO RCH' -ForegroundColor Red
  Write-Host $m -ForegroundColor Red
  Write-Host ''
  Write-Host 'Il connettore fiscale NON e stato modificato. Nessuna chiusura e nessuno scontrino sono stati eseguiti.' -ForegroundColor Yellow
  if(-not $NoPause){$null=Read-Host 'Premi INVIO per chiudere'}
  exit 1
}

# OPTYKER_RCH_GUARDIAN_UPDATER_20261218
# Aggiorna SOLO il Cloud Relay (2.4) e installa il Guardiano RCH. Il connettore fiscale non viene toccato.
$base=if($env:LOCALAPPDATA){Join-Path $env:LOCALAPPDATA 'OptykerRCH'}else{Join-Path ([System.IO.Path]::GetTempPath()) 'OptykerRCH'}
$worker=Join-Path $base 'rch-optyker-cloud-worker.ps1'
$guardian=Join-Path $base 'rch-optyker-guardian.ps1'
$config=Join-Path $base 'cloud-relay.json'
$connector=Join-Path $base 'rch-optyker-connector.ps1'
$workerCandidate=Join-Path $base 'rch-optyker-cloud-worker.download.ps1'
$guardianCandidate=Join-Path $base 'rch-optyker-guardian.download.ps1'
$sourceRoot='https://raw.githubusercontent.com/Leahcim12/optyker-web/main/rch-connector'
$powerShell=if($env:WINDIR){Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe'}else{'powershell.exe'}

function Test-OptykerScript([string]$path,[string[]]$required,[string[]]$forbidden){
  $tokens=$null;$errors=$null
  [void][System.Management.Automation.Language.Parser]::ParseFile($path,[ref]$tokens,[ref]$errors)
  if($errors.Count -gt 0){return $false}
  $text=[System.IO.File]::ReadAllText($path)
  foreach($r in $required){if(-not $text.Contains($r)){return $false}}
  foreach($f in $forbidden){if($text.Contains($f)){return $false}}
  return $true
}
function Get-GuardianStartupPlan([string]$Base,[string]$StartupFolder,[string]$PowerShellPath,[string]$PrinterIp,[int]$Port){
  $ip=$null
  if(-not [System.Net.IPAddress]::TryParse($PrinterIp,[ref]$ip) -or $ip.AddressFamily -ne [System.Net.Sockets.AddressFamily]::InterNetwork){throw 'Indirizzo IPv4 del registratore non valido.'}
  if($Port -lt 1024 -or $Port -gt 65535){throw 'Porta locale non valida.'}
  foreach($path in @($Base,$StartupFolder,$PowerShellPath)){
    if([string]::IsNullOrWhiteSpace($path) -or $path -match '["\r\n]'){throw 'Percorso di avvio non valido.'}
  }
  $script=Join-Path $Base 'rch-optyker-guardian.ps1'
  return [pscustomobject]@{
    Script=$script;Link=(Join-Path $StartupFolder 'Optyker RCH Guardiano.lnk');Target=$PowerShellPath
    Arguments=('-NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File "{0}" -PrinterIp {1} -Port {2}' -f $script,$ip.ToString(),$Port)
    WorkingDirectory=$Base
  }
}
function New-GuardianShortcutShell { return New-Object -ComObject WScript.Shell }
function Set-GuardianAutostart($plan){
  New-Item -ItemType Directory -Force -Path ([System.IO.Path]::GetDirectoryName($plan.Link)) | Out-Null
  $shell=New-GuardianShortcutShell
  $shortcut=$shell.CreateShortcut($plan.Link)
  $shortcut.TargetPath=$plan.Target;$shortcut.Arguments=$plan.Arguments;$shortcut.WorkingDirectory=$plan.WorkingDirectory;$shortcut.WindowStyle=7
  $shortcut.Description='Guardiano Optyker RCH - tiene sempre attivo il collegamento con la RCH'
  $shortcut.Save()
  $check=$shell.CreateShortcut($plan.Link)
  if(-not (Test-Path -LiteralPath $plan.Link) -or $check.TargetPath -ine $plan.Target -or $check.Arguments -cne $plan.Arguments){throw 'Impossibile verificare il collegamento di avvio del guardiano.'}
}
function Get-OptykerProcessIds([string]$scriptName){
  return @(Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" -ErrorAction SilentlyContinue | Where-Object {$_.CommandLine -like ('*'+$scriptName+'*') -and $_.ProcessId -ne $PID} | ForEach-Object {[int]$_.ProcessId})
}
if($LibraryOnly){return}

if(-not (Test-Path -LiteralPath $connector -PathType Leaf)){throw 'Connettore fiscale Optyker non trovato. Usa prima l installazione completa.'}
if(-not (Test-Path -LiteralPath $config -PathType Leaf)){throw 'Cloud Relay non ancora associato a questo PC. Usa prima l installazione completa.'}

Write-Host ''
Write-Host 'Optyker RCH - aggiornamento Cloud Relay 2.4 e Guardiano RCH' -ForegroundColor Cyan
Write-Host 'Il connettore fiscale e la RCH non verranno modificati durante l aggiornamento.' -ForegroundColor DarkGray
Write-Host 'Download dei componenti...'

[Net.ServicePointManager]::SecurityProtocol=[Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
$stamp=[DateTime]::UtcNow.ToString('yyyyMMddHHmmss')
Invoke-WebRequest -UseBasicParsing -Uri ($sourceRoot+'/rch-optyker-cloud-worker.ps1?v='+$stamp) -OutFile $workerCandidate -TimeoutSec 60
Invoke-WebRequest -UseBasicParsing -Uri ($sourceRoot+'/rch-optyker-guardian.ps1?v='+$stamp) -OutFile $guardianCandidate -TimeoutSec 60

$workerOk=Test-OptykerScript $workerCandidate @('2.2-daily-closure','Close-DailyManual',"'=C10'",'Restore-RegManual','OPTYKER_RCH_WORKER_HEARTBEAT') @()
$guardianOk=Test-OptykerScript $guardianCandidate @('OPTYKER_RCH_GUARDIAN_20261218','Restart-Connector','Open-PrinterLockNoWait') @('service.cgi')
if(-not $workerOk -or -not $guardianOk){
  Remove-Item -LiteralPath $workerCandidate,$guardianCandidate -Force -ErrorAction SilentlyContinue
  throw 'Componenti scaricati non validi. Nessuna modifica applicata.'
}
$text=[System.IO.File]::ReadAllText($workerCandidate)
$revision=if($text -match "\`$WorkerRevision='([^']+)'"){$Matches[1]}else{'?'}
Write-Host ('Componenti verificati. Cloud Relay revisione '+$revision+', Guardiano RCH.') -ForegroundColor Green

if(Test-Path -LiteralPath $worker -PathType Leaf){Copy-Item -LiteralPath $worker -Destination ($worker+'.previous') -Force}
if(Test-Path -LiteralPath $guardian -PathType Leaf){Copy-Item -LiteralPath $guardian -Destination ($guardian+'.previous') -Force}

# Mai durante una stampa o una chiusura: si aspetta il blocco della stampante (fino a 3 minuti).
$journal=Join-Path $base 'receipts'
New-Item -ItemType Directory -Force -Path $journal | Out-Null
$lock=$null
for($i=0;$i -lt 90 -and $null -eq $lock;$i++){
  try{$lock=[System.IO.File]::Open((Join-Path $journal 'printer.lock'),[System.IO.FileMode]::OpenOrCreate,[System.IO.FileAccess]::ReadWrite,[System.IO.FileShare]::None)}
  catch{if($i -eq 0){Write-Host 'Stampa o chiusura RCH in corso: attendo che finisca...' -ForegroundColor Yellow};Start-Sleep -Seconds 2}
}
if($null -eq $lock){
  Remove-Item -LiteralPath $workerCandidate,$guardianCandidate -Force -ErrorAction SilentlyContinue
  throw 'La RCH e occupata da una stampa o da una chiusura. Riprova tra qualche minuto: nessuna modifica applicata.'
}
try{
  # Ferma SOLO Cloud Relay e un eventuale guardiano precedente. Il connettore fiscale resta in funzione.
  foreach($id in @(Get-OptykerProcessIds 'rch-optyker-guardian.ps1') + @(Get-OptykerProcessIds 'rch-optyker-cloud-worker.ps1')){
    Stop-Process -Id $id -Force -ErrorAction SilentlyContinue
  }
  Start-Sleep -Seconds 1
  Move-Item -LiteralPath $workerCandidate -Destination $worker -Force
  Move-Item -LiteralPath $guardianCandidate -Destination $guardian -Force

  $plan=Get-GuardianStartupPlan $base ([Environment]::GetFolderPath('Startup')) $powerShell $PrinterIp $Port
  Set-GuardianAutostart $plan
  Write-Host 'Avvio automatico del guardiano configurato (Optyker RCH Guardiano).' -ForegroundColor Green

  $workerArgs=('-NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File "{0}" -PrinterIp {1} -Port {2}' -f $worker,$PrinterIp,$Port)
  Start-Process -FilePath $powerShell -ArgumentList $workerArgs -WorkingDirectory $base -WindowStyle Hidden
  Start-Process -FilePath $plan.Target -ArgumentList $plan.Arguments -WorkingDirectory $base -WindowStyle Hidden
} finally {$lock.Dispose()}

$statePath=Join-Path $base 'guardiano.json'
$guardianSeen=$false
for($i=0;$i -lt 20;$i++){
  Start-Sleep -Seconds 1
  if((Test-Path -LiteralPath $statePath) -and ((Get-Item -LiteralPath $statePath).LastWriteTimeUtc -gt [DateTime]::UtcNow.AddSeconds(-30))){$guardianSeen=$true;break}
}
if(@(Get-OptykerProcessIds 'rch-optyker-cloud-worker.ps1').Count -lt 1){throw 'Il Cloud Relay aggiornato non risulta avviato. La copia precedente e disponibile come .previous.'}
if(-not $guardianSeen -and @(Get-OptykerProcessIds 'rch-optyker-guardian.ps1').Count -lt 1){throw 'Il guardiano non risulta avviato. Riavvia il PC: partira da solo all accesso.'}

Write-Host ''
Write-Host 'AGGIORNAMENTO COMPLETATO.' -ForegroundColor Green
Write-Host ('Cloud Relay: revisione '+$revision) -ForegroundColor Green
Write-Host 'Guardiano RCH: attivo, controlla il collegamento ogni 15 secondi e parte da solo ad ogni accesso a Windows.' -ForegroundColor Green
Write-Host 'Se la RCH smette di rispondere, il PC riapre il collegamento da solo; se serve, Optyker ti dice di riavviare SOLO la RCH.' -ForegroundColor Cyan
Write-Host 'Il connettore fiscale NON e stato toccato. Nessuna chiusura e nessuno scontrino sono stati eseguiti.' -ForegroundColor DarkGray
if(-not $NoPause){$null=Read-Host 'Premi INVIO per terminare'}
