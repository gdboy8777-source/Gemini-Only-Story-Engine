<#
.SYNOPSIS
  End-to-end verification of the BUILT GeminiStoryStudio installer in a clean
  Windows environment: silent install → run the installed app (no system
  Node.js/PostgreSQL on PATH, non-elevated) → assert DPAPI, embedded DB,
  engine and window checks → silent uninstall → assert user data is preserved.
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
function Fail($m) {
    Write-Host "::error::$m"
    # Surface the app's own log as annotations for remote diagnosis.
    foreach ($logPath in @((Join-Path $script:appDir "startup-log.txt"))) {
        if (Test-Path $logPath) {
            $tail = (Get-Content $logPath | Select-Object -Last 12) -join " | "
            if ($tail.Length -gt 3500) { $tail = $tail.Substring($tail.Length - 3500) }
            Write-Host "::error::app log tail: $tail"
        } else {
            Write-Host "::error::no startup-log.txt next to the exe — the process never started"
        }
    }
    Write-Host "FAIL: $m"
    exit 1
}

if ($WorkDir -match "\s") { throw "WorkDir must not contain spaces (schtasks/runas quoting)" }
$Installer = (Resolve-Path $Installer).Path
$script:appDir = Join-Path $WorkDir "app"
$appDir = $script:appDir
$localData = Join-Path $env:LOCALAPPDATA "GeminiStoryStudio"
$roamingData = Join-Path $env:APPDATA "GeminiStoryStudio"
$resultCandidates = @(
    (Join-Path $appDir "smoke-result.json"),
    (Join-Path $localData "smoke-result.json"),
    (Join-Path $roamingData "smoke-result.json")
)

# ------------------------------------------------------------- clean slate
Note "Clean-slate install test at $appDir"
if (Test-Path $WorkDir) { Remove-Item $WorkDir -Recurse -Force }
foreach ($d in @($localData, $roamingData)) { if (Test-Path $d) { Remove-Item $d -Recurse -Force } }
New-Item -ItemType Directory -Force -Path $WorkDir | Out-Null

# Regression seed: an interrupted database initialisation leaves a non-empty
# pgdata with no global/pg_control. The app must detect and repair this
# automatically (this exact debris caused startup loops on real machines).
New-Item -ItemType Directory -Force -Path (Join-Path $localData "pgdata") | Out-Null
"partial-initdb-debris" | Set-Content (Join-Path $localData "pgdata/interrupted-init.marker")
Note "Seeded interrupted-init debris in pgdata (repair regression test)"

# ------------------------------------------------------------------ install
Note "Running installer silently..."
$p = Start-Process $Installer -ArgumentList "/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART", "/SP-", "/DIR=$appDir" -Wait -PassThru
if ($p.ExitCode -ne 0) { Fail "installer exit code $($p.ExitCode)" }
$exe = Join-Path $appDir "GeminiStoryStudio.exe"
if (!(Test-Path $exe)) { Fail "GeminiStoryStudio.exe not installed" }
if (!(Test-Path (Join-Path $appDir "resources/app/package.json"))) { Fail "resources/app/package.json missing — Electron has no app to load" }
if (!(Test-Path (Join-Path $appDir "resources/app/server/server.js"))) { Fail "bundled studio server missing — this is not the professional studio package" }
if (!(Test-Path (Join-Path $appDir "resources/app/runtime/node.exe"))) { Fail "bundled Node runtime missing" }
if (!(Test-Path (Join-Path $appDir "resources/app/node_modules/embedded-postgres"))) { Fail "embedded PostgreSQL missing" }
Note "Install OK (server + runtime + embedded PostgreSQL present)"

# ------------------------------------- run installed app (no system Node/PG)
# The app must not depend on manually installed Node.js or PostgreSQL: it
# launches with a stripped PATH, a least-privilege token (PostgreSQL refuses
# administrative tokens) and only its bundled runtime.
$env:PATH = "C:\Windows\System32;C:\Windows"

function Get-Activity {
    if (Test-Path (Join-Path $appDir "startup-log.txt")) { return $true }
    foreach ($r in $resultCandidates) { if (Test-Path $r) { return $true } }
    if (Get-Process GeminiStoryStudio -ErrorAction SilentlyContinue) { return $true }
    return $false
}

