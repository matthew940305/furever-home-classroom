param([switch]$DatabaseOnly, [switch]$Stop, [string]$BootstrapFile)

$ErrorActionPreference = 'Stop'
$runtime = Join-Path $PSScriptRoot '.classroom'
$statePath = Join-Path $runtime 'flask-origin.json'
$portPath = Join-Path $runtime 'flask-port'
$port = if (Test-Path -LiteralPath $portPath) { [int](Get-Content -Raw -LiteralPath $portPath).Trim() } else { 58763 }
$mysqlBase = 'C:/Program Files/MySQL/MySQL Server 8.0'
$mysql = Join-Path $mysqlBase 'bin/mysqld.exe'
$dataDir = Join-Path $env:LOCALAPPDATA 'FurEverHome-Classroom/mysql-data'
$python = Join-Path $runtime 'flask-venv/Scripts/python.exe'
$state = @{}
if (Test-Path -LiteralPath $statePath) {
    $saved = Get-Content -Raw -LiteralPath $statePath | ConvertFrom-Json
    $state.mysql = $saved.mysql
    $state.web = $saved.web
}

function Get-OriginProcess($record) {
    if (-not $record) { return }
    $process = Get-Process -Id $record.id -ErrorAction SilentlyContinue
    if ($process -and $process.ProcessName -eq $record.name -and
        $process.StartTime.ToUniversalTime().Ticks.ToString() -eq $record.started) {
        return $process
    }
}

function Save-OriginProcess($key, $process) {
    $state[$key] = @{ id = $process.Id; name = $process.ProcessName; started = $process.StartTime.ToUniversalTime().Ticks.ToString() }
    $state | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $statePath -Encoding utf8
}

$db = Get-OriginProcess $state.mysql
$web = Get-OriginProcess $state.web
if ($Stop) {
    foreach ($process in @($web,$db)) {
        if ($process) { Stop-Process -InputObject $process }
    }
    return
}

if (-not $db) {
    if (-not (Test-Path -LiteralPath (Join-Path $dataDir 'mysql'))) {
        throw 'The FurEver Home MySQL data directory has not been initialized.'
    }
    $mysqlArgs = @('--no-defaults', '--console', ('--datadir="' + $dataDir + '"'),
        '--bind-address=127.0.0.1', '--port=53316', '--mysqlx=OFF', '--skip-log-bin', '--skip-name-resolve')
    if ($BootstrapFile) { $mysqlArgs += ('--init-file="' + $BootstrapFile + '"') }
    $startDb = @{
        FilePath = $mysql; ArgumentList = $mysqlArgs; WorkingDirectory = $PSScriptRoot
        WindowStyle = 'Hidden'; PassThru = $true
        RedirectStandardOutput = (Join-Path $runtime 'mysql-out.log')
        RedirectStandardError = (Join-Path $runtime 'mysql.log')
    }
    $db = Start-Process @startDb
    Save-OriginProcess 'mysql' $db
}

$ready = $false
for ($attempt = 0; $attempt -lt 40; $attempt++) {
    if ($db.HasExited) { throw 'FurEver MySQL exited. See .classroom/mysql.log.' }
    $probe = [Net.Sockets.TcpClient]::new()
    try {
        $probe.Connect('127.0.0.1',53316)
        $ready = $true
        break
    } catch { Start-Sleep -Milliseconds 350 }
    finally { $probe.Dispose() }
}
if (-not $ready) { throw 'FurEver MySQL did not open its local port.' }
if ($DatabaseOnly) { return }

if (-not $web) {
    $env:FUREVER_FLASK_PORT = "$port"
    $startWeb = @{
        FilePath = $python; ArgumentList = 'flask_app/serve.py'; WorkingDirectory = $PSScriptRoot
        WindowStyle = 'Hidden'; PassThru = $true
        RedirectStandardOutput = (Join-Path $runtime 'flask-out.log')
        RedirectStandardError = (Join-Path $runtime 'flask-error.log')
    }
    $web = Start-Process @startWeb
    Save-OriginProcess 'web' $web
}
for ($attempt = 0; $attempt -lt 25; $attempt++) {
    if ($web.HasExited) { throw 'Flask exited. See .classroom/flask-error.log.' }
    try {
        $response = Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 -Uri "http://127.0.0.1:$port/"
        if ($response.StatusCode -eq 200 -and $response.Content -match 'FurEver Home') { return $web }
    } catch { Start-Sleep -Milliseconds 350 }
}
throw 'Flask did not serve its homepage. See .classroom/flask-error.log.'
