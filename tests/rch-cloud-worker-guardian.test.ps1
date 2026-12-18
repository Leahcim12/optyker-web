$ErrorActionPreference='Stop'
# Cloud Relay 2.4: phantom command ignored, heartbeat for the guardian, guardian diagnosis
# published to Optyker, mutual restart. No network, no printer, no fiscal command.
$env:LOCALAPPDATA=Join-Path ([System.IO.Path]::GetTempPath()) ('optyker-worker24-test-'+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path $env:LOCALAPPDATA | Out-Null
. (Join-Path $PSScriptRoot '../rch-connector/rch-optyker-cloud-worker.ps1') -LibraryOnly
function Assert($value,[string]$message){if(-not $value){throw ('FAILED: '+$message)}}
New-Item -ItemType Directory -Force -Path $Base | Out-Null

$script:relayCalls=New-Object 'System.Collections.Generic.List[object]'
$script:remote=New-Object 'System.Collections.Generic.List[string]'
$script:pollAnswer=$null
$script:log=New-Object 'System.Collections.Generic.List[string]'
$script:busySeen=$null
function Write-RelayLog([string]$message){$script:log.Add($message)}
function Invoke-LocalGet([string]$path){
  if($path -eq '/health'){return [pscustomobject]@{ok=$true;capabilities=[pscustomobject]@{automaticVoidReference=$true}}}
  return [pscustomobject]@{ok=$true;rchResponse=$true;mode='REG';idleState='0';errorCode=0;printerError=0;paperEnd=0;coverOpen=0;busy=0;lastCmd=1;error=''}
}
function Invoke-Relay([string]$action,$payload){
  $script:relayCalls.Add([pscustomobject]@{action=$action;payload=$payload})
  if($action -eq 'poll'){return $script:pollAnswer}
  return [pscustomobject]@{id=$payload.command_id;state='completed'}
}
function Invoke-RemoteCommand($command){
  $script:remote.Add([string]$command.kind)
  $script:busySeen=Get-Content -LiteralPath $HeartbeatPath -Raw | ConvertFrom-Json
  return @{ok=$true;state='completed'}
}
function Reset-Calls {$script:relayCalls.Clear();$script:remote.Clear();$script:LastHeartbeatAt=[DateTime]::MinValue}
$config=[pscustomobject]@{machine_id='00000000-0000-4000-8000-000000000001';secret=('a'*64)}

# --- Phantom command: the relay answered an empty queue with an all-null command --------
Reset-Calls
$script:pollAnswer=[pscustomobject]@{command=[pscustomobject]@{id=$null;kind=$null;job_id=$null;token='';expires_at=$null}}
$last=[DateTime]::MinValue;$cached=$null
Run-RelayCycle $config ([ref]$last) ([ref]$cached)
Assert ($script:remote.Count -eq 0) 'phantom command is never executed'
Assert (@($script:relayCalls | Where-Object {$_.action -eq 'complete'}).Count -eq 0) 'phantom command is never completed'
Assert (@($script:relayCalls | Where-Object {$_.action -eq 'poll'}).Count -eq 1) 'one poll per cycle'
$beat=Get-Content -LiteralPath $HeartbeatPath -Raw | ConvertFrom-Json
Assert ($beat.relayOk -eq $true -and $beat.revision -eq '2.4-guardian' -and $beat.pid -eq $PID) 'heartbeat written after the poll'
Assert ($beat.status.ok -eq $true -and $beat.status.rchResponse -eq $true -and $beat.status.mode -eq 'REG') 'heartbeat carries the RCH status'
Assert (-not $beat.busyKind) 'no command, no busy marker'
foreach($bad in @($null,[pscustomobject]@{id='';kind='drawer'},[pscustomobject]@{id='not-a-uuid';kind='drawer'})){Assert (-not (Test-RemoteCommandId $bad)) 'invalid ids are refused'}

# --- Real command: busy marker during execution, complete with the same id -----------------
Reset-Calls
$id='3f2b6c1e-8a4d-4c2b-9e1f-0a1b2c3d4e5f'
$script:pollAnswer=[pscustomobject]@{command=[pscustomobject]@{id=$id;kind='drawer';job_id=$null;token='';expires_at=$null}}
Run-RelayCycle $config ([ref]$last) ([ref]$cached)
Assert ($script:remote.Count -eq 1 -and $script:remote[0] -eq 'drawer') 'real command executed once'
$complete=@($script:relayCalls | Where-Object {$_.action -eq 'complete'})
Assert ($complete.Count -eq 1 -and $complete[0].payload.command_id -eq $id) 'complete carries the same command id'
Assert ($script:busySeen.busyKind -eq 'drawer') 'heartbeat declares the running command'
$until=ConvertTo-WorkerUtc $script:busySeen.busyUntil
Assert ($until -and ($until-[DateTime]::UtcNow).TotalSeconds -gt 30) 'busy deadline lies in the future'
$after=Get-Content -LiteralPath $HeartbeatPath -Raw | ConvertFrom-Json
Assert (-not $after.busyKind) 'busy marker cleared after the command'
Assert ((Get-CommandBusySeconds 'daily_closure') -ge 260) 'a daily closure gets enough time before the guardian may intervene'

# --- Guardian diagnosis published with the status --------------------------------------------
$fresh=[ordered]@{version='1.0-guardiano';pid=1;at=[DateTime]::UtcNow.ToString('o');diag=[ordered]@{code='rch_stuck';text='Spegni e riaccendi solo la RCH.';since=[DateTime]::UtcNow.ToString('o')};lastIncident='17/12 09:21-11:39 (138 min): RCH senza risposta'}
[IO.File]::WriteAllText($GuardianStatePath,(ConvertTo-Json -InputObject $fresh -Depth 5 -Compress))
$s=Read-LocalStatus
Assert ($s.guardianAlive -eq $true -and $s.guardianVersion -eq '1.0-guardiano') 'guardian seen alive'
Assert ($s.diag -eq 'rch_stuck' -and $s.diagText -eq 'Spegni e riaccendi solo la RCH.') 'diagnosis published'
Assert ($s.diagLast -like '17/12*') 'last incident published for remote checks'
Assert ($s.workerRevision -eq '2.4-guardian' -and $s.ok -eq $true -and $s.rchResponse -eq $true) 'normal status still complete'
$stale=$fresh;$stale.at=[DateTime]::UtcNow.AddMinutes(-10).ToString('o')
[IO.File]::WriteAllText($GuardianStatePath,(ConvertTo-Json -InputObject $stale -Depth 5 -Compress))
$s=Read-LocalStatus
Assert ($s.guardianAlive -eq $false -and $s.diag -eq '' -and $s.diagText -eq '') 'advice of a stopped guardian is not shown'
Assert ($s.diagLast -like '17/12*') 'last incident kept for remote checks'
Remove-Item -LiteralPath $GuardianStatePath -Force
$s=Read-LocalStatus
Assert ($s.guardianAlive -eq $false -and $s.diag -eq '') 'no guardian, no diagnosis'
function Invoke-LocalGet([string]$path){throw 'Impossibile effettuare la connessione al server remoto.'}
$s=Read-LocalStatus
Assert ($s.ok -eq $false -and $s.error -like 'Connettore locale:*' -and $s.rchResponse -eq $false -and $s.diag -eq '') 'connector offline still reported, with the new fields'

# --- Status refresh cadence ---------------------------------------------------------------
$now=[DateTime]::UtcNow
$reg=@{ok=$true;mode='REG';idleState='0';errorCode=0;printerError=0;paperEnd=0;coverOpen=0;busy=0;lastCmd=1;error=''}
$script:LastCommandAt=[DateTime]::MinValue;$script:ZIdleSince=$null
Assert ((Get-StatusRefreshSeconds $reg $now) -eq 15) 'idle REG: every 15 seconds'
Assert ((Get-StatusRefreshSeconds @{ok=$false;mode='';idleState='';errorCode=-1;printerError=-1;paperEnd=-1;coverOpen=-1;busy=-1} $now) -eq 8) 'problem: every 8 seconds'
Assert ((Get-StatusRefreshSeconds $null $now) -eq 8) 'unknown: every 8 seconds'
$script:LastCommandAt=$now.AddMinutes(-1)
Assert ((Get-StatusRefreshSeconds $reg $now) -eq 8) 'recent command: every 8 seconds'
$script:LastCommandAt=[DateTime]::MinValue;$script:ZIdleSince=$now
Assert ((Get-StatusRefreshSeconds $reg $now) -eq 8) 'automatic REG timer running: every 8 seconds'
$script:ZIdleSince=$null

# --- The worker restarts a stopped guardian ------------------------------------------------
$script:guardianStarts=0;$script:guardianRunning=$false
function Start-GuardianProcess {$script:guardianStarts++}
function Test-GuardianProcessRunning {return $script:guardianRunning}
$script:LastGuardianCheck=[DateTime]::MinValue
Start-GuardianIfNeeded $now
Assert ($script:guardianStarts -eq 0) 'guardian not installed: nothing to start'
Set-Content -LiteralPath $GuardianPath -Value '# guardian'
Start-GuardianIfNeeded $now.AddSeconds(61)
Assert ($script:guardianStarts -eq 1) 'missing guardian started'
Start-GuardianIfNeeded $now.AddSeconds(91)
Assert ($script:guardianStarts -eq 1) 'checked at most once a minute'
$alive=[ordered]@{version='1.0-guardiano';pid=1;at=[DateTime]::UtcNow.ToString('o');diag=@{code='ok';text='';since=''}}
[IO.File]::WriteAllText($GuardianStatePath,(ConvertTo-Json -InputObject $alive -Depth 5 -Compress))
Start-GuardianIfNeeded $now.AddSeconds(122)
Assert ($script:guardianStarts -eq 1) 'alive guardian left alone'
Remove-Item -LiteralPath $GuardianStatePath -Force
$script:guardianRunning=$true
Start-GuardianIfNeeded $now.AddSeconds(183)
Assert ($script:guardianStarts -eq 1) 'guardian process still starting: no second copy'
$script:guardianRunning=$false
Start-GuardianIfNeeded $now.AddSeconds(244)
Assert ($script:guardianStarts -eq 2) 'guardian started again after it stopped'

# --- The same error is logged once, then counted ------------------------------------------
$script:log.Clear();$script:LastLogMessage='';$script:RepeatedLogCount=0
Write-RelayLogDeduped 'cycle_error rete assente'
Write-RelayLogDeduped 'cycle_error rete assente'
Write-RelayLogDeduped 'cycle_error rete assente'
Assert ($script:log.Count -eq 1) 'repeated error written once'
Clear-RelayLogDeduped
Assert ($script:log.Count -eq 2 -and $script:log[1] -like '*ripetuto 2 volte*') 'repeat count written when the error ends'

# --- Compatibility markers used by installers and build checks --------------------------------
$text=[IO.File]::ReadAllText((Join-Path $PSScriptRoot '../rch-connector/rch-optyker-cloud-worker.ps1'))
foreach($marker in @('2.2-daily-closure','2.1-manual-reg','Close-DailyManual',"'=C10'",'Restore-RegManual','restore_reg','OPTYKER_RCH_WORKER_HEARTBEAT')){Assert ($text.Contains($marker)) ('marker '+$marker)}

Remove-Item -LiteralPath $env:LOCALAPPDATA -Recurse -Force -ErrorAction SilentlyContinue
Write-Host 'PASS Cloud Relay 2.4: phantom command ignored, heartbeat, guardian diagnosis, cadence, mutual restart, log dedupe.'
