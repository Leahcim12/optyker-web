$ErrorActionPreference='Stop'
$repo=Split-Path $PSScriptRoot -Parent
$batch=Get-Content (Join-Path $repo 'rch-connector/Correggi-Ristampa-Giornale.bat') -Raw
$marker=':: INIZIO SCRIPT'
if(([regex]::Matches($batch,[regex]::Escape($marker))).Count -ne 1){throw 'Ambiguous script marker'}
if([regex]::IsMatch($batch,'[^\x00-\x7F]') -or [regex]::IsMatch($batch,'(?<!\r)\n')){throw 'The batch file must stay ASCII with Windows line endings'}
$payload=$batch.Substring($batch.LastIndexOf($marker)+$marker.Length)
$env:OPTYKER_REPRINT_PATCH_LIBRARY_ONLY='1'
. ([scriptblock]::Create($payload))
$env:OPTYKER_REPRINT_PATCH_LIBRARY_ONLY=$null
$fixture=[IO.File]::ReadAllText((Join-Path $repo 'rch-connector/rch-optyker-connector.ps1'))
if((Get-PatchedReprintSource $fixture) -cne $fixture){throw 'The batch file does not carry the functions of the current connector'}
# Previous release: same connector with the old functions and without the new capability.
$previous=$fixture.Replace("'1.8-auto-receipt'","'2.0-mixed-safe'").Replace('reprintJournalV3=$true;','')+"`n# Installed POS QR customisation`n"
foreach($name in @('Request-Printer','Send-RchCommand','Assert-ReprintJournal','Reprint-Receipt')){
  $tokens=$null;$errors=$null
  $node=[Management.Automation.Language.Parser]::ParseInput($previous,[ref]$tokens,[ref]$errors).Find({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -ceq $name},$true)
  $previous=$previous.Substring(0,$node.Extent.StartOffset)+'function '+$name+" {throw 'previous release'}"+$previous.Substring($node.Extent.EndOffset)
}
$expected=Get-PatchedReprintSource $previous
if($expected -cne $fixture.Replace("'1.8-auto-receipt'","'2.0-mixed-safe'")+"`n# Installed POS QR customisation`n"){throw 'The patched connector differs from the current one'}
if($expected.Contains('previous release')){throw 'A function was not replaced'}
if((Get-PatchedReprintSource $expected) -cne $expected){throw 'Patch is not idempotent'}
if(-not $expected.Contains("'2.0-mixed-safe'") -or -not $expected.Contains('Installed POS QR customisation')){throw 'Existing connector features overwritten'}
$start=$previous.IndexOf('function Emit-Receipt(');$end=$previous.IndexOf('# BEGIN OPTYKER_RCH_REPRINT_V1')
if(-not $expected.Contains($previous.Substring($start,$end-$start))){throw 'Emission implementation changed'}
$invalid=$false;try{Get-PatchedReprintSource 'function Other {}' | Out-Null}catch{$invalid=$true};if(-not $invalid){throw 'Unknown connector accepted'}
$oldLocal=$env:LOCALAPPDATA
$env:LOCALAPPDATA=Join-Path ([IO.Path]::GetTempPath()) ('reprint-patch-test-'+[guid]::NewGuid())
$base=Join-Path $env:LOCALAPPDATA 'OptykerRCH'
$journal=Join-Path $base 'receipts'
New-Item -ItemType Directory -Path $journal -Force | Out-Null
$target=Join-Path $base 'rch-optyker-connector.ps1'
[IO.File]::WriteAllText($target,$previous)
[IO.File]::WriteAllText((Join-Path $journal 'pending.json'),'{"state":"uncertain","error":"preserve evidence"}')
$script:busy=1;$script:neverStarts=$false;$script:starts=0
function Invoke-RestMethod {param($Uri,$TimeoutSec)
  if($Uri.EndsWith('/health')){return @{ok=$true;printer='192.168.1.10';capabilities=@{reprintReceipt=$true;reprintJournalV3=(-not $script:neverStarts -and [IO.File]::ReadAllText($target).Contains('reprintJournalV3=$true;'))}}}
  return @{ok=$true;mode='REG';idleState='0';busy=$script:busy;errorCode=0;printerError=0;paperEnd=0;coverOpen=0}
}
function Get-CimInstance {param($ClassName) return @()}
function Start-Process {param($FilePath,$ArgumentList,$WindowStyle) $script:starts++}
function Start-Sleep {param($Milliseconds)}
try {
  $blocked=$false;try{Install-ReprintJournalPatch}catch{$blocked=$true}
  if(-not $blocked -or [IO.File]::ReadAllText($target) -cne $previous){throw 'Busy printer did not block update'}
  $script:busy=0
  # The updated connector never answers: the previous one must be back in place and started again.
  $script:neverStarts=$true;$failed=$false;try{Install-ReprintJournalPatch}catch{$failed=$true}
  if(-not $failed -or [IO.File]::ReadAllText($target) -cne $previous -or $script:starts -ne 2){throw 'Automatic rollback failed'}
  Get-ChildItem $base -Filter '*.prima-ristampa-chiusure-*' | Remove-Item
  $script:neverStarts=$false
  Install-ReprintJournalPatch
  if([IO.File]::ReadAllText($target) -cne $expected){throw 'Installed content differs from validated patch'}
  $backups=@(Get-ChildItem $base -Filter '*.prima-ristampa-chiusure-*')
  if($backups.Count -ne 1 -or [IO.File]::ReadAllText($backups[0].FullName) -cne $previous){throw 'Original connector backup missing'}
  if([IO.File]::ReadAllText((Join-Path $journal 'pending.json')) -cne '{"state":"uncertain","error":"preserve evidence"}'){throw 'Fiscal journal changed'}
  Install-ReprintJournalPatch
  if(@(Get-ChildItem $base -Filter '*.prima-ristampa-chiusure-*').Count -ne 1){throw 'Repeated install must be a no-op'}
  Write-Host 'Updater checks passed: busy guard, backup, automatic rollback, idempotence, emission and pending journal preserved.'
} finally {Remove-Item $env:LOCALAPPDATA -Recurse -Force;$env:LOCALAPPDATA=$oldLocal}