function Wait-Result($seconds) {
    $d = (Get-Date).AddSeconds($seconds)
    while ((Get-Date) -lt $d) {
        foreach ($r in $resultCandidates) {
            if (Test-Path $r) {
                Start-Sleep -Seconds 2
                return (Get-Content $r -Raw | ConvertFrom-Json)
            }
        }
        Start-Sleep -Seconds 3
    }
    return $null
}

$smokeCmd = "$exe --smoke-test"

# Launch tier 1: scheduled task with a LIMITED (non-elevated) token.
Note "Launching installed app — tier 1: scheduled task, least-privilege (RunLevel Limited)"
$taskCreated = $false
try {
    & schtasks /create /tn GSSSmoke /tr $smokeCmd /sc once /st 00:00 /rl LIMITED /ru "$env:USERDOMAIN\$env:USERNAME" /f | Out-Null
    $schCreate = $LASTEXITCODE
    if ($schCreate -eq 0) {
        & schtasks /run /tn GSSSmoke | Out-Null
        $taskCreated = $true
        Note "schtasks tier launched (create=$schCreate, run=$LASTEXITCODE)"
    } else {
        Warn "schtasks /create failed with exit code $schCreate"
    }
} catch { Warn "schtasks tier failed: $($_.Exception.Message)" }

$result = Wait-Result 25

# Launch tier 2: runas SAFER Basic-User token.
if (!$result -and !(Get-Activity)) {
    Warn "tier 1 produced no activity — trying tier 2: runas /trustlevel:0x20000"
    if ($taskCreated) { & schtasks /end /tn GSSSmoke 2>$null | Out-Null; & schtasks /delete /tn GSSSmoke /f 2>$null | Out-Null; $taskCreated = $false }
    try {
        $runasArg = '"' + $smokeCmd + '"'
        & runas /trustlevel:0x20000 $runasArg | Out-Null
        Note "runas /trustlevel invoked (exit=$LASTEXITCODE)"
    } catch { Warn "runas tier failed: $($_.Exception.Message)" }
    $result = Wait-Result 25
}

# Launch tier 3: direct launch (likely elevated — the app is expected to
# detect the admin token and relaunch itself unelevated via its RELAPUNCH path).
if (!$result -and !(Get-Activity)) {
    Warn "tier 2 produced no activity — trying tier 3: direct launch (app self-de-elevates via RELAPUNCH)"
    Start-Process $exe -ArgumentList "--smoke-test" -WindowStyle Hidden | Out-Null
    Note "launched directly"
}

# ------------------------------------------------------------- wait result
if (!$result) { $result = Wait-Result ($TimeoutSec - 75) }
if (!$result) {
    if (Get-Process GeminiStoryStudio -ErrorAction SilentlyContinue) {
        Fail "smoke timed out after ${TimeoutSec}s (app still running, no result file)"
    }
    Fail "smoke produced no result file and the app exited early"
}
if ($taskCreated) { schtasks /delete /tn GSSSmoke /f 2>$null | Out-Null }

if (-not $result.ok) { Fail "smoke result NOT ok: $($result.error) | checks: $($result.checks -join ',')" }
$checks = @($result.checks)
foreach ($need in @("dpapi-roundtrip", "dpapi-file-persist", "server-health", "create-project", "multi-character-voices", "all-character-reels", "settings-key-visible", "window-loaded")) {
    if ($checks -notcontains $need) { Fail "smoke check missing: $need" }
}
Note "Smoke OK — checks: $($checks -join ', ')"

# ------------------------------------------------------------- data on disk
$dataDir = if (Test-Path $localData) { $localData } elseif (Test-Path $roamingData) { $roamingData } else { $null }
if (!$dataDir) { Fail "no per-user data directory found after smoke" }
if (!(Test-Path (Join-Path $dataDir "pgdata/PG_VERSION"))) { Fail "embedded PostgreSQL cluster was not created under $dataDir" }
$repaired = Get-ChildItem $dataDir -Directory -Filter "pgdata.broken-*" -ErrorAction SilentlyContinue
if (!$repaired) { Fail "interrupted-init debris was not repaired (no pgdata.broken-* backup found)" }
Note "Debris repair OK (backup kept at $($repaired[0].Name))"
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
