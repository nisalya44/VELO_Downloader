param([Parameter(Mandatory=$true)][string]$Dest)
# Downloads VELO's extraction tools from their official GitHub releases.
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 -bor [Net.SecurityProtocolType]::Tls13
$ProgressPreference = 'SilentlyContinue'
New-Item -ItemType Directory -Force -Path $Dest | Out-Null
$tmp = Join-Path ([IO.Path]::GetTempPath()) ("velo-" + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path $tmp | Out-Null
$failed = 0

function Get-File($url, $out) {
  for ($i = 1; $i -le 3; $i++) {
    try { Invoke-WebRequest -Uri $url -OutFile $out -UseBasicParsing; return }
    catch { if ($i -eq 3) { throw }; Start-Sleep -Seconds 2 }
  }
}
function Install-Zip($name, $url, $inner) {
  if (Test-Path (Join-Path $Dest $inner)) { Write-Host "$name already installed."; return }
  Write-Host "Downloading $name..."
  $zip = Join-Path $tmp "$name.zip"
  Get-File $url $zip
  $dir = Join-Path $tmp $name
  Expand-Archive -Path $zip -DestinationPath $dir -Force
  $found = Get-ChildItem -Path $dir -Recurse -Filter $inner | Select-Object -First 1
  if (-not $found) { throw "$inner not found in $name archive" }
  Copy-Item $found.FullName (Join-Path $Dest $inner) -Force
  Write-Host "$name installed."
}

try {
  if (-not (Test-Path (Join-Path $Dest 'yt-dlp.exe'))) {
    Write-Host 'Downloading yt-dlp...'
    Get-File 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe' (Join-Path $Dest 'yt-dlp.exe')
    Write-Host 'yt-dlp installed.'
  }
} catch { Write-Host "yt-dlp failed: $_"; $failed++ }
try { Install-Zip 'ffmpeg' 'https://github.com/yt-dlp/FFmpeg-Builds/releases/latest/download/ffmpeg-master-latest-win64-gpl.zip' 'ffmpeg.exe' } catch { Write-Host "ffmpeg failed: $_"; $failed++ }
try { Install-Zip 'deno' 'https://github.com/denoland/deno/releases/latest/download/deno-x86_64-pc-windows-msvc.zip' 'deno.exe' } catch { Write-Host "deno failed: $_"; $failed++ }

Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
exit $failed
