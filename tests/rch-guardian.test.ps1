$ErrorActionPreference='Stop'
# Guardiano RCH simulated with a virtual clock: processes, connector health, TCP and ARP are fakes.
# Nothing reaches a network, a printer or Windows: the test only drives the decisions.
$env:LOCALAPPDATA=Join-Path ([System.IO.Path]::GetTempPath()) ('optyker-guardian-test-'+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path $env:LOCALAPPDATA | Out-Null
. (Join-Path $PSScriptRoot '../rch-connector/rch-optyker-guardian.ps1') -LibraryOnly
function Assert($value,[string]$message){if(-not $value){throw ('FAILED: '+$message)}}

$guardianText=[IO.File]::ReadAllText((Join-Path $PSScriptRoot '../rch-connector/rch-optyker-guardian.ps1'))
Assert (-not $guardianText.Contains('service.cgi')) 'the guardian never talks to the RCH web service'
Assert (-not [regex]::IsMatch($guardianText,'[''"]=C\d')) 'the guardian contains no RCH command'
Assert (-not $guardianText.Contains('Invoke-RestMethod')) 'the guardian calls no cloud service'

function New-Fixture {
  if(Test-Path -LiteralPath $Base){Remove-Item -LiteralPath $Base -Recurse -Force}
  New-Item -ItemType Directory -Force -Path (Join-Path $Base 'receipts') | Out-Null
  Set-Content -LiteralPath $ConnectorPath -Value '# connector'
  Set-Content -LiteralPath $WorkerPath -Value '# worker OPTYKER_RCH_WORKER_HEARTBEAT'
  Set-Content -LiteralPath $RelayConfigPath -Value '{}'
  $script:clock=[DateTime]::UtcNow
  $script:nextPid=1000
  $script:procs=@{'rch-optyker-connector.ps1'=(New-Object 'System.Collections.Generic.List[object]');'rch-optyker-cloud-worker.ps1'=(New-Object 'System.Collections.Generic.List[object]')}
  $script:events=New-Object 'System.Collections.Generic.List[string]'
  $script:connectorAnswers=$true;$script:tcp=$true;$script:mac='00-11-22-33-44-55'
  $script:workerBeats=$true;$script:busyUntil=$null
  $script:status=@{ok=$true;rchResponse=$true;mode='REG';idleState='0';errorCode=0;printerError=0;paperEnd=0;coverOpen=0;busy=0;lastCmd=1;error=''}
  $script:G=$null
  Start-OptykerComponent $ConnectorPath | Out-Null
  Start-OptykerComponent $WorkerPath | Out-Null
  $script:events.Clear()
}
function Get-GuardianNow {return $script:clock}
function Get-OptykerProcesses([string]$scriptName){foreach($p in $script:procs[$scriptName].ToArray()){[pscustomobject]@{Id=$p.Id;CommandLine=$scriptName;Created=$p.Created}}}
function Stop-OptykerProcess([int]$id){
  foreach($name in @($script:procs.Keys)){
    $p=@($script:procs[$name] | Where-Object {$_.Id -eq $id})
    if($p.Count){[void]$script:procs[$name].Remove($p[0]);$script:events.Add('stop '+$name)}
  }
}
function Start-OptykerComponent([string]$path){
  $name=Split-Path -Leaf $path
  $script:nextPid++
  $script:procs[$name].Add([pscustomobject]@{Id=$script:nextPid;Created=$script:clock})
  $script:events.Add('start '+$name)
}
function Test-ConnectorHealth {return ($script:procs['rch-optyker-connector.ps1'].Count -gt 0 -and $script:connectorAnswers)}
function Test-RchTcp {return $script:tcp}
function Get-RchMac {return $script:mac}
function Wait-Seconds([int]$seconds){}
function Write-Beat {
  $w=$script:procs['rch-optyker-cloud-worker.ps1'].ToArray()
  if(-not $script:workerBeats -or $w.Count -eq 0){return}
  $beat=[ordered]@{revision='2.4-guardian';pid=$w[0].Id;at=$script:clock.ToString('o');relayOk=$true;relayError='';busyKind='';busyUntil=$(if($script:busyUntil){$script:busyUntil.ToString('o')}else{''});status=$script:status}
  [IO.File]::WriteAllText($HeartbeatPath,(ConvertTo-Json -InputObject $beat -Depth 6 -Compress))
}
function Step([int]$seconds){
  $script:clock=$script:clock.AddSeconds($seconds)
  Write-Beat
  Invoke-GuardianCycle
}
function Run-For([int]$seconds){$end=$script:clock.AddSeconds($seconds);while($script:clock -lt $end){Step 15}}
function Count([string]$event){return @($script:events | Where-Object {$_ -eq $event}).Count}
function Diag {return (Get-Content -LiteralPath $StatePath -Raw | ConvertFrom-Json).diag}
$transport=@{ok=$false;rchResponse=$false;mode='';idleState='';errorCode=0;printerError=0;paperEnd=0;coverOpen=0;busy=0;lastCmd=0;error='Eccezione durante la chiamata di "GetRequestStream" con "0" argomento/i: "Timeout dell''operazione."'}
$healthy=@{ok=$true;rchResponse=$true;mode='REG';idleState='0';errorCode=0;printerError=0;paperEnd=0;coverOpen=0;busy=0;lastCmd=1;error=''}

# --- 1. Startup: everything running, nothing to do for 10 minutes ---------------------------
New-Fixture
Step 0
Run-For 600
Assert ($script:events.Count -eq 0) ('healthy PC: no action ('+($script:events -join ',')+')')
Assert ((Diag).code -eq 'ok') 'healthy PC: no advice'
$state=Get-Content -LiteralPath $StatePath -Raw | ConvertFrom-Json
Assert ($state.version -eq '1.0-guardiano' -and $state.rchMac -eq '00-11-22-33-44-55') 'state saved with the RCH hardware address'

# --- 2. Missing connector at logon: started only after the startup grace --------------------
New-Fixture
$script:procs['rch-optyker-connector.ps1'].Clear()
Step 0;Run-For 45
Assert ((Count 'start rch-optyker-connector.ps1') -eq 0) 'no start during the startup grace'
Run-For 30
Assert ((Count 'start rch-optyker-connector.ps1') -eq 1) 'missing connector started after the grace'
Assert ((Count 'stop rch-optyker-connector.ps1') -eq 0) 'nothing to stop'
Assert (-not ((Get-Content -LiteralPath $LogPath -Raw) -match 'non rispondeva')) 'a missing connector is started, not treated as frozen'

# --- 3. Connector alive but not answering: restarted once, then spaced ----------------------
New-Fixture
Step 0;Run-For 90
$script:connectorAnswers=$false
Run-For 45
Assert ((Count 'stop rch-optyker-connector.ps1') -eq 0) 'not before one minute without answers'
Run-For 30
Assert ((Count 'stop rch-optyker-connector.ps1') -eq 1 -and (Count 'start rch-optyker-connector.ps1') -eq 1) 'unresponsive connector restarted'
Run-For 120
Assert ((Count 'start rch-optyker-connector.ps1') -eq 1) 'no second restart within 3 minutes'
Run-For 90
Assert ((Count 'start rch-optyker-connector.ps1') -eq 2) 'second restart after 3 minutes'

# --- 4. Printer lock held (receipt or closure in progress): never restarted ----------------------
New-Fixture
Step 0;Run-For 90
$script:connectorAnswers=$false
$held=[System.IO.File]::Open((Join-Path $JournalRoot 'printer.lock'),[System.IO.FileMode]::OpenOrCreate,[System.IO.FileAccess]::ReadWrite,[System.IO.FileShare]::None)
try{Run-For 600}finally{$held.Dispose()}
Assert ((Count 'stop rch-optyker-connector.ps1') -eq 0) 'connector never stopped while the printer lock is held'
Run-For 30
Assert ((Count 'stop rch-optyker-connector.ps1') -eq 1) 'restarted once the lock is free'

# --- 5. Receipt just started in the local journal: never restarted -----------------------------
New-Fixture
Step 0;Run-For 90
$journal=Join-Path $JournalRoot '00000000-0000-4000-8000-000000000001.json'
Set-Content -LiteralPath $journal -Value '{"state":"sending"}'
(Get-Item -LiteralPath $journal).LastWriteTimeUtc=$script:clock
$script:connectorAnswers=$false
Run-For 300
Assert ((Count 'stop rch-optyker-connector.ps1') -eq 0) 'connector never stopped while a receipt is being sent'
(Get-Item -LiteralPath $journal).LastWriteTimeUtc=$script:clock.AddMinutes(-11)
Run-For 30
Assert ((Count 'stop rch-optyker-connector.ps1') -eq 1) 'a stale journal entry no longer blocks the restart'

# --- 6. Cloud Relay: missing, frozen, busy, duplicated -------------------------------------------
New-Fixture
$script:procs['rch-optyker-cloud-worker.ps1'].Clear()
Step 0;Run-For 90
Assert ((Count 'start rch-optyker-cloud-worker.ps1') -eq 1) 'missing Cloud Relay started'
New-Fixture
Step 0;Run-For 90
$script:workerBeats=$false
Run-For 105
Assert ((Count 'stop rch-optyker-cloud-worker.ps1') -eq 0) 'not before two minutes without heartbeat'
Run-For 30
Assert ((Count 'stop rch-optyker-cloud-worker.ps1') -eq 1 -and (Count 'start rch-optyker-cloud-worker.ps1') -eq 1) 'frozen Cloud Relay restarted'
New-Fixture
Step 0;Run-For 90
$script:busyUntil=$script:clock.AddSeconds(300);Step 15;$script:workerBeats=$false
Run-For 330
Assert ((Count 'stop rch-optyker-cloud-worker.ps1') -eq 0) 'daily closure in progress: the Cloud Relay is left alone'
Run-For 60
Assert ((Count 'stop rch-optyker-cloud-worker.ps1') -eq 1) 'restarted when the declared time is over'
New-Fixture
Step 0;Run-For 90
$script:nextPid++;$script:procs['rch-optyker-cloud-worker.ps1'].Add([pscustomobject]@{Id=$script:nextPid;Created=$script:clock})
Step 15
Assert ($script:procs['rch-optyker-cloud-worker.ps1'].Count -eq 1 -and (Count 'stop rch-optyker-cloud-worker.ps1') -eq 1) 'duplicate Cloud Relay closed'
Assert ($script:procs['rch-optyker-cloud-worker.ps1'][0].Id -eq 1002) 'the copy writing the heartbeat is kept'

# --- 7. Old Cloud Relay without heartbeat: only presence is checked ----------------------------
New-Fixture
Set-Content -LiteralPath $WorkerPath -Value '# worker 2.3'
$script:workerBeats=$false
Step 0;Run-For 900
Assert ($script:events.Count -eq 0) 'old Cloud Relay is never restarted for a missing heartbeat'

# --- 8. RCH stops answering: connector, then Cloud Relay, then clear advice ---------------------
New-Fixture
Step 0;Run-For 90
$script:status=$transport
Run-For 15
Assert ((Diag).code -eq 'ok') 'a single lost status shows no advice'
Run-For 30
Assert ((Diag).code -eq 'recovering') 'after 30 seconds: automatic recovery announced'
Run-For 30
Assert ((Count 'stop rch-optyker-connector.ps1') -eq 1 -and (Count 'start rch-optyker-connector.ps1') -eq 1) 'first action: connector restarted'
Run-For 90
Assert ((Count 'stop rch-optyker-cloud-worker.ps1') -eq 1 -and (Count 'start rch-optyker-cloud-worker.ps1') -eq 1) 'second action: Cloud Relay restarted'
$script:tcp=$false
Run-For 60
Assert ((Diag).code -eq 'rch_unreachable') ('RCH off the network: '+(Diag).code)
Assert ((Diag).text -like '*solo la RCH*') 'advice: restart only the RCH'
$restarts=Count 'start rch-optyker-connector.ps1'
Run-For 900
Assert ((Count 'start rch-optyker-connector.ps1') -eq $restarts) 'RCH unreachable: no useless restarts'
# The RCH is switched off and on again: it accepts connections, the connector is reopened.
$script:tcp=$true
Run-For 30
Assert ((Count 'start rch-optyker-connector.ps1') -eq $restarts) 'wait 30 seconds after the RCH comes back'
Run-For 30
Assert ((Count 'start rch-optyker-connector.ps1') -eq ($restarts+1)) 'connector reopened after the RCH came back'
$script:status=$healthy
Run-For 15
Assert ((Diag).code -eq 'ok') 'advice cleared once the RCH answers'
$state=Get-Content -LiteralPath $StatePath -Raw | ConvertFrom-Json
Assert ($state.lastIncident -like '*RCH non raggiungibile in rete*' -and $state.lastIncident -like '*riaccensione*') ('incident summary: '+$state.lastIncident)
Assert ((Get-Content -LiteralPath $IncidentLogPath -Raw) -like '*min)*') 'incident written in the incident log'

# --- 9. RCH on the network but silent: advice to switch only the RCH off and on --------------------
New-Fixture
Step 0;Run-For 90
$script:status=$transport
Run-For 300
Assert ((Diag).code -eq 'rch_stuck') ('RCH reachable but silent: '+(Diag).code)
$before=Count 'start rch-optyker-connector.ps1'
Run-For 600
Assert ((Count 'start rch-optyker-connector.ps1') -eq ($before+1)) 'one periodic retry every 10 minutes'

# --- 10. Another device answers at the RCH address --------------------------------------------------
New-Fixture
Step 0;Run-For 90
$script:status=$transport;$script:tcp=$false;$script:mac='AA-BB-CC-DD-EE-FF'
Run-For 300
Assert ((Diag).code -eq 'rch_ip_conflict') ('IP conflict detected: '+(Diag).code)
Assert ((Diag).text -like '*192.168.1.10*') 'advice names the RCH address'

# --- 11. RCH answers with an error: specific advice, one restart only -----------------------------
New-Fixture
Step 0;Run-For 90
$script:status=@{ok=$false;rchResponse=$true;mode='';idleState='';errorCode=0;printerError=0;paperEnd=1;coverOpen=0;busy=0;lastCmd=1;error='RCH: errore 0, stampante 0, carta 1, coperchio 0, occupata 0.'}
Step 15
Assert ((Diag).code -eq 'rch_error' -and (Diag).text -like '*carta finita*') 'paper end shown at once'
Run-For 240
Assert ((Count 'stop rch-optyker-connector.ps1') -eq 0) 'no restart for an RCH error before 5 minutes'
Run-For 90
Assert ((Count 'stop rch-optyker-connector.ps1') -eq 1) 'one restart after 5 minutes'
Run-For 1200
Assert ((Count 'stop rch-optyker-connector.ps1') -eq 1) 'never repeated for the same RCH error'

# --- 12. RCH idle in Z is left to the automatic return to REG ----------------------------------
New-Fixture
Step 0;Run-For 90
$script:status=@{ok=$true;rchResponse=$true;mode='Z';idleState='0';errorCode=0;printerError=0;paperEnd=0;coverOpen=0;busy=0;lastCmd=1;error=''}
Run-For 900
Assert ($script:events.Count -eq 0 -and (Diag).code -eq 'ok') 'Z is not an incident for the guardian'

# --- 13. PC back from sleep: a grace period before any decision -------------------------------
New-Fixture
Step 0;Run-For 90
$script:workerBeats=$false
$script:clock=$script:clock.AddHours(2)
Invoke-GuardianCycle
Run-For 45
Assert ((Count 'stop rch-optyker-cloud-worker.ps1') -eq 0) 'no restart right after sleep'

# --- 14. At most ten connector restarts per hour ------------------------------------------------
New-Fixture
Step 0;Run-For 90
$script:connectorAnswers=$false
Run-For 3600
Assert ((Count 'start rch-optyker-connector.ps1') -le 10) ('restart limit per hour: '+(Count 'start rch-optyker-connector.ps1'))

# --- 15. Cloud Relay cannot reach a connector that answers the guardian: the Cloud Relay is restarted --
New-Fixture
Step 0;Run-For 90
$script:status=@{ok=$false;rchResponse=$false;mode='';idleState='';errorCode=-1;printerError=-1;paperEnd=-1;coverOpen=-1;busy=-1;lastCmd=-1;error='Connettore locale: Connessione sottostante chiusa.'}
Run-For 75
Assert ((Count 'stop rch-optyker-cloud-worker.ps1') -eq 0) 'not before 90 seconds'
Run-For 30
Assert ((Count 'stop rch-optyker-cloud-worker.ps1') -eq 1 -and (Count 'stop rch-optyker-connector.ps1') -eq 0) 'Cloud Relay restarted, connector left alone'

# --- 16. Status classification ------------------------------------------------------------
Assert ((Get-StatusKind $null) -eq 'none') 'no status'
Assert ((Get-StatusKind @{ok=$false;error='Connettore locale: Timeout'}) -eq 'connector') 'connector unreachable'
Assert ((Get-StatusKind $transport) -eq 'transport') 'RCH silent'
Assert ((Get-StatusKind @{ok=$false;rchResponse=$false;mode='';error='RCH: errore 3, stampante 0, carta 0, coperchio 0, occupata 0.'}) -eq 'rcherror') 'RCH error text from an older Cloud Relay'
Assert ((Get-StatusKind @{ok=$true;mode='REG (OP 1)';idleState='0'}) -eq 'ok') 'REG with operator'
Assert ((Get-StatusKind @{ok=$true;mode='X';idleState='0'}) -eq 'mode') 'other mode'
Assert ((Get-RchErrorText @{errorCode=17;printerError=0;paperEnd=0;coverOpen=0;busy=0}) -like '*codice 17*') 'error code shown'
Assert ($null -ne (ConvertTo-UtcDate '2026-12-18T08:15:16.8840000Z') -and $null -eq (ConvertTo-UtcDate 'not a date')) 'ISO dates from both PowerShell editions'

Remove-Item -LiteralPath $env:LOCALAPPDATA -Recurse -Force -ErrorAction SilentlyContinue
Write-Host 'PASS Guardiano RCH: processes kept alive, fiscal lock and journal respected, RCH incidents diagnosed, limits and sleep handled.'
