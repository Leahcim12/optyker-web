$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot '../rch-connector/rch-optyker-connector.ps1') -LibraryOnly
$job=[pscustomobject]@{document_number='1162-0017';document_date='2026-09-13';serial='72IV6003831';total=30}
$ack='<Request><errorCode>0</errorCode><printerError>0</printerError><paperEnd>0</paperEnd><coverOpen>0</coverOpen><lastCmd>1</lastCmd><busy>0</busy></Request>'
$receipt=@'
             DOCUMENTO COMMERCIALE              
            di vendita o prestazione            
ARTICOLO A                      22%       10,00
ARTICOLO B                      22%       20,00
TOTALE COMPLESSIVO                         30,00
                13-09-2026 12:28                
             DOCUMENTO N. 1162-0017             
                *** 72IV6003831                 
'@
$closure=@'
              DOCUMENTO GESTIONALE              
            di chiusura giornaliera             
VENDITE                                  100,00
CHIUSURA GIORNALIERA N.                     1162
                13-09-2026 22:34                
          DOC.GESTIONALE N. 1162-0007           
                  72IV6003831                   
'@
# 9 December 2026: closure 1266 in the morning, receipt 1267-0005, closure 1267 in the evening.
$morning=$closure.Replace('1162-0007','1161-0006').Replace('1162','1161').Replace('22:34','08:43')
$slip=@'
              DOCUMENTO GESTIONALE              
                 ricevuta POS                   
IMPORTO                                    30,00
                13-09-2026 12:29                
          DOC.GESTIONALE N. 1162-0006           
                  72IV6003831                   
'@
$cases=@(
  @{name='receipt only';text=$receipt;ok=$true},
  @{name='closed day';text=($receipt+"`n"+$closure);ok=$true},
  @{name='wrong receipt number';text=($receipt.Replace('1162-0017','1162-0018')+"`n"+$closure);ok=$false},
  @{name='receipt date not borrowed from closure';text=($receipt.Replace('13-09','12-09')+"`n"+$closure);ok=$false},
  @{name='receipt serial not borrowed from closure';text=($receipt.Replace('3831','3832')+"`n"+$closure);ok=$false},
  @{name='wrong receipt total';text=($receipt.Replace('30,00','31,00')+"`n"+$closure);ok=$false},
  @{name='two closures on the same day, receipt between';text=($morning+"`n"+$receipt+"`n"+$closure);ok=$true},
  @{name='two closures on the same day, receipt first';text=($receipt+"`n"+$closure+"`n"+$morning);ok=$true},
  @{name='two closures, POS slip and Windows line endings';text=(($morning+"`n"+$receipt+"`n"+$slip+"`n"+$closure).Replace("`r",'').Replace("`n","`r`n"));ok=$true},
  @{name='two closures, other receipt number';text=($morning+"`n"+$receipt.Replace('1162-0017','1162-0016')+"`n"+$closure);ok=$false},
  @{name='two closures, receipt date not borrowed';text=($morning+"`n"+$receipt.Replace('13-09','12-09')+"`n"+$closure);ok=$false},
  @{name='two closures, receipt without date';text=($morning+"`n"+$receipt.Replace('13-09-2026 12:28','')+"`n"+$closure);ok=$false},
  @{name='two closures, receipt serial not borrowed';text=($morning+"`n"+$receipt.Replace('3831','3832')+"`n"+$closure);ok=$false},
  @{name='two closures, wrong receipt total';text=($morning+"`n"+$receipt.Replace('30,00','31,00')+"`n"+$closure);ok=$false},
  @{name='two closures, receipt without total';text=($morning+"`n"+$receipt.Replace('TOTALE COMPLESSIVO','TOTALE')+"`n"+$closure);ok=$false},
  @{name='two receipts between two closures';text=($morning+"`n"+$receipt+"`n"+$receipt.Replace('0017','0018')+"`n"+$closure);ok=$false},
  @{name='duplicate fiscal receipt';text=($receipt+"`n"+$receipt+"`n"+$closure);ok=$false},
  @{name='extra fiscal receipt after closure';text=($receipt+"`n"+$closure+"`n"+$receipt);ok=$false},
  @{name='other management document after receipt';text=($receipt+"`n"+$closure.Replace('di chiusura giornaliera','altro documento'));ok=$true},
  @{name='management document before receipt';text=($closure+"`n"+$receipt);ok=$true},
  @{name='later date line does not replace the receipt date';text=($receipt+"`n14-09-2026 15:00`n"+$closure);ok=$true},
  @{name='only closures, no receipt';text=($morning+"`n"+$closure);ok=$false}
)
foreach($case in $cases){
  $raw='<Service>'+$ack+'<EJ id="452">'+[Security.SecurityElement]::Escape($case.text)+'</EJ></Service>'
  $ok=$true
  try {Assert-ReprintJournal $raw $job} catch {$ok=$false}
  if($ok -ne $case.ok){throw ('Incorrect validation: '+$case.name)}
}
Write-Host ($cases.Count.ToString()+' closed-day reprint cases passed; target identity checks remain enforced.')
