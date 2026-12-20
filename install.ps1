# Buzz Tool installer / updater (Windows).
# Usage: irm <link-to-this-file> | iex
# Keep this file ASCII only: Windows PowerShell 5.1 misreads UTF-8 without BOM.
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$url  = 'https://raw.githubusercontent.com/ducmanh1808/buzz-tool-release/main/buzz-tool.zip'   # TODO: direct link to the extension zip
if ($env:BUZZ_ZIP_URL) { $url = $env:BUZZ_ZIP_URL }   # override for local testing
$baseUrl    = $url.Substring(0, $url.LastIndexOf('/'))
$versionUrl = "$baseUrl/version.json"
$dir        = Join-Path $env:LOCALAPPDATA 'BuzzExtension'
$updaterDir = Join-Path $env:LOCALAPPDATA 'BuzzExtensionUpdater'
$work       = Join-Path $env:TEMP ([guid]::NewGuid())
$out        = Join-Path $work 'out'

function Sync-BuzzMcp($extDir) {
    $mcpTarget = Join-Path $env:USERPROFILE '.buzz-tool\mcp\buzz-tool-mcp.mjs'
    $codexZip  = Join-Path $extDir 'buzz-tool-codex.zip'
    if (-not (Test-Path $mcpTarget) -or -not (Test-Path $codexZip)) { return $false }
    $mcpWork = Join-Path $env:TEMP ([guid]::NewGuid())
    try {
        Expand-Archive -Path $codexZip -DestinationPath $mcpWork -Force
        $mcpSrc = Join-Path $mcpWork 'buzz-tool-codex\buzz-tool-mcp.mjs'
        if (Test-Path $mcpSrc) {
            Copy-Item -Path $mcpSrc -Destination $mcpTarget -Force
            return $true
        }
        return $false
    } catch {
        return $false
    } finally {
        if (Test-Path $mcpWork) { Remove-Item $mcpWork -Recurse -Force }
    }
}

