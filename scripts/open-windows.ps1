param([switch]$Prepare,[string]$ProgressFile)
$ErrorActionPreference='Stop'
# A launch from PowerShell 7 can inherit incompatible module search paths.
# Use this process's built-in Windows PowerShell modules only.
$env:PSModulePath=Join-Path $PSHOME 'Modules'
$ProgressPreference='SilentlyContinue'
$projectRoot=Split-Path -Parent $PSScriptRoot
$runtimeRoot=Join-Path $projectRoot '.runtime'
$startupRoot=Join-Path $projectRoot 'runs\startup'
New-Item -ItemType Directory -Path $startupRoot -Force | Out-Null
$utf8=New-Object Text.UTF8Encoding($false)
function Save-Progress([string]$message,[string]$state='working',[string]$url='') {
 [IO.File]::WriteAllText($ProgressFile,(@{message=$message;state=$state;url=$url}|ConvertTo-Json -Compress),$utf8)
}
if($Prepare){
 $log=$ProgressFile+'.log'
 function Run-Hidden([string]$exe,[string[]]$arguments,[string]$directory=$projectRoot){
  $stamp=Join-Path $startupRoot ([Guid]::NewGuid().ToString('N'))
  $quoted=($arguments|ForEach-Object {'"'+$_+'"'}) -join ' '
  $p=Start-Process -FilePath $exe -ArgumentList $quoted -WorkingDirectory $directory -WindowStyle Hidden -RedirectStandardOutput ($stamp+'.out.log') -RedirectStandardError ($stamp+'.err.log') -Wait -PassThru
  foreach($file in @(($stamp+'.out.log'),($stamp+'.err.log'))){if(Test-Path -LiteralPath $file){[IO.File]::AppendAllText($log,[IO.File]::ReadAllText($file),$utf8)}}
  if($p.ExitCode -ne 0){throw ('准备未完成，退出码 '+$p.ExitCode+'。请点击查看准备日志，然后重新打开。')}
 }
 $mutex=$null;$owned=$false
 try{
  $hash=[Security.Cryptography.SHA256]::Create()
  $key=[BitConverter]::ToString($hash.ComputeHash([Text.Encoding]::UTF8.GetBytes($projectRoot))).Replace('-','')
  $hash.Dispose()
  $mutex=New-Object Threading.Mutex($false,('Local\FishRings-'+$key))
  Save-Progress '正在检查是否已经打开…'
  $owned=$mutex.WaitOne(120000)
  if(-not $owned){throw '另一个窗口还在准备，请稍后重新打开。'}
  $sessionPath=Join-Path $projectRoot 'claude-code\product\memory-tree\WORKBENCH-SESSION.json'
  if(Test-Path -LiteralPath $sessionPath){
   try{
    $saved=Get-Content -LiteralPath $sessionPath -Raw -Encoding UTF8|ConvertFrom-Json
    $uri=[Uri]$saved.url
    if($uri.Scheme -eq 'http' -and $uri.Host -eq '127.0.0.1'){
     $health=Invoke-RestMethod -Uri ($saved.url+'/health') -TimeoutSec 2
     if($health.app -eq 'fish-rings' -and $health.ui -eq 'P0-07' -and $health.pid -eq $saved.pid){Save-Progress '已打开，正在回到记忆页面。' 'ready' $saved.url;exit 0}
     if($health.app -eq 'fish-rings' -and $health.pid -eq $saved.pid -and $health.ui -ne 'P0-07'){
      Save-Progress '正在保存并关闭旧版本，随后打开新版…'
      $html=(Invoke-WebRequest -UseBasicParsing -Uri $saved.url -TimeoutSec 3).Content
      $match=[regex]::Match($html,"const token='([a-f0-9]+)'")
      if(-not $match.Success){throw '旧版还在运行，请在旧版记录页面点结束本次使用，再重新打开。'}
      Invoke-RestMethod -Method Post -Uri ($saved.url+'/api/close') -ContentType 'application/json' -Headers @{'X-Memfs-Token'=$match.Groups[1].Value;Origin=$saved.url} -Body '{}' -TimeoutSec 5|Out-Null
      for($i=0;$i -lt 40;$i++){Start-Sleep -Milliseconds 250;try{$alive=Invoke-RestMethod -Uri ($saved.url+'/health') -TimeoutSec 1}catch{break}}
     }
    }
   }catch{}
  }
  if(-not (Get-Command git -ErrorAction SilentlyContinue)){
   $gitDir=Join-Path $env:ProgramFiles 'Git\cmd'
   if(Test-Path -LiteralPath (Join-Path $gitDir 'git.exe')){$env:PATH=$gitDir+';'+$env:PATH}
   else{throw '还缺少 Git 这个保存版本的组件。点击安装 Git，按默认选项安装后，再双击打开。资料不会被改动。'}
  }
  New-Item -ItemType Directory -Path $runtimeRoot -Force|Out-Null
  $nodeDir=Join-Path $runtimeRoot 'node-v24.22.1-win-x64'
  $node=Join-Path $nodeDir 'node.exe'
  if(-not (Test-Path -LiteralPath $node)){
   Save-Progress '首次准备：正在下载运行组件。需要联网，资料不会上传。'
   $archive=Join-Path $runtimeRoot 'node-v24.22.1-win-x64.zip'
   [Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12
   Invoke-WebRequest -UseBasicParsing -Uri 'https://nodejs.org/dist/v24.22.1/node-v24.22.1-win-x64.zip' -OutFile $archive
   if((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash.ToLowerInvariant() -ne 'd2046d28c2c3dcd211ac5145c0bf30e2047ef9dfb306693c8c6e2eccd8b95fa5'){throw '下载校验没有通过，已停止准备。请重新打开再试。'}
   Expand-Archive -LiteralPath $archive -DestinationPath $runtimeRoot -Force
  }
  if((Get-FileHash -LiteralPath $node -Algorithm SHA256).Hash.ToLowerInvariant() -ne 'd702daa815eabbff763c7d3808e235cf031cf2ca70211b56847bc72f51e240e5'){throw '运行组件与固定版本不一致，已停止。请保留资料并反馈准备日志。'}
  $env:PATH=$nodeDir+';'+$env:PATH
  $npm=Join-Path $nodeDir 'node_modules\npm\bin\npm-cli.js'
  $npmPackage=Get-Content -LiteralPath (Join-Path $nodeDir 'node_modules\npm\package.json') -Raw|ConvertFrom-Json
  if($npmPackage.version -ne '11.19.1'){
   $npmRoot=Join-Path $runtimeRoot 'npm';$pinned=Join-Path $npmRoot 'node_modules\npm\bin\npm-cli.js'
   if(-not (Test-Path -LiteralPath $pinned)){Save-Progress '正在准备固定版本的安装组件…';Run-Hidden $node @($npm,'install','--prefix',$npmRoot,'--ignore-scripts','--no-audit','--no-fund','--registry=https://registry.npmjs.org/','npm@11.19.1')}
   $npm=$pinned
  }
  $locks=(Get-FileHash -LiteralPath (Join-Path $projectRoot 'package-lock.json')).Hash+(Get-FileHash -LiteralPath (Join-Path $projectRoot 'integrations\dsh\package-lock.json')).Hash
  $stampPath=Join-Path $runtimeRoot 'dependencies.stamp'
  if(-not (Test-Path -LiteralPath $stampPath) -or (Get-Content -LiteralPath $stampPath -Raw) -ne $locks -or -not ((Test-Path -LiteralPath (Join-Path $projectRoot 'node_modules\better-sqlite3\prebuilds\win32-x64.node')) -or (Test-Path -LiteralPath (Join-Path $projectRoot 'node_modules\better-sqlite3\build\Release\better_sqlite3.node'))) -or -not (Test-Path -LiteralPath (Join-Path $projectRoot 'integrations\dsh\node_modules\@deepseek-ai\dsh-agent-loop'))){
   Save-Progress '首次准备：正在安装记忆存储组件，可能需要几分钟…'
   Run-Hidden $node @($npm,'ci','--no-audit','--no-fund')
   Save-Progress '正在准备 DSH 隔离检查组件…'
   Run-Hidden $node @($npm,'ci','--ignore-scripts','--no-audit','--no-fund') (Join-Path $projectRoot 'integrations\dsh')
   [IO.File]::WriteAllText($stampPath,$locks,$utf8)
  }
  Save-Progress '正在核对底座并准备记忆页面…'
  Run-Hidden $node @('scripts/check-environment.mjs')
  Run-Hidden $node @('scripts/tasks.mjs','build')
  $serverLog=Join-Path $startupRoot ('server-'+[Guid]::NewGuid().ToString('N'))
  $server=Start-Process -FilePath $node -ArgumentList 'scripts/tasks.mjs start' -WorkingDirectory $projectRoot -WindowStyle Hidden -RedirectStandardOutput ($serverLog+'.out.log') -RedirectStandardError ($serverLog+'.err.log') -PassThru
  Save-Progress '记忆页面正在打开…'
  for($i=0;$i -lt 60;$i++){
   Start-Sleep -Milliseconds 500
   if($server.HasExited){throw ('页面未启动，请查看 '+$serverLog+'.err.log')}
   try{
    $s=Get-Content -LiteralPath $sessionPath -Raw -Encoding UTF8|ConvertFrom-Json
    if(([Uri]$s.url).Host -ne '127.0.0.1' -or ([Uri]$s.url).Scheme -ne 'http'){continue}
    $health=Invoke-RestMethod -Uri ($s.url+'/health') -TimeoutSec 1
    if($health.app -eq 'fish-rings' -and $health.pid -eq $s.pid -and $health.ui -eq 'P0-07'){Save-Progress '准备好了。' 'ready' $s.url;exit 0}
   }catch{}
  }
  throw '页面启动超时。资料仍在本机，请查看准备日志。'
 }catch{Save-Progress $_.Exception.Message 'error';[IO.File]::AppendAllText($log,($_|Out-String),$utf8);exit 1}
 finally{if($mutex){if($owned){$mutex.ReleaseMutex()};$mutex.Dispose()}}
}
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[Windows.Forms.Application]::EnableVisualStyles()
$form=New-Object Windows.Forms.Form
$form.Text='鱼的年轮';$form.Size=New-Object Drawing.Size(560,290);$form.StartPosition='CenterScreen';$form.FormBorderStyle='FixedDialog';$form.MaximizeBox=$false
$form.Font=New-Object Drawing.Font('Microsoft YaHei UI',10)
$title=New-Object Windows.Forms.Label
$title.Text='正在打开鱼的年轮';$title.Font=New-Object Drawing.Font('Microsoft YaHei UI',16);$title.SetBounds(25,22,500,40)
$message=New-Object Windows.Forms.Label
$message.Text='首次使用会自动准备组件，以后双击即可打开。';$message.SetBounds(25,78,490,80)
$bar=New-Object Windows.Forms.ProgressBar
$bar.Style='Marquee';$bar.SetBounds(25,163,490,12)
$logs=New-Object Windows.Forms.Button
$logs.Text='查看准备日志';$logs.SetBounds(25,195,140,36)
$git=New-Object Windows.Forms.Button
$git.Text='安装 Git';$git.SetBounds(178,195,110,36)
$git.Add_Click({Start-Process 'https://git-scm.com/downloads/win'})
$form.Controls.AddRange(@($title,$message,$bar,$logs,$git))
$ProgressFile=Join-Path $startupRoot ('prepare-'+[Guid]::NewGuid().ToString('N')+'.json')
$logs.Add_Click({if(Test-Path -LiteralPath ($ProgressFile+'.log')){Start-Process notepad.exe -ArgumentList ('"'+$ProgressFile+'.log"') -WindowStyle Normal}})
$prepareProcess=Start-Process powershell.exe -ArgumentList ('-NoProfile -ExecutionPolicy Bypass -File "'+$PSCommandPath+'" -Prepare -ProgressFile "'+$ProgressFile+'"') -WindowStyle Hidden -PassThru
$timer=New-Object Windows.Forms.Timer
$timer.Interval=400
$timer.Add_Tick({
 try{
  if(Test-Path -LiteralPath $ProgressFile){
   $p=Get-Content -LiteralPath $ProgressFile -Raw -Encoding UTF8|ConvertFrom-Json
   $message.Text=$p.message
   if($p.state -eq 'ready'){$timer.Stop();Start-Process $p.url;$form.Close()}
   elseif($p.state -eq 'error'){$timer.Stop();$bar.Style='Blocks';$title.Text='还差一步，暂时没有打开'}
  }elseif($prepareProcess.HasExited){$timer.Stop();$message.Text='准备进程未能启动。请确认仓库完整后重新打开。';$bar.Style='Blocks'}
 }catch{}
})
$timer.Start();[void]$form.ShowDialog();$timer.Dispose()
