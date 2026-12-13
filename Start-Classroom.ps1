param([switch]$Stop)

$ErrorActionPreference = 'Stop'
$runtime = Join-Path $PSScriptRoot '.classroom'
$stateFile = Join-Path $runtime 'state.json'
$port = 58761
$localUrl = "http://127.0.0.1:$port"

function Get-RecordedProcess($record) {
    $process = Get-Process -Id $record.id -ErrorAction SilentlyContinue
    if ($process -and $process.ProcessName -eq $record.name -and
        $process.StartTime.ToUniversalTime().Ticks.ToString() -eq $record.started) {
        return $process
    }
}

if (Test-Path -LiteralPath $stateFile) {
    $previous = Get-Content -Raw -LiteralPath $stateFile | ConvertFrom-Json
    if ($Stop) {
        foreach ($record in $previous.processes) {
            $process = Get-RecordedProcess $record
            if ($process) { Stop-Process -InputObject $process }
        }
        Remove-Item -LiteralPath $stateFile
        Write-Output 'FurEver Home classroom link stopped.'
        return
    }
    $active = @($previous.processes | ForEach-Object { Get-RecordedProcess $_ })
    if ($active.Count -eq 2) {
        Invoke-RestMethod -TimeoutSec 10 -Uri ($previous.url + '/api/auth/me') | Out-Null
        Write-Output $previous.url
        return
    }
    if ($active.Count) { throw 'Run Start-Classroom.ps1 -Stop before restarting.' }
}
if ($Stop) { return }

$node = (Get-Command node -CommandType Application).Source
$cloudflared = (Get-Command cloudflared -CommandType Application).Source
if (-not (Test-Path -LiteralPath (Join-Path $PSScriptRoot 'dist/index.html'))) {
    throw 'Run npm run build or pnpm build before starting the classroom server.'
}
New-Item -ItemType Directory -Path $runtime -Force | Out-Null
$env:NODE_ENV = 'production'
$env:HOST = '127.0.0.1'
$env:PORT = "$port"
$web = $tunnel = $null
try {
    $web = Start-Process -FilePath $node -ArgumentList '--import', 'tsx', 'server.ts' `
        -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -PassThru `
        -RedirectStandardOutput (Join-Path $runtime 'web.log') `
        -RedirectStandardError (Join-Path $runtime 'web-error.log')
    $ready = $false
    for ($attempt = 0; $attempt -lt 20; $attempt++) {
        if ($web.HasExited) { throw 'App exited. See .classroom/web-error.log.' }
        try {
            $session = Invoke-RestMethod -Uri "$localUrl/api/auth/me" -TimeoutSec 2
            $ready = $session.role -eq 'guest'
            if ($ready) { break }
        } catch { Start-Sleep -Milliseconds 500 }
    }
    if (-not $ready) { throw 'The local app did not respond.' }

    $tunnelLog = Join-Path $runtime 'tunnel-error.log'
    $tunnel = Start-Process -FilePath $cloudflared `
        -ArgumentList 'tunnel', '--no-autoupdate', '--protocol', 'http2', '--url', $localUrl `
        -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -PassThru `
        -RedirectStandardOutput (Join-Path $runtime 'tunnel.log') -RedirectStandardError $tunnelLog
    $publicUrl = $null
    for ($attempt = 0; $attempt -lt 30; $attempt++) {
        if ($tunnel.HasExited) { throw 'Tunnel exited. See .classroom/tunnel-error.log.' }
        $log = Get-Content -Raw -LiteralPath $tunnelLog -ErrorAction SilentlyContinue
        if ($log -match 'https://[a-z0-9-]+\.trycloudflare\.com') {
            $publicUrl = $Matches[0]
            break
        }
        Start-Sleep -Seconds 1
    }
    if (-not $publicUrl) { throw 'Cloudflare did not assign a link. See .classroom/tunnel-error.log.' }
    @{
        url = $publicUrl
        processes = @($tunnel, $web | ForEach-Object {
            @{ id = $_.Id; name = $_.ProcessName; started = $_.StartTime.ToUniversalTime().Ticks.ToString() }
        })
    } | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $stateFile -Encoding UTF8
    Write-Output $publicUrl
} catch {
    foreach ($process in @($tunnel, $web)) {
        if ($process -and -not $process.HasExited) { Stop-Process -InputObject $process }
    }
    throw
}