function Register-BuzzNativeUpdater($manifestUrl, $extDir, $hostDir) {
    # Remove any legacy background scheduled task from earlier versions.
    try {
        Unregister-ScheduledTask -TaskName 'BuzzToolAutoUpdate' -Confirm:$false -ErrorAction SilentlyContinue | Out-Null
    } catch { }

    try {
        New-Item -ItemType Directory $hostDir -Force | Out-Null
        $oldTaskScript = Join-Path $hostDir 'update.ps1'
        if (Test-Path $oldTaskScript) { Remove-Item $oldTaskScript -Force -ErrorAction SilentlyContinue }

        $hostPs1 = Join-Path $hostDir 'host.ps1'
        $hostBat = Join-Path $hostDir 'host.bat'
        $hostManifest = Join-Path $hostDir 'com.buzztool.updater.json'
        $escUrl = $manifestUrl.Replace("'", "''")
        $escDir = $extDir.Replace("'", "''")

        $hostBody = @"
`$ErrorActionPreference = 'Stop'
`$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
`$versionUrl = '$escUrl'
`$extDir     = '$escDir'
`$hostName   = 'com.buzztool.updater'

function Read-NativeMessage {
    `$stdin = [Console]::OpenStandardInput()
    `$lenBuf = New-Object byte[] 4
    `$lenOffset = 0
    while (`$lenOffset -lt 4) {
        `$chunk = `$stdin.Read(`$lenBuf, `$lenOffset, 4 - `$lenOffset)
        if (`$chunk -le 0) { return `$null }
        `$lenOffset += `$chunk
    }
    `$len = [BitConverter]::ToInt32(`$lenBuf, 0)
    if (`$len -le 0 -or `$len -gt 1048576) { return `$null }
    `$msgBuf = New-Object byte[] `$len
    `$offset = 0
    while (`$offset -lt `$len) {
        `$chunk = `$stdin.Read(`$msgBuf, `$offset, `$len - `$offset)
        if (`$chunk -le 0) { break }
        `$offset += `$chunk
    }
    `$json = [Text.Encoding]::UTF8.GetString(`$msgBuf, 0, `$offset)
    return (`$json | ConvertFrom-Json)
}

function Write-NativeMessage(`$obj) {
    `$json = (`$obj | ConvertTo-Json -Compress -Depth 4)
    `$bytes = [Text.Encoding]::UTF8.GetBytes(`$json)
    `$lenBytes = [BitConverter]::GetBytes([int]`$bytes.Length)
    `$stdout = [Console]::OpenStandardOutput()
    `$stdout.Write(`$lenBytes, 0, 4)
    `$stdout.Write(`$bytes, 0, `$bytes.Length)
    `$stdout.Flush()
}

try {
    `$req = Read-NativeMessage
    if (`$null -eq `$req -or `$req.action -eq 'ping') {
        Write-NativeMessage @{ ok = `$true; host = `$hostName }
        exit 0
    }
    if (`$req.action -ne 'update') {
        Write-NativeMessage @{ ok = `$false; error = 'Unknown action' }
        exit 0
    }
    `$work = Join-Path `$env:TEMP ([guid]::NewGuid())
    `$out  = Join-Path `$work 'out'
    try {
        `$stamp = [DateTime]::UtcNow.Ticks
        `$remote = Invoke-RestMethod -Uri "`${versionUrl}?t=`${stamp}" -TimeoutSec 15 -UseBasicParsing
        if (-not `$remote.version -or -not `$remote.zip_url) {
            throw 'Invalid version manifest'
        }
        if ([string]`$remote.zip_url -notmatch '^https://') {
            throw 'Invalid zip_url'
        }
        if ([string]`$remote.zip_sha256 -notmatch '^[a-fA-F0-9]{64}$') {
            throw 'Missing or invalid zip_sha256'
        }
        New-Item -ItemType Directory `$work -Force | Out-Null
        `$tmpZip = Join-Path `$work 'ext.zip'
        Invoke-WebRequest -Uri `$remote.zip_url -OutFile `$tmpZip -TimeoutSec 90 -UseBasicParsing | Out-Null
        `$actual = (Get-FileHash -Path `$tmpZip -Algorithm SHA256).Hash.ToLower()
        if (`$actual -ne ([string]`$remote.zip_sha256).ToLower()) {
            throw 'SHA-256 mismatch'
        }
        Expand-Archive -Path `$tmpZip -DestinationPath `$out -Force | Out-Null
        if (-not (Test-Path (Join-Path `$out 'manifest.json'))) {
            throw 'Downloaded file is not a valid extension package'
        }
        New-Item -ItemType Directory `$extDir -Force | Out-Null
        `$backup = Join-Path `$work 'backup'
        `$hasBackup = `$false
        if ((Get-ChildItem -Path `$extDir -Force | Measure-Object).Count -gt 0) {
            New-Item -ItemType Directory `$backup -Force | Out-Null
            Copy-Item (Join-Path `$extDir '*') `$backup -Recurse -Force | Out-Null
            `$hasBackup = `$true
        }
        try {
            Copy-Item (Join-Path `$out '*') `$extDir -Recurse -Force | Out-Null
            `$outResolved = (Resolve-Path `$out).Path.TrimEnd('\') + '\'
            `$extResolved = (Resolve-Path `$extDir).Path.TrimEnd('\') + '\'
            `$expectedFiles = @{}
            foreach (`$item in (Get-ChildItem -Path `$out -Recurse -Force)) {
                `$rel = `$item.FullName.Substring(`$outResolved.Length)
                `$expectedFiles[`$rel.ToLower()] = `$true
            }
            foreach (`$existing in (Get-ChildItem -Path `$extDir -Recurse -Force | Sort-Object { `$_.FullName.Length } -Descending)) {
                `$rel = `$existing.FullName.Substring(`$extResolved.Length)
                if (-not `$expectedFiles.ContainsKey(`$rel.ToLower())) {
                    Remove-Item -LiteralPath `$existing.FullName -Recurse -Force -ErrorAction SilentlyContinue | Out-Null
                }
            }
        } catch {
            if (`$hasBackup) {
                Copy-Item (Join-Path `$backup '*') `$extDir -Recurse -Force -ErrorAction SilentlyContinue | Out-Null
            }
            throw
        }
        `$mcpUpdated = `$false
        try {
            `$mcpTarget = Join-Path `$env:USERPROFILE '.buzz-tool\mcp\buzz-tool-mcp.mjs'
            `$codexZip  = Join-Path `$extDir 'buzz-tool-codex.zip'
            if ((Test-Path `$mcpTarget) -and (Test-Path `$codexZip)) {
                `$mcpWork = Join-Path `$work 'mcp'
                Expand-Archive -Path `$codexZip -DestinationPath `$mcpWork -Force | Out-Null
                `$mcpSrc = Join-Path `$mcpWork 'buzz-tool-codex\buzz-tool-mcp.mjs'
                if (Test-Path `$mcpSrc) {
                    Copy-Item -Path `$mcpSrc -Destination `$mcpTarget -Force | Out-Null
                    `$mcpUpdated = `$true
                }
            }
        } catch {
            `$mcpUpdated = `$false
        }
        Write-NativeMessage @{ ok = `$true; version = [string]`$remote.version; mcpUpdated = `$mcpUpdated }
    } finally {
        if (Test-Path `$work) { Remove-Item `$work -Recurse -Force -ErrorAction SilentlyContinue | Out-Null }
    }
} catch {
    Write-NativeMessage @{ ok = `$false; error = [string]`$_.Exception.Message }
}
"@
        [IO.File]::WriteAllText($hostPs1, $hostBody, [Text.Encoding]::ASCII)

        $batBody = "@echo off`r`npowershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File `"%~dp0host.ps1`"`r`n"
        [IO.File]::WriteAllText($hostBat, $batBody, [Text.Encoding]::ASCII)

        $escBat = $hostBat.Replace('\', '\\').Replace('"', '\"')
        $manifestJson = "{`n  `"name`": `"com.buzztool.updater`",`n  `"description`": `"Buzz Tool on-demand updater`",`n  `"path`": `"$escBat`",`n  `"type`": `"stdio`",`n  `"allowed_origins`": [`n    `"chrome-extension://lpogmpkloljcbkjmaaofdocmnmdnkgll/`"`n  ]`n}`n"
        # Write UTF-8 without BOM so Chrome's Native Messaging parser accepts the file.
        [IO.File]::WriteAllText($hostManifest, $manifestJson, (New-Object System.Text.UTF8Encoding($false)))

        foreach ($regRoot in @(
            'HKCU:\Software\Google\Chrome\NativeMessagingHosts\com.buzztool.updater',
            'HKCU:\Software\Microsoft\Edge\NativeMessagingHosts\com.buzztool.updater'
        )) {
            New-Item -Path $regRoot -Force | Out-Null
            Set-ItemProperty -Path $regRoot -Name '(Default)' -Value $hostManifest | Out-Null
        }

        Write-Host "Da cai dat bo cap nhat theo yeu cau (chi tai khi ban bam nut Cap nhat tren popup)."
    } catch {
        Write-Host "Khong dang ky duoc cap nhat 1-click (van dung binh thuong)."
    }
}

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

    # Always rewrite the files, so a copy with the same version but missing files gets repaired.
    New-Item -ItemType Directory $dir -Force | Out-Null
    Remove-Item "$dir\*" -Recurse -Force
    Copy-Item "$out\*" $dir -Recurse
    $null = Sync-BuzzMcp $dir
    Write-Host "Da tai ban $new."
    if ($old) { Write-Host "DA CAI TRUOC DO: mo chrome://extensions va bam Reload tren Buzz Tool (tu ban nay tro di co the cap nhat 1-click tu popup)." }

    Register-BuzzNativeUpdater $versionUrl $dir $updaterDir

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
        Start-Process $guide
    }
}
finally {
    if (Test-Path $work) { Remove-Item $work -Recurse -Force }
}
