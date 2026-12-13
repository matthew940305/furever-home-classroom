param([switch]$Stop)

$ErrorActionPreference = 'Stop'
$runtime = Join-Path $PSScriptRoot '.classroom'
$stateFile = Join-Path $runtime 'state.json'
$namedConfig = Join-Path $runtime 'tunnel.yml'
$flaskActive = Test-Path -LiteralPath (Join-Path $runtime 'flask-active')
$flaskLauncher = Join-Path $PSScriptRoot 'Start-FlaskOrigin.ps1'
$flaskPort = Join-Path $runtime 'flask-port'
$port = if ($flaskActive -and (Test-Path -LiteralPath $flaskPort)) {
    [int](Get-Content -Raw -LiteralPath $flaskPort).Trim()
} elseif ($flaskActive) { 58763 } else { 58761 }
$localUrl = "http://127.0.0.1:$port"
$namedUrl = $null
$tunnelId = $null
$reusedWeb = $null
$fallbackProcesses = @()

function Test-Classroom($url) {
    if ($flaskActive) {
        $page = Invoke-WebRequest -UseBasicParsing -TimeoutSec 10 -Uri $url
        return $page.StatusCode -eq 200 -and $page.Content -match 'FurEver Home'
    }
    $identity = Invoke-RestMethod -TimeoutSec 10 -Uri ($url + '/api/auth/me')
    return $identity.role -eq 'guest'
}

function Get-RecordedProcess($record) {
    if (-not $record) { return }
    $process = Get-Process -Id $record.id -ErrorAction SilentlyContinue
    if ($process -and $process.ProcessName -eq $record.name -and
        $process.StartTime.ToUniversalTime().Ticks.ToString() -eq $record.started) {
        return $process
    }
}

if (-not $Stop -and (Test-Path -LiteralPath $namedConfig)) {
    $configuration = Get-Content -Raw -LiteralPath $namedConfig
    $route = [regex]::Match($configuration, '(?m)^\s*- hostname:\s*([a-z0-9.-]+)\s*$')
    $identity = [regex]::Match($configuration, '(?m)^tunnel:\s*([0-9a-f-]{36})\s*$')
    if (-not $route.Success -or -not $identity.Success) { throw 'Invalid named tunnel configuration.' }
    $namedUrl = "https://$($route.Groups[1].Value)"
    $tunnelId = $identity.Groups[1].Value
}

if (Test-Path -LiteralPath $stateFile) {
    $previous = Get-Content -Raw -LiteralPath $stateFile | ConvertFrom-Json
    if ($Stop) {
        foreach ($record in (@($previous.processes) + @($previous.fallbackProcesses))) {
            $process = Get-RecordedProcess $record
            if ($process) { Stop-Process -InputObject $process }
        }
        if ($flaskActive) { & $flaskLauncher -Stop }
        Remove-Item -LiteralPath $stateFile
        Write-Output 'FurEver Home classroom link stopped.'
        return
    }
    $fallbackProcesses = @($previous.fallbackProcesses | Where-Object { Get-RecordedProcess $_ })
    $active = @($previous.processes | ForEach-Object { Get-RecordedProcess $_ })
    if ($active.Count -eq 2 -and (-not $namedUrl -or $previous.url -eq $namedUrl)) {
        if (-not (Test-Classroom $previous.url)) { throw 'Classroom homepage did not respond as expected.' }
        Write-Output $previous.url
        return
    }
    if ($namedUrl -and $previous.url -match '^https://[a-z0-9-]+\.trycloudflare\.com$') {
        $reusedWeb = $active | Where-Object ProcessName -eq 'node'
        $fallbackProcesses += @($previous.processes | Where-Object {
            $_.name -eq 'cloudflared' -and (Get-RecordedProcess $_)
        })
    } elseif ($active.Count) {
        throw 'Run Start-Classroom.ps1 -Stop before restarting.'
    }
}
if ($Stop) { return }

$cloudflared = (Get-Command cloudflared -CommandType Application).Source
if (-not $flaskActive) {
    $node = (Get-Command node -CommandType Application).Source
    if (-not (Test-Path -LiteralPath (Join-Path $PSScriptRoot 'dist/index.html'))) {
        throw 'Run npm run build or pnpm build before starting the classroom server.'
    }
}
New-Item -ItemType Directory -Path $runtime -Force | Out-Null
$env:NODE_ENV = 'production'
$env:HOST = '127.0.0.1'
$env:PORT = "$port"
$web = $reusedWeb
$tunnel = $null
try {
    if (-not $web) {
        if ($flaskActive) {
            $web = & $flaskLauncher
        } else {
            $web = Start-Process -FilePath $node -ArgumentList '--import', 'tsx', 'server.ts' `
                -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -PassThru `
                -RedirectStandardOutput (Join-Path $runtime 'web.log') `
                -RedirectStandardError (Join-Path $runtime 'web-error.log')
        }
    }
    $ready = $false
    for ($attempt = 0; $attempt -lt 20; $attempt++) {
        if ($web.HasExited) { throw 'App exited. See .classroom/web-error.log.' }
        try {
            $ready = Test-Classroom $localUrl
            if ($ready) { break }
        } catch { Start-Sleep -Milliseconds 500 }
    }
    if (-not $ready) { throw 'The local app did not respond.' }

    $tunnelArgs = @('tunnel', '--no-autoupdate', '--protocol', 'http2')
    if ($tunnelId) {
        $tunnelArgs += @('--config', ('"' + $namedConfig + '"'), 'run', $tunnelId)
        $logPrefix = 'named-tunnel'
    } else {
        $tunnelArgs += @('--url', $localUrl)
        $logPrefix = 'tunnel'
    }
    $tunnelLog = Join-Path $runtime "$logPrefix-error.log"
    $tunnel = Start-Process -FilePath $cloudflared `
        -ArgumentList $tunnelArgs `
        -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -PassThru `
        -RedirectStandardOutput (Join-Path $runtime "$logPrefix.log") -RedirectStandardError $tunnelLog
    $publicUrl = $null
    for ($attempt = 0; $attempt -lt 30; $attempt++) {
        if ($tunnel.HasExited) { throw "Tunnel exited. See $tunnelLog." }
        $log = Get-Content -Raw -LiteralPath $tunnelLog -ErrorAction SilentlyContinue
        if ($tunnelId -and $log -match 'Registered tunnel connection') {
            $publicUrl = $namedUrl
            break
        }
        if (-not $tunnelId -and $log -match 'https://[a-z0-9-]+\.trycloudflare\.com') {
            $publicUrl = $Matches[0]
            break
        }
        Start-Sleep -Seconds 1
    }
    if (-not $publicUrl) { throw "Cloudflare Tunnel did not connect. See $tunnelLog." }
    @{
        url = $publicUrl
        fallbackProcesses = $fallbackProcesses
        processes = @($tunnel, $web | ForEach-Object {
            @{ id = $_.Id; name = $_.ProcessName; started = $_.StartTime.ToUniversalTime().Ticks.ToString() }
        })
    } | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $stateFile -Encoding UTF8
    Write-Output $publicUrl
} catch {
    foreach ($process in @($tunnel, $(if (-not $reusedWeb) { $web }))) {
        if ($process -and -not $process.HasExited) { Stop-Process -InputObject $process }
    }
    if ($flaskActive) { & $flaskLauncher -Stop }
    throw
}
