param([string]$Python = "python")
$ErrorActionPreference = "Stop"
$root = Join-Path $env:LOCALAPPDATA 'FishRings/vision'
$venv = Join-Path $root 'py'
$worker = Join-Path $venv 'Scripts/python.exe'
$model = Join-Path $root 'ssd.onnx'
$hash = 'b8fba5e404077d4048d27fcd1667e85e27e192eb9bf51e696c46a3acd7d21058'
$uri = 'https://media.githubusercontent.com/media/onnx/models/main/validated/vision/object_detection_segmentation/ssd-mobilenetv1/model/ssd_mobilenet_v1_12.onnx'
New-Item -ItemType Directory -Force -Path $root | Out-Null
if (!(Test-Path -LiteralPath $worker)) {
    & $Python -m venv $venv
    if ($LASTEXITCODE -ne 0) { throw 'Could not create the local Python environment.' }
}
& $worker -c "import sys; assert sys.version_info >= (3,11), 'Python 3.11 or newer required'"
if ($LASTEXITCODE -ne 0) { throw 'Python 3.11 or newer is required.' }
& $worker -m pip install --disable-pip-version-check onnxruntime==1.32.0 numpy
if ($LASTEXITCODE -ne 0) { throw 'Local runtime installation failed.' }
if (!(Test-Path -LiteralPath $model)) {
    $download = Join-Path $root ('download-' + [guid]::NewGuid().ToString('N') + '.onnx')
    try {
        Invoke-WebRequest -UseBasicParsing -Uri $uri -OutFile $download
        if ((Get-FileHash -LiteralPath $download).Hash -ne $hash) { throw 'Model checksum mismatch.' }
        [IO.File]::Move($download, $model)
    } finally {
        if (Test-Path -LiteralPath $download) { Remove-Item -LiteralPath $download }
    }
}
if ((Get-FileHash -LiteralPath $model).Hash -ne $hash) { throw 'The existing model has a different checksum.' }
& $worker -I -c "import numpy, onnxruntime"
if ($LASTEXITCODE -ne 0) { throw 'The installed runtime could not start.' }
Write-Output 'Fish Rings local video recognition is ready. Open a new video visit in DSH.'
