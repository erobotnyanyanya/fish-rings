$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
Add-Type -AssemblyName System.Speech
$installed = @([System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers())
$preferred = $installed | Where-Object { $_.Culture.Name -eq 'zh-CN' } | Select-Object -First 1
if (!$preferred) { $preferred = $installed | Select-Object -First 1 }
if (!$preferred) { Write-Output '{"status":"unavailable"}'; exit }
$engine = New-Object System.Speech.Recognition.SpeechRecognitionEngine($preferred)
try {
  $bytes = [Convert]::FromBase64String([Console]::In.ReadToEnd())
  $stream = New-Object IO.MemoryStream(,$bytes)
  $engine.LoadGrammar((New-Object System.Speech.Recognition.DictationGrammar))
  $engine.SetInputToWaveStream($stream)
  $words = @()
  while ($true) {
    try { $result = $engine.Recognize() }
    catch [InvalidOperationException] {
      if ($stream.Position -ge $stream.Length -and $words.Count -gt 0) { break }
      throw
    }
    if (!$result) { break }
    if ($result.Text) { $words += $result.Text }
  }
  $transcript = ($words -join ' ').Trim()
  $status = if ($transcript) { 'preview' } else { 'unrecognized' }
  @{status=$status;text=$transcript;language=$preferred.Culture.Name} | ConvertTo-Json -Compress
} finally {
  $engine.Dispose()
  if ($stream) { $stream.Dispose() }
}
