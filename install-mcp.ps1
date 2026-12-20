# Buzz Tool MCP installer for Claude Desktop, Codex & Antigravity (Windows).
# Usage:
#   $env:BUZZ_CLIENT='codex'; $env:BUZZ_PAIRING_CODE='BUZZ-XXXX-XXXX'; irm <url> | iex
# Keep this file ASCII only: Windows PowerShell 5.1 misreads UTF-8 without BOM.
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$baseUrl = 'https://raw.githubusercontent.com/ducmanh1808/buzz-tool-release/main'
if ($env:BUZZ_MCP_BASE_URL) { $baseUrl = $env:BUZZ_MCP_BASE_URL }

$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
if (-not $nodeCmd) {
    Write-Host ""
    Write-Host "Chua cai Node.js (>= 18). Tai tai: https://nodejs.org" -ForegroundColor Yellow
    Write-Host "Sau khi cai Node.js, mo lai PowerShell va chay lai lenh nay."
    return
}

$tmp = Join-Path $env:TEMP ("buzz-install-mcp-" + [guid]::NewGuid() + ".mjs")
try {
    $ts = (Get-Date).Ticks
    Invoke-WebRequest "$baseUrl/install-mcp.mjs?t=$ts" -OutFile $tmp -UseBasicParsing
    [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
    & $nodeCmd.Source $tmp
    if ($LASTEXITCODE -ne 0) {
        throw "Cai dat that bai (ma loi $LASTEXITCODE)."
    }
}
finally {
    if (Test-Path $tmp) { Remove-Item $tmp -Force -ErrorAction SilentlyContinue }
}
