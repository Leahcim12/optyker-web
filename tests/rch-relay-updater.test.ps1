$ErrorActionPreference='Stop'
# Aggiorna-Relay-REG.ps1 (Cloud Relay 2.4 + Guardiano RCH): component checks and startup shortcut.
# Downloads, processes and Windows shortcuts are not touched: only the decisions are tested.
$root=Split-Path $PSScriptRoot -Parent
. (Join-Path $root 'rch-connector/Aggiorna-Relay-REG.ps1') -LibraryOnly -NoPause
function Assert($condition,[string]$message){if(-not $condition){throw ('FAILED: '+$message)}}
$temp=Join-Path ([IO.Path]::GetTempPath()) ('optyker-updater-test-'+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path $temp | Out-Null
try{
  $workerMarkers=@('2.2-daily-closure','Close-DailyManual',"'=C10'",'Restore-RegManual','OPTYKER_RCH_WORKER_HEARTBEAT')
  $guardianMarkers=@('OPTYKER_RCH_GUARDIAN_20261218','Restart-Connector','Open-PrinterLockNoWait')
  Assert (Test-OptykerScript (Join-Path $root 'rch-connector/rch-optyker-cloud-worker.ps1') $workerMarkers @()) 'published Cloud Relay accepted'
  Assert (Test-OptykerScript (Join-Path $root 'rch-connector/rch-optyker-guardian.ps1') $guardianMarkers @('service.cgi')) 'published guardian accepted'
  $old=Join-Path $temp 'old-worker.ps1'
  [IO.File]::WriteAllText($old,([IO.File]::ReadAllText((Join-Path $root 'rch-connector/rch-optyker-cloud-worker.ps1'))).Replace('OPTYKER_RCH_WORKER_HEARTBEAT','X'))
  Assert (-not (Test-OptykerScript $old $workerMarkers @())) 'a Cloud Relay without heartbeat is refused'
  $talking=Join-Path $temp 'guardian-talking.ps1'
  [IO.File]::WriteAllText($talking,([IO.File]::ReadAllText((Join-Path $root 'rch-connector/rch-optyker-guardian.ps1')))+"`n# http://x/service.cgi")
  Assert (-not (Test-OptykerScript $talking $guardianMarkers @('service.cgi'))) 'a guardian that talks to the RCH web service is refused'
  $broken=Join-Path $temp 'broken.ps1'
  [IO.File]::WriteAllText($broken,'function Broken { OPTYKER_RCH_GUARDIAN_20261218 Restart-Connector Open-PrinterLockNoWait')
  Assert (-not (Test-OptykerScript $broken $guardianMarkers @('service.cgi'))) 'a truncated download is refused'

  $base=Join-Path $temp "User's App Data/OptykerRCH";$startup=Join-Path $temp 'Startup folder';$exe=Join-Path $temp 'Windows PowerShell.exe'
  $plan=Get-GuardianStartupPlan $base $startup $exe '192.168.1.10' 8765
  Assert ($plan.Link.EndsWith('Optyker RCH Guardiano.lnk')) 'guardian shortcut name'
  Assert ($plan.Arguments.Contains('-File "'+(Join-Path $base 'rch-optyker-guardian.ps1')+'"')) 'guardian path quoted'
  Assert ($plan.Arguments.Contains('-WindowStyle Hidden') -and $plan.Arguments.EndsWith('-PrinterIp 192.168.1.10 -Port 8765')) 'hidden, same RCH and port'
  foreach($bad in @(@('192.168.1.10; calc',8765),@('192.168.1.10',80),@('192.168.1.10',70000))){
    $failed=$false;try{$null=Get-GuardianStartupPlan $base $startup $exe $bad[0] $bad[1]}catch{$failed=$true}
    Assert $failed ('invalid connection refused: '+($bad -join ' '))
  }
  $script:saved=@{}
  function New-GuardianShortcutShell {
    $shell=[pscustomobject]@{}
    $shell | Add-Member ScriptMethod CreateShortcut {
      param($path)
      if($script:saved.ContainsKey($path)){return $script:saved[$path]}
      $link=[pscustomobject]@{Path=$path;TargetPath='';Arguments='';WorkingDirectory='';WindowStyle=0;Description=''}
      $link | Add-Member ScriptMethod Save {[IO.File]::WriteAllText($this.Path,$this.Arguments);$script:saved[$this.Path]=$this}
      return $link
    }
    return $shell
  }
  Set-GuardianAutostart $plan
  Assert (Test-Path -LiteralPath $plan.Link) 'guardian shortcut written'
  Assert ($script:saved[$plan.Link].WindowStyle -eq 7) 'minimized window style'
  Set-GuardianAutostart $plan
  Assert (@(Get-ChildItem -LiteralPath $startup).Count -eq 1) 'repeated update reuses the shortcut'

  $text=[IO.File]::ReadAllText((Join-Path $root 'rch-connector/Aggiorna-Relay-REG.ps1'))
  Assert (-not $text.Contains("rch-optyker-connector.ps1' -Destination")) 'the updater never replaces the fiscal connector'
  Assert ($text.Contains("FileShare]::None") -and $text.Contains('printer.lock')) 'the updater waits for the printer lock'
  $stopLine=($text -split "`n" | Where-Object {$_ -match 'Get-OptykerProcessIds' -and $_ -match 'Stop|foreach'})
  Assert (-not ($stopLine -match 'rch-optyker-connector')) 'the updater never stops the fiscal connector'
  Write-Host 'PASS updater: components checked, connector untouched, printer lock respected, guardian shortcut.'
} finally {Remove-Item -LiteralPath $temp -Recurse -Force -ErrorAction SilentlyContinue}
