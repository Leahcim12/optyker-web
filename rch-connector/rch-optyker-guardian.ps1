param(
  [string]$PrinterIp='192.168.1.10',
  [int]$Port=8765,
  [switch]$LibraryOnly,
  [switch]$Once
)

$ErrorActionPreference='Stop'
# OPTYKER_RCH_GUARDIAN_20261218
# Guardiano del collegamento Optyker <-> RCH sul PC cassa.
# - Tiene vivi il connettore locale (127.0.0.1:8765) e il Cloud Relay: se uno manca o si blocca lo riavvia.
# - Se la RCH smette di rispondere al connettore, riavvia prima il connettore e poi il Cloud Relay
#   (liberano le connessioni rimaste appese) e, se non basta, dice in Optyker cosa fare.
# - Non invia MAI comandi alla RCH: niente scontrini, chiusure o cambi di modalita.
#   Verso la RCH apre solo una connessione TCP di prova sulla porta 80 e legge la tabella ARP di Windows.
# - Non riavvia mai il connettore mentre una stampa o una chiusura tiene il blocco della stampante
#   o mentre il giornale locale ha un'emissione appena iniziata.
$GuardianVersion='1.0-guardiano'
$Base=if($env:LOCALAPPDATA){Join-Path $env:LOCALAPPDATA 'OptykerRCH'}else{Join-Path ([System.IO.Path]::GetTempPath()) 'OptykerRCH'}
$ConnectorPath=Join-Path $Base 'rch-optyker-connector.ps1'
$WorkerPath=Join-Path $Base 'rch-optyker-cloud-worker.ps1'
$RelayConfigPath=Join-Path $Base 'cloud-relay.json'
$StatePath=Join-Path $Base 'guardiano.json'
$LogPath=Join-Path $Base 'guardiano.log'
$IncidentLogPath=Join-Path $Base 'guardiano-incidenti.log'
$HeartbeatPath=Join-Path $Base 'worker-heartbeat.json'
$JournalRoot=Join-Path $Base 'receipts'
$LocalOrigin='https://optyker.it'
$PowerShellExe=if($env:WINDIR){Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe'}else{'powershell.exe'}

$printerAddress=$null
if(-not [System.Net.IPAddress]::TryParse($PrinterIp,[ref]$printerAddress) -or $printerAddress.AddressFamily -ne [System.Net.Sockets.AddressFamily]::InterNetwork){throw 'Indirizzo IPv4 del registratore non valido.'}
$PrinterIp=$printerAddress.ToString()
if($Port -lt 1024 -or $Port -gt 65535){throw 'Porta locale non valida.'}

# Tempi (secondi).
$CycleSeconds=15
$StartupGraceSeconds=60          # all'accesso a Windows i tre processi partono insieme
$ConnectorUnresponsiveSeconds=60 # /health senza risposta prima del riavvio
$WorkerHeartbeatSeconds=120      # Cloud Relay fermo prima del riavvio
$WorkerBusyExtraSeconds=60       # margine oltre la durata dichiarata di un comando
$RchFirstActionSeconds=60        # RCH senza risposta: primo riavvio del connettore
$RchWorkerActionSeconds=150      # poi riavvio del Cloud Relay
$RchErrorActionSeconds=300       # RCH che risponde con errore: un solo tentativo di riavvio
$RestartSpacingSeconds=180       # mai due riavvii dello stesso processo in meno di 3 minuti
$MaxConnectorRestartsPerHour=10
$TcpProbeSeconds=30
$PeriodicRetrySeconds=600
$ActiveWriteMinutes=10

$script:G=$null

function Get-GuardianNow { return [DateTime]::UtcNow }
function Format-UtcIso([DateTime]$value){ return $value.ToUniversalTime().ToString('o') }
function ConvertTo-UtcDate($value){
  # PowerShell 7 converte da solo le date ISO del JSON, Windows PowerShell 5.1 no.
  if($null -eq $value){return $null}
  if($value -is [DateTime]){return $value.ToUniversalTime()}
  $text=[string]$value
  if(-not $text){return $null}
  $parsed=[DateTime]::MinValue
  if([DateTime]::TryParse($text,[Globalization.CultureInfo]::InvariantCulture,[Globalization.DateTimeStyles]::RoundtripKind,[ref]$parsed)){return $parsed.ToUniversalTime()}
  return $null
}
function Format-LocalTime([DateTime]$utc){ return $utc.ToLocalTime().ToString('HH:mm',[Globalization.CultureInfo]::InvariantCulture) }

function Write-GuardianLog([string]$message){
  try{
    New-Item -ItemType Directory -Force -Path $Base | Out-Null
    if(Test-Path -LiteralPath $LogPath -PathType Leaf){
      $f=Get-Item -LiteralPath $LogPath -ErrorAction SilentlyContinue
      if($f -and $f.Length -gt 262144){Move-Item -LiteralPath $LogPath -Destination ($LogPath+'.previous') -Force}
    }
    Add-Content -LiteralPath $LogPath -Value ((Get-Date).ToString('o')+' '+$message) -Encoding UTF8
  }catch{}
}
function Write-IncidentLog([string]$message){
  try{
    New-Item -ItemType Directory -Force -Path $Base | Out-Null
    if(Test-Path -LiteralPath $IncidentLogPath -PathType Leaf){
      $f=Get-Item -LiteralPath $IncidentLogPath -ErrorAction SilentlyContinue
      if($f -and $f.Length -gt 262144){Move-Item -LiteralPath $IncidentLogPath -Destination ($IncidentLogPath+'.previous') -Force}
    }
    Add-Content -LiteralPath $IncidentLogPath -Value $message -Encoding UTF8
  }catch{}
}

function Read-JsonFile([string]$path){
  if(-not (Test-Path -LiteralPath $path -PathType Leaf)){return $null}
  try{return (Get-Content -LiteralPath $path -Raw -Encoding UTF8 | ConvertFrom-Json)}catch{return $null}
}
function Write-JsonFile([string]$path,$value){
  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $path) | Out-Null
  $json=ConvertTo-Json -InputObject $value -Depth 8 -Compress
  $tmp=$path+'.tmp'
  [System.IO.File]::WriteAllText($tmp,$json,(New-Object System.Text.UTF8Encoding($false)))
  try{Move-Item -LiteralPath $tmp -Destination $path -Force}
  catch{[System.IO.File]::WriteAllText($path,$json,(New-Object System.Text.UTF8Encoding($false)));Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue}
}

