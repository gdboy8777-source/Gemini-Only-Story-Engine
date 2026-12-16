<#
.SYNOPSIS
  End-to-end verification of the BUILT GeminiStoryStudio installer in a clean
  Windows environment: silent install → run the installed app (no system
  Node.js/PostgreSQL on PATH) → assert DPAPI, embedded DB, engine and window
  checks → silent uninstall → assert user data is preserved.
.EXAMPLE
  ./desktop/scripts/smoke.ps1 -Installer dist/installer/GeminiStoryStudio-Setup-0.2.1-win-x64.exe
#>
param(
    [Parameter(Mandatory = $true)][string]$Installer,
    [string]$WorkDir = "C:\gss-smoke",
    [int]$TimeoutSec = 300
)

$ErrorActionPreference = "Stop"

function Note($m) { Write-Host "::notice::$m"; Write-Host $m }
function Warn($m) { Write-Host "::warning::$m"; Write-Host $m }
function Fail($m) { Write-Host "::error::$m"; Write-Host "FAIL: $m"; exit 1 }

$Installer = (Resolve-Path $Installer).Path
$appDir = Join-Path $WorkDir "app"
$dataDir = Join-Path $env:LOCALAPPDATA "GeminiStoryStudio"
$resultFile = Join-Path $dataDir "smoke-result.json"

# ------------------------------------------------------------- clean slate
Note "Clean-slate install test at $appDir"
if (Test-Path $WorkDir) { Remove-Item $WorkDir -Recurse -Force }
if (Test-Path $dataDir) { Remove-Item $dataDir -Recurse -Force }
New-Item -ItemType Directory -Force -Path $WorkDir | Out-Null

# ------------------------------------------------------------------ install
Note "Running installer silently..."
$p = Start-Process $Installer -ArgumentList "/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART", "/SP-", "/DIR=$appDir" -Wait -PassThru
if ($p.ExitCode -ne 0) { Fail "installer exit code $($p.ExitCode)" }
$exe = Join-Path $appDir "GeminiStoryStudio.exe"
if (!(Test-Path $exe)) { Fail "GeminiStoryStudio.exe not installed" }
if (!(Test-Path (Join-Path $appDir "resources/app/server/server.js"))) { Fail "bundled studio server missing — this is not the professional studio package" }
if (!(Test-Path (Join-Path $appDir "resources/app/runtime/node.exe"))) { Fail "bundled Node runtime missing" }
if (!(Test-Path (Join-Path $appDir "resources/app/node_modules/embedded-postgres"))) { Fail "embedded PostgreSQL missing" }
Note "Install OK (server + runtime + embedded PostgreSQL present)"

# ------------------------------------- run installed app (no system Node/PG)
# The app must not depend on manually installed Node.js or PostgreSQL: it
# launches with a stripped PATH and only its bundled runtime.
Note "Launching installed app (smoke mode, least-privilege token, stripped PATH)..."
$env:PATH = "C:\Windows\System32;C:\Windows"
$launched = $false
try {
    # runas /trustlevel:0x20000 = SAFER "Basic User" token: PostgreSQL refuses
    # administrative tokens, so the app must run non-elevated (as it does when
    # a user double-clicks it).
    Start-Process "runas" -ArgumentList "/trustlevel:0x20000 `"$exe --smoke-test`"" -WindowStyle Hidden | Out-Null
    $launched = $true
    Note "launched via runas /trustlevel:0x20000 (non-elevated)"
} catch {
    Warn "runas /trustlevel unavailable: $($_.Exception.Message)"
}
if (!$launched) {
    Start-Process $exe -ArgumentList "--smoke-test" -WindowStyle Hidden | Out-Null
    Warn "launched directly (may be elevated — PostgreSQL refuses admin tokens)"
}

# ------------------------------------------------------------- wait result
$deadline = (Get-Date).AddSeconds($TimeoutSec)
while ((Get-Date) -lt $deadline -and !(Test-Path $resultFile)) {
    Start-Sleep -Seconds 3
}
if (!(Test-Path $resultFile)) {
    $running = Get-Process GeminiStoryStudio -ErrorAction SilentlyContinue
    if ($running) { Fail "smoke timed out after ${TimeoutSec}s (app still running, no result file)" }
    Fail "smoke produced no result file and the app exited early"
}
Start-Sleep -Seconds 2   # allow file flush
$result = Get-Content $resultFile -Raw | ConvertFrom-Json
if (-not $result.ok) { Fail "smoke result NOT ok: $($result.error) | checks: $($result.checks -join ',')" }
$checks = @($result.checks)
foreach ($need in @("dpapi-roundtrip", "dpapi-file-persist", "server-health", "create-project", "settings-key-visible", "window-loaded")) {
    if ($checks -notcontains $need) { Fail "smoke check missing: $need" }
}
Note "Smoke OK — checks: $($checks -join ', ')"

# ------------------------------------------------------------- data on disk
if (!(Test-Path (Join-Path $dataDir "pgdata/PG_VERSION"))) { Fail "embedded PostgreSQL cluster was not created under $dataDir" }
if (!(Test-Path (Join-Path $dataDir "secrets/api-key.enc"))) { Fail "DPAPI key file missing after smoke" }
Note "Data OK (pgdata + DPAPI secrets under $dataDir)"

# ---------------------------------------------------------------- uninstall
Note "Uninstalling silently..."
$unins = Join-Path $appDir "unins000.exe"
if (!(Test-Path $unins)) { Fail "uninstaller missing (requirement 11)" }
Start-Process $unins -ArgumentList "/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART" -Wait | Out-Null
Start-Sleep -Seconds 3
if (Test-Path $exe) { Fail "app still present after uninstall" }
if (!(Test-Path $dataDir)) { Fail "user data was deleted by uninstall (requirement 10 violated)" }
if (!(Test-Path (Join-Path $dataDir "pgdata/PG_VERSION"))) { Fail "projects database lost on uninstall (requirement 10 violated)" }
Note "Uninstall OK — program removed, user data preserved"

Write-Host "::notice::SMOKE PASSED — installer verified end-to-end on a clean Windows x64 environment"
exit 0
