param([Parameter(Mandatory=$true)][string]$ExpectedComputerName)
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
if($env:COMPUTERNAME -ine $ExpectedComputerName -or $env:COMPUTERNAME -notmatch 'ENGCORE'){throw 'Target computer does not match ENGCORE.'}
$projectRoot=Split-Path -Parent $PSScriptRoot
$node=Join-Path $projectRoot '.runtime/node-v24.22.1-win-x64/node.exe'
if(-not (Test-Path -LiteralPath $node)){throw 'Prepare the pinned project runtime first with open-windows.ps1 -Prepare.'}
$stamp=Get-Date -Format 'yyyyMMdd-HHmmss'
$proofRoot=Join-Path $projectRoot ('runs/engcore-validation/'+$stamp)
New-Item -ItemType Directory -Path $proofRoot -Force | Out-Null
$receipt=[ordered]@{machine=$env:COMPUTERNAME;startedAt=(Get-Date).ToUniversalTime().ToString('o');root=$projectRoot;sourceManifest=(Get-FileHash -LiteralPath (Join-Path $projectRoot 'baseline/source-release.json') -Algorithm SHA256).Hash.ToLowerInvariant();node=(& $node --version);steps=@();realModel='not_run';qq='not_run';gui='not_run';formalAcceptance='not_run'}
$failed=$false
try{
 foreach($step in @('build','core','runner','product','dsh')){
  $out=Join-Path $proofRoot ($step+'.log');$err=Join-Path $proofRoot ($step+'.err.log')
  $p=Start-Process -FilePath $node -ArgumentList @('scripts/tasks.mjs',$step) -WorkingDirectory $projectRoot -WindowStyle Hidden -RedirectStandardOutput $out -RedirectStandardError $err -Wait -PassThru
  $receipt.steps+=@{name=$step;exitCode=$p.ExitCode;stdout=$out;stderr=$err}
  if($p.ExitCode -ne 0){$failed=$true;if($step -eq 'build'){throw 'Build failed; runtime tests not run'}}
 }
}catch{$failed=$true;$receipt.error=$_.Exception.Message}
finally{$receipt.finishedAt=(Get-Date).ToUniversalTime().ToString('o');$receipt.result=if($failed){'failed'}else{'synthetic_regressions_passed'};[IO.File]::WriteAllText((Join-Path $proofRoot 'RECEIPT.json'),($receipt|ConvertTo-Json -Depth 8),(New-Object Text.UTF8Encoding($false)));Write-Output $proofRoot}
if($failed){exit 1}