# --- Confini con Windows (sostituiti nei test) ---------------------------------------
$script:ProcessSnapshot=@();$script:ProcessSnapshotAt=[DateTime]::MinValue
function Get-OptykerProcesses([string]$scriptName){
  # Una sola lettura dei processi per giro (la lista vale 3 secondi, si azzera ad ogni avvio o arresto).
  if(([DateTime]::UtcNow-$script:ProcessSnapshotAt).TotalSeconds -gt 3){
    $script:ProcessSnapshot=@(Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" -OperationTimeoutSec 15 -ErrorAction SilentlyContinue)
    $script:ProcessSnapshotAt=[DateTime]::UtcNow
  }
  $list=New-Object 'System.Collections.Generic.List[object]'
  foreach($p in $script:ProcessSnapshot){
    if($p.ProcessId -eq $PID -or -not $p.CommandLine){continue}
    if($p.CommandLine -like ('*'+$scriptName+'*')){$list.Add([pscustomobject]@{Id=[int]$p.ProcessId;CommandLine=[string]$p.CommandLine;Created=$p.CreationDate})}
  }
  # Elements, not one array: callers count them with @(...), and an empty list must count zero.
  return $list.ToArray()
}
function Stop-OptykerProcess([int]$id){
  $script:ProcessSnapshotAt=[DateTime]::MinValue
  try{Stop-Process -Id $id -Force -ErrorAction Stop}catch{}
}
function Start-OptykerComponent([string]$path){
  $script:ProcessSnapshotAt=[DateTime]::MinValue
  $arguments=('-NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File "{0}" -PrinterIp {1} -Port {2}' -f $path,$PrinterIp,$Port)
  Start-Process -FilePath $PowerShellExe -ArgumentList $arguments -WorkingDirectory $Base -WindowStyle Hidden | Out-Null
}
function Wait-Seconds([int]$seconds){ Start-Sleep -Seconds $seconds }
function Test-ConnectorHealth {
  $req=[System.Net.HttpWebRequest]::Create("http://127.0.0.1:$Port/health")
  $req.Method='GET';$req.Proxy=$null;$req.KeepAlive=$false;$req.AllowAutoRedirect=$false
  $req.Timeout=5000;$req.ReadWriteTimeout=5000
  $req.Headers.Add('Origin',$LocalOrigin)
  $response=$null
  try{
    $response=$req.GetResponse()
    $reader=New-Object System.IO.StreamReader($response.GetResponseStream())
    try{$text=$reader.ReadToEnd()}finally{$reader.Dispose()}
    $h=$text | ConvertFrom-Json
    return ($h.ok -eq $true -and [string]$h.connector -eq 'Optyker RCH')
  }catch{
    # Windows PowerShell avvolge le eccezioni .NET: la risposta d'errore sta nell'eccezione interna.
    $ex=$_.Exception
    while($ex){if($ex -is [System.Net.WebException] -and $ex.Response){try{$ex.Response.Close()}catch{}};$ex=$ex.InnerException}
    return $false
  }finally{if($response){$response.Close()}}
}
function Test-RchTcp {
  # Solo apertura e chiusura di una connessione TCP: nessun dato viene inviato alla RCH.
  $client=New-Object System.Net.Sockets.TcpClient
  try{
    $async=$client.BeginConnect($PrinterIp,80,$null,$null)
    if(-not $async.AsyncWaitHandle.WaitOne(3000)){return $false}
    try{$client.EndConnect($async)}catch{return $false}
    return $client.Connected
  }catch{return $false}
  finally{try{$client.Close()}catch{}}
}
function Get-RchMac {
  try{
    $n=@(Get-NetNeighbor -IPAddress $PrinterIp -ErrorAction Stop | Where-Object {$_.LinkLayerAddress -and $_.LinkLayerAddress -notmatch '^(00-){5}00$'})
    if($n.Count -gt 0){return ([string]$n[0].LinkLayerAddress).ToUpperInvariant()}
  }catch{}
  try{
    $pattern='^\s*'+[regex]::Escape($PrinterIp)+'\s+([0-9a-fA-F]{2}(?:-[0-9a-fA-F]{2}){5})\s'
    foreach($line in @(& arp.exe -a $PrinterIp 2>$null)){
      if([string]$line -match $pattern){$mac=$Matches[1].ToUpperInvariant();if($mac -ne '00-00-00-00-00-00' -and $mac -ne 'FF-FF-FF-FF-FF-FF'){return $mac}}
    }
  }catch{}
  return ''
}
# -------------------------------------------------------------------------------------

function Open-PrinterLockNoWait {
  # Lo stesso blocco esclusivo usato dal connettore durante ogni emissione e dal Cloud Relay
  # durante chiusure e ritorni in REG. Se e occupato, una stampa e in corso: non si tocca nulla.
  try{
    New-Item -ItemType Directory -Force -Path $JournalRoot | Out-Null
    return [System.IO.File]::Open((Join-Path $JournalRoot 'printer.lock'),[System.IO.FileMode]::OpenOrCreate,[System.IO.FileAccess]::ReadWrite,[System.IO.FileShare]::None)
  }catch{return $null}
}
function Test-ActiveFiscalWrite([DateTime]$now){
  if(-not (Test-Path -LiteralPath $JournalRoot)){return $false}
  foreach($f in @(Get-ChildItem -LiteralPath $JournalRoot -Filter '*.json' -ErrorAction SilentlyContinue)){
    if(($now-$f.LastWriteTimeUtc).TotalMinutes -gt $ActiveWriteMinutes){continue}
    try{
      $j=Get-Content -LiteralPath $f.FullName -Raw | ConvertFrom-Json
      if([string]$j.state -in @('claiming','sending')){return $true}
    }catch{return $true}
  }
  return $false
}

function New-GuardianState([DateTime]$now){
  $saved=Read-JsonFile $StatePath
  return @{
    startedAt=$now; lastCycle=$now; graceUntil=$now.AddSeconds($StartupGraceSeconds)
    connectorFailSince=$null; connectorMissingSince=$null; workerMissingSince=$null; workerLocalFailSince=$null
    lastConnectorRestart=[DateTime]::MinValue; connectorRestarts=(New-Object 'System.Collections.Generic.List[DateTime]')
    lastWorkerRestart=[DateTime]::MinValue; lastWorkerStart=$now
    incident=$null; lastTcpProbe=[DateTime]::MinValue; lastMacRead=[DateTime]::MinValue
    rchMac=if($saved -and $saved.rchMac){[string]$saved.rchMac}else{''}
    lastIncident=if($saved -and $saved.lastIncident){[string]$saved.lastIncident}else{''}
    diag=@{code='ok';text='';since=''}
    actions=(New-Object 'System.Collections.Generic.List[string]')
    notes=@{}
  }
}

function Add-GuardianAction([string]$text){
  $now=Get-GuardianNow
  $line=(Format-LocalTime $now)+' '+$text
  $script:G.actions.Add($line)
  while($script:G.actions.Count -gt 8){$script:G.actions.RemoveAt(0)}
  if($script:G.incident){$script:G.incident.actions.Add($line)}
  Write-GuardianLog $text
}
function Write-GuardianNote([string]$key,[string]$text){
  # Evita di scrivere la stessa nota ad ogni giro.
  if($script:G.notes[$key] -ceq $text){return}
  $script:G.notes[$key]=$text
  Write-GuardianLog $text
}

function Restart-Connector([string]$reason,[bool]$kill){
  $now=Get-GuardianNow
  if(-not (Test-Path -LiteralPath $ConnectorPath -PathType Leaf)){Write-GuardianNote 'connector-missing-file' 'connettore non installato: nessun riavvio';return $false}
  # Avviare un connettore assente: al massimo una volta al minuto. Riavviarne uno vivo: ogni 3 minuti.
  $spacing=if($kill){$RestartSpacingSeconds}else{60}
  if(($now-$script:G.lastConnectorRestart).TotalSeconds -lt $spacing){return $false}
  $recent=@($script:G.connectorRestarts | Where-Object {($now-$_).TotalMinutes -lt 60})
  if($recent.Count -ge $MaxConnectorRestartsPerHour){Write-GuardianNote 'connector-limit' 'limite di riavvii del connettore raggiunto in questa ora';return $false}
  $lock=Open-PrinterLockNoWait
  if($null -eq $lock){Write-GuardianNote 'connector-lock' ('riavvio connettore rinviato: stampante occupata ('+$reason+')');return $false}
  try{
    # Un connettore vivo non si interrompe se il giornale ha un'emissione appena iniziata.
    # Se invece il processo non c'e, avviarlo non interrompe nulla.
    if($kill -and (Test-ActiveFiscalWrite $now)){Write-GuardianNote 'connector-write' ('riavvio connettore rinviato: emissione appena iniziata ('+$reason+')');return $false}
    if($kill){foreach($p in @(Get-OptykerProcesses 'rch-optyker-connector.ps1')){Stop-OptykerProcess $p.Id}}
    Start-OptykerComponent $ConnectorPath
    $script:G.lastConnectorRestart=$now
    $script:G.connectorRestarts.Add($now)
    $script:G.connectorFailSince=$null
    # Il blocco resta preso finche il nuovo connettore risponde: nessuna emissione puo partire a meta.
    for($i=0;$i -lt 20;$i++){if(Test-ConnectorHealth){break};Wait-Seconds 1}
    Add-GuardianAction ($(if($kill){'connettore riavviato'}else{'connettore avviato'})+' ('+$reason+')')
    return $true
  } finally {$lock.Dispose()}
}

function Restart-Worker([string]$reason,[bool]$kill){
  $now=Get-GuardianNow
  if(-not (Test-Path -LiteralPath $WorkerPath -PathType Leaf)){return $false}
  if(-not (Test-Path -LiteralPath $RelayConfigPath -PathType Leaf)){Write-GuardianNote 'worker-config' 'Cloud Relay non associato: nessun avvio';return $false}
  $spacing=if($kill){$RestartSpacingSeconds}else{60}
  if(($now-$script:G.lastWorkerRestart).TotalSeconds -lt $spacing){return $false}
  if($kill){
    # Durante una chiusura o un ritorno in REG il Cloud Relay tiene il blocco della stampante.
    $lock=Open-PrinterLockNoWait
    if($null -eq $lock){Write-GuardianNote 'worker-lock' ('riavvio Cloud Relay rinviato: stampante occupata ('+$reason+')');return $false}
    try{foreach($p in @(Get-OptykerProcesses 'rch-optyker-cloud-worker.ps1')){Stop-OptykerProcess $p.Id}}
    finally{$lock.Dispose()}
  }
  Start-OptykerComponent $WorkerPath
  $script:G.lastWorkerRestart=$now
  $script:G.lastWorkerStart=$now
  Add-GuardianAction ($(if($kill){'Cloud Relay riavviato'}else{'Cloud Relay avviato'})+' ('+$reason+')')
  return $true
}

function Get-StatusKind($s){
  if($null -eq $s){return 'none'}
  $err=[string]$s.error
  if($err.StartsWith('Connettore locale')){return 'connector'}
  $mode=([string]$s.mode).Trim()
  if($s.ok -eq $true){
    if($mode -match '^REG(?:\s*\(OP\s*\d+\))?$'){return 'ok'}
    if($mode -ceq 'Z'){return 'z'}
    if($mode){return 'mode'}
    return 'ok'
  }
  if($s.rchResponse -eq $true -or $err.StartsWith('RCH:')){return 'rcherror'}
  return 'transport'
}
function Get-RchErrorText($s){
  if([int]$s.paperEnd -gt 0){return 'La RCH segnala carta finita: cambia il rotolo.'}
  if([int]$s.coverOpen -gt 0){return 'Il coperchio della RCH è aperto: chiudilo bene.'}
  if([int]$s.printerError -gt 0){return 'La RCH segnala un errore di stampa: controlla carta e taglierina.'}
  if([int]$s.busy -gt 0){return 'La RCH risulta occupata: controlla che sul display non sia aperto un menu o uno scontrino.'}
  if([int]$s.errorCode -gt 0){return ('La RCH rifiuta i comandi (codice '+[int]$s.errorCode+'): guarda il display; se non si sblocca, spegni e riaccendi solo la RCH.')}
  return 'La RCH risponde con un errore: guarda il display della RCH.'
}
function Set-Diag([string]$code,[string]$text){
  if($script:G.diag.code -ceq $code -and $script:G.diag.text -ceq $text){return}
  $since=if($script:G.diag.code -ceq $code -and $script:G.diag.since){$script:G.diag.since}else{Format-UtcIso (Get-GuardianNow)}
  $script:G.diag=@{code=$code;text=$text;since=$since}
  if($code -ne 'ok'){Write-GuardianLog ('stato '+$code+': '+$text)}
}

function Open-Incident([string]$kind,[DateTime]$now){
  $script:G.incident=@{
    kind=$kind;since=$now;actions=(New-Object 'System.Collections.Generic.List[string]')
    tcpOk=$null;tcpDownSeen=$false;tcpBackAt=$null;rchCameBack=$false;reopenedAt=$null;macAtStart=$script:G.rchMac;macSeen='';diagnosis='';worstDiagnosis=''
    connectorRestarted=$false;workerRestarted=$false;errorRetried=$false;lastPeriodicRetry=$now
  }
  Write-GuardianLog ('inizio problema: '+$kind)
}
function Close-Incident([DateTime]$now){
  $i=$script:G.incident;if(-not $i){return}
  $minutes=[Math]::Max(1,[int][Math]::Round(($now-$i.since).TotalMinutes))
  $label=switch($i.worstDiagnosis){'rch_unreachable'{'RCH non raggiungibile in rete'}'rch_stuck'{'RCH in rete ma senza risposta'}'rch_ip_conflict'{'possibile conflitto di indirizzo IP'}default{switch($i.kind){'transport'{'RCH senza risposta'}'rcherror'{'RCH con errore'}'mode'{'RCH fuori da REG'}default{$i.kind}}}}
  $how=if($i.rchCameBack){'tornata dopo riaccensione o ricollegamento della RCH'}elseif($i.actions.Count -gt 0){'risolto dal guardiano'}else{'risolto da solo'}
  $acts=if($i.actions.Count){' · azioni: '+(($i.actions | Select-Object -Last 4) -join ', ')}else{''}
  $summary=('{0} {1}-{2} ({3} min): {4}; {5}{6}' -f $i.since.ToLocalTime().ToString('dd/MM',[Globalization.CultureInfo]::InvariantCulture),(Format-LocalTime $i.since),(Format-LocalTime $now),$minutes,$label,$how,$acts)
  if($summary.Length -gt 290){$summary=$summary.Substring(0,290)}
  $script:G.lastIncident=$summary
  Write-IncidentLog ((Get-Date).ToString('o')+' '+$summary)
  Write-GuardianLog ('fine problema: '+$summary)
  $script:G.incident=$null
  $script:G.notes=@{}
}

function Update-RchDiagnosis([DateTime]$now){
  $i=$script:G.incident
  # Prova TCP ogni 30 secondi finche la RCH e fuori rete (per accorgersi subito quando torna),
  # ogni 2 minuti quando accetta connessioni: la RCH gestisce poche connessioni alla volta.
  $interval=if($i.tcpOk -eq $true){120}else{$TcpProbeSeconds}
  if(($now-$script:G.lastTcpProbe).TotalSeconds -ge $interval){
    $script:G.lastTcpProbe=$now
    $ok=Test-RchTcp
    if(-not $ok){$i.tcpDownSeen=$true;$i.tcpBackAt=$null}
    elseif($i.tcpDownSeen -and $null -eq $i.tcpBackAt){$i.tcpBackAt=$now;$i.rchCameBack=$true;$i.tcpDownSeen=$false;$i.lastPeriodicRetry=$now;Write-GuardianLog 'la RCH accetta di nuovo connessioni in rete'}
    $i.tcpOk=$ok
    $mac=Get-RchMac
    if($mac){$i.macSeen=$mac}
  }
  if($null -eq $i.tcpOk){return}
  $conflict=($i.macSeen -and $i.macAtStart -and $i.macSeen -ne $i.macAtStart)
  if($conflict){$i.diagnosis='rch_ip_conflict'}elseif(-not $i.tcpOk){$i.diagnosis='rch_unreachable'}else{$i.diagnosis='rch_stuck'}
  $rank=@{''=0;'rch_stuck'=1;'rch_unreachable'=2;'rch_ip_conflict'=3}
  if($rank[$i.diagnosis] -gt $rank[$i.worstDiagnosis]){$i.worstDiagnosis=$i.diagnosis}
}

function Invoke-RchIncident([string]$kind,$status,[DateTime]$now){
  if($script:G.incident -and $script:G.incident.kind -ne $kind){Close-Incident $now}
  if(-not $script:G.incident){Open-Incident $kind $now}
  $i=$script:G.incident
  $age=($now-$i.since).TotalSeconds
  if($kind -eq 'rcherror'){
    $text=Get-RchErrorText $status
    if([int]$status.paperEnd -gt 0 -or [int]$status.coverOpen -gt 0 -or $age -ge 60){Set-Diag 'rch_error' $text}
    if(-not $i.errorRetried -and $age -ge $RchErrorActionSeconds){
      $i.errorRetried=$true
      $null=Restart-Connector 'la RCH risponde con errore da 5 minuti' $true
    }
    return
  }
  if($kind -eq 'mode'){
    if($age -ge 120){Set-Diag 'rch_mode' ('La RCH è in modalità '+([string]$status.mode).Trim()+': riportala in REG dalla tastiera della RCH.')}
    return
  }
  # kind = transport: la RCH non risponde al connettore.
  if($age -lt $RchFirstActionSeconds){
    # Un singolo stato perso (RCH occupata pochi secondi) non deve far comparire avvisi.
    if($age -ge 30){Set-Diag 'recovering' 'La RCH non risponde: il PC cassa sta ripristinando il collegamento da solo, attendi un minuto.'}
    return
  }
  if(-not $i.connectorRestarted){
    if(Restart-Connector 'la RCH non risponde al connettore' $true){$i.connectorRestarted=$true;$i.lastPeriodicRetry=$now}
    Set-Diag 'recovering' 'La RCH non risponde: il PC cassa sta ripristinando il collegamento da solo, attendi un minuto.'
    return
  }
  if(-not $i.workerRestarted -and $age -ge $RchWorkerActionSeconds){
    if(Restart-Worker 'la RCH non risponde ancora' $true){$i.workerRestarted=$true}
  }
  Update-RchDiagnosis $now
  $reopening=($i.tcpBackAt -or ($i.reopenedAt -and ($now-$i.reopenedAt).TotalSeconds -lt 90))
  if($reopening){
    Set-Diag 'recovering' 'La RCH è di nuovo in rete: il collegamento si sta riaprendo da solo, attendi un minuto.'
  }elseif($i.workerRestarted -or $age -ge ($RchWorkerActionSeconds+60)){
    switch($i.diagnosis){
      'rch_ip_conflict'{Set-Diag 'rch_ip_conflict' ('Un altro apparecchio usa l''indirizzo della RCH ('+$PrinterIp+'). Spegni e riaccendi solo la RCH; poi fai riservare quell''indirizzo alla RCH nel router.')}
      'rch_unreachable'{Set-Diag 'rch_unreachable' 'La RCH non è raggiungibile in rete: controlla che sia accesa e col cavo di rete inserito, poi spegnila e riaccendila (solo la RCH, non i computer).'}
      'rch_stuck'{Set-Diag 'rch_stuck' 'La RCH è in rete ma non risponde ai comandi: spegnila e riaccendila (solo la RCH, non i computer). Il collegamento ripartirà da solo.'}
      default{Set-Diag 'recovering' 'La RCH non risponde: il PC cassa sta ripristinando il collegamento da solo, attendi un minuto.'}
    }
  }
  # La RCH e tornata raggiungibile (riaccesa o ricollegata) ma il connettore non riparte: lo si riavvia.
  if($i.tcpBackAt -and ($now-$i.tcpBackAt).TotalSeconds -ge 30){
    if(Restart-Connector 'RCH di nuovo in rete, collegamento da riaprire' $true){$i.tcpBackAt=$null;$i.reopenedAt=$now;$i.lastPeriodicRetry=$now}
    return
  }
  # Ogni 10 minuti, se la RCH accetta connessioni, un nuovo tentativo.
  if($i.tcpOk -eq $true -and ($now-$i.lastPeriodicRetry).TotalSeconds -ge $PeriodicRetrySeconds){
    $i.lastPeriodicRetry=$now
    $null=Restart-Connector 'tentativo periodico' $true
  }
}

function Test-WorkerSupportsHeartbeat {
  if(-not (Test-Path -LiteralPath $WorkerPath -PathType Leaf)){return $false}
  try{return ([System.IO.File]::ReadAllText($WorkerPath)).Contains('OPTYKER_RCH_WORKER_HEARTBEAT')}catch{return $false}
}

function Save-GuardianState([DateTime]$now){
  $state=[ordered]@{
    version=$GuardianVersion;pid=$PID;at=(Format-UtcIso $now);printer=$PrinterIp
    diag=[ordered]@{code=[string]$script:G.diag.code;text=[string]$script:G.diag.text;since=[string]$script:G.diag.since}
    incidentSince=if($script:G.incident){Format-UtcIso $script:G.incident.since}else{''}
    rchMac=[string]$script:G.rchMac;lastIncident=[string]$script:G.lastIncident
    actions=$script:G.actions.ToArray()
  }
  try{Write-JsonFile $StatePath $state}catch{Write-GuardianNote 'state-write' ('stato non salvato: '+$_.Exception.Message)}
}

function Invoke-GuardianCycle {
  $now=Get-GuardianNow
  if($null -eq $script:G){$script:G=New-GuardianState $now}
  $G=$script:G
  # Ritorno da sospensione o ibernazione: si riparte con un periodo di tolleranza.
  if(($now-$G.lastCycle).TotalSeconds -gt 90){
    $G.graceUntil=$now.AddSeconds($StartupGraceSeconds);$G.connectorFailSince=$null;$G.connectorMissingSince=$null;$G.workerMissingSince=$null
    if($G.incident){$G.incident.since=$now;$G.incident.lastPeriodicRetry=$now}
    Write-GuardianLog 'ripresa dopo una pausa del PC'
  }
  $G.lastCycle=$now
  $inGrace=($now -lt $G.graceUntil)

  # 1. Connettore locale.
  $connectorProcesses=@(Get-OptykerProcesses 'rch-optyker-connector.ps1')
  $connectorHealthy=$false
  if($connectorProcesses.Count -eq 0){
    if($null -eq $G.connectorMissingSince){$G.connectorMissingSince=$now}
    if(-not $inGrace -and ($now-$G.connectorMissingSince).TotalSeconds -ge 20){
      if(Restart-Connector 'non era in funzione' $false){$G.connectorMissingSince=$null}
    }
  }else{
    $G.connectorMissingSince=$null
    $connectorHealthy=Test-ConnectorHealth
    if($connectorHealthy){$G.connectorFailSince=$null}
    else{
      if($null -eq $G.connectorFailSince){$G.connectorFailSince=$now}
      elseif(-not $inGrace -and ($now-$G.connectorFailSince).TotalSeconds -ge $ConnectorUnresponsiveSeconds){
        $null=Restart-Connector 'non rispondeva' $true
      }
    }
  }

  # 2. Cloud Relay.
  $heartbeat=Read-JsonFile $HeartbeatPath
  if(Test-Path -LiteralPath $WorkerPath -PathType Leaf){
    $workerProcesses=@(Get-OptykerProcesses 'rch-optyker-cloud-worker.ps1')
    if($workerProcesses.Count -eq 0){
      if($null -eq $G.workerMissingSince){$G.workerMissingSince=$now}
      if(-not $inGrace -and ($now-$G.workerMissingSince).TotalSeconds -ge 20){
        if(Restart-Worker 'non era in funzione' $false){$G.workerMissingSince=$null}
      }
    }else{
      $G.workerMissingSince=$null
      if($workerProcesses.Count -gt 1){
        # Una sola copia: si tiene quella che scrive il battito, altrimenti la piu vecchia.
        $keep=$null
        if($heartbeat -and $heartbeat.pid){$keep=@($workerProcesses | Where-Object {$_.Id -eq [int]$heartbeat.pid})[0]}
        if(-not $keep){$keep=@($workerProcesses | Sort-Object Created)[0]}
        foreach($p in $workerProcesses){if($p.Id -ne $keep.Id){Stop-OptykerProcess $p.Id;Write-GuardianLog ('copia doppia del Cloud Relay chiusa: '+$p.Id)}}
      }
      if(Test-WorkerSupportsHeartbeat){
        $beat=if($heartbeat){ConvertTo-UtcDate $heartbeat.at}else{$null}
        # Un battito vecchio (di ieri o di prima di un riavvio) non conta: si parte dall'ultimo avvio noto.
        $reference=if($beat -and $beat -gt $G.lastWorkerStart){$beat}else{$G.lastWorkerStart}
        $limit=$WorkerHeartbeatSeconds
        $busyUntil=if($heartbeat){ConvertTo-UtcDate $heartbeat.busyUntil}else{$null}
        # Comando lungo dichiarato (chiusura, scontrino): si aspetta la sua scadenza piu un margine.
        if($busyUntil -and $busyUntil -gt $reference){$limit=[Math]::Max($limit,($busyUntil-$reference).TotalSeconds+$WorkerBusyExtraSeconds)}
        if(-not $inGrace -and ($now-$reference).TotalSeconds -gt $limit){
          $null=Restart-Worker 'non dava segni di vita' $true
        }
      }
    }
  }

  # 3. Stato della RCH visto dal Cloud Relay.
  $status=$null
  if($heartbeat -and $heartbeat.status){
    $beat=ConvertTo-UtcDate $heartbeat.at
    if($beat -and ($now-$beat).TotalSeconds -le 90){$status=$heartbeat.status}
  }
  $kind=Get-StatusKind $status
  if($kind -ne 'connector'){$G.workerLocalFailSince=$null}
  switch($kind){
    {$_ -in @('ok','z')}{
      if($G.incident){Close-Incident $now}
      Set-Diag 'ok' ''
      if($kind -eq 'ok' -and ($now-$G.lastMacRead).TotalMinutes -ge 10){
        $G.lastMacRead=$now
        $mac=Get-RchMac
        if($mac -and $mac -ne $G.rchMac){if($G.rchMac){Write-GuardianLog ('indirizzo fisico della RCH cambiato: '+$G.rchMac+' -> '+$mac)};$G.rchMac=$mac}
      }
    }
    {$_ -in @('transport','rcherror','mode')}{
      if(-not $inGrace){Invoke-RchIncident $kind $status $now}
    }
    'connector'{
      if($null -eq $G.workerLocalFailSince){$G.workerLocalFailSince=$now}
      if(-not $connectorHealthy -and $G.connectorFailSince -and ($now-$G.connectorFailSince).TotalSeconds -ge 30){
        Set-Diag 'connector_down' 'Il collegamento locale del PC cassa si sta riavviando da solo: attendi un minuto.'
      }elseif($connectorHealthy){
        Set-Diag 'ok' ''
        # Il connettore risponde al guardiano ma non al Cloud Relay: e il Cloud Relay ad essere bloccato.
        if(-not $inGrace -and ($now-$G.workerLocalFailSince).TotalSeconds -ge 90){
          if(Restart-Worker 'il Cloud Relay non raggiungeva il connettore' $true){$G.workerLocalFailSince=$null}
        }
      }
    }
    default{}
  }
  Save-GuardianState $now
}

if($LibraryOnly){return}
if([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT){throw 'Il guardiano RCH va eseguito sul PC Windows della cassa.'}
$createdMutex=$false
$mutex=New-Object System.Threading.Mutex($true,'Local\OptykerRchGuardiano',[ref]$createdMutex)
if(-not $createdMutex){return}
try{
  Write-GuardianLog ('avvio '+$GuardianVersion+' RCH '+$PrinterIp+' porta '+$Port)
  do{
    try{Invoke-GuardianCycle}
    catch{Write-GuardianLog ('errore del giro: '+$_.Exception.Message)}
    if(-not $Once){Start-Sleep -Seconds $CycleSeconds}
  }while(-not $Once)
} finally {
  try{$mutex.ReleaseMutex()}catch{}
  $mutex.Dispose()
}
