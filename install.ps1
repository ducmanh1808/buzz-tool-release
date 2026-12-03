# Buzz Tool installer / updater (Windows).
# Usage: irm <link-to-this-file> | iex
# Keep this file ASCII only: Windows PowerShell 5.1 misreads UTF-8 without BOM.
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$url  = 'https://raw.githubusercontent.com/ducmanh1808/buzz-tool-release/main/buzz-tool.zip'   # TODO: direct link to the extension zip
if ($env:BUZZ_ZIP_URL) { $url = $env:BUZZ_ZIP_URL }   # override for local testing
$dir  = Join-Path $env:LOCALAPPDATA 'BuzzExtension'
$work = Join-Path $env:TEMP ([guid]::NewGuid())
$out  = Join-Path $work 'out'

try {
    New-Item -ItemType Directory $work | Out-Null
    Invoke-WebRequest $url -OutFile "$work\ext.zip" -UseBasicParsing
    Expand-Archive "$work\ext.zip" $out

    # Validate before touching the installed copy.
    if (-not (Test-Path "$out\manifest.json")) { throw 'Downloaded file is not a valid extension package.' }
    $new = (Get-Content "$out\manifest.json" -Raw | ConvertFrom-Json).version

    $old = $null
    if (Test-Path "$dir\manifest.json") {
        $old = (Get-Content "$dir\manifest.json" -Raw | ConvertFrom-Json).version
    }

    if ($old -eq $new) {
        Write-Host "Da tai san ban moi nhat ($new)."
    } else {
        New-Item -ItemType Directory $dir -Force | Out-Null
        Remove-Item "$dir\*" -Recurse -Force
        Copy-Item "$out\*" $dir -Recurse
        Write-Host "Da tai ban $new."
        if ($old) { Write-Host "CAP NHAT: mo chrome://extensions va bam Reload tren Buzz Tool." }
    }

    Write-Host ""
    Write-Host "Thu muc extension: $dir"
    Write-Host ""
    Write-Host "NEU CHUA THEM VAO CHROME:"
    Write-Host "1. Mo Chrome, go vao thanh dia chi: chrome://extensions roi nhan Enter."
    Write-Host "2. Bat Developer mode (goc tren ben phai)."
    Write-Host "3. Bam Load unpacked (goc tren ben trai)."
    Write-Host "4. Dan duong dan o tren vao o Folder, nhan Enter, bam Select Folder."
    Write-Host "(Duong dan da duoc copy san. Neu mat, boi den dong 'Thu muc extension' roi nhan Enter de copy,"
    Write-Host " hoac go: %LOCALAPPDATA%\BuzzExtension)"

    # Convenience only: the steps above work even if this fails.
    try { Set-Clipboard $dir } catch { Write-Host "Khong copy duoc, hay go duong dan bang tay." }

    $guide = Join-Path $dir 'huong-dan.html'
    if (Test-Path $guide) {
        Write-Host ""
        Write-Host "Huong dan co hinh: $guide"
        if ((Read-Host 'Mo huong dan co hinh? (Y/n)') -notmatch '^\s*n') { Start-Process $guide }
    }
}
finally {
    if (Test-Path $work) { Remove-Item $work -Recurse -Force }
}
