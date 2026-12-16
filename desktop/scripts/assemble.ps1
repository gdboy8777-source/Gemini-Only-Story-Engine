<#
.SYNOPSIS
  Builds the native GeminiStoryStudio Windows desktop application:
  Next.js standalone server + private Node runtime + embedded PostgreSQL +
  Electron shell, patched with icon/version, packaged as an Inno Setup
  installer (GeminiStoryStudio-Setup-<version>-win-x64.exe) and a portable ZIP.
.DESCRIPTION
  Requirements on the build machine: Node.js 22+, npm, internet access
  (npmjs.org, nodejs.org, github.com), Inno Setup 6 (ISCC.exe).
  Run from anywhere:  ./desktop/scripts/assemble.ps1 -Version 0.2.1
#>
param(
    [string]$Version = "0.2.1",
    [string]$ElectronVersion = ""   # empty = latest stable from GitHub
)

$ErrorActionPreference = "Stop"
$desktop = Split-Path -Parent $PSScriptRoot          # .../desktop
$root = Split-Path -Parent $desktop                  # repo root
$dist = Join-Path $desktop "dist"

$script:CurrentStep = "init"
function Step($msg) { $script:CurrentStep = $msg; Write-Host "`n=== $msg ===" -ForegroundColor Cyan }

# ---------------------------------------------------------------- 1. web app
try {
Step "Building Next.js standalone server (DESKTOP_BUILD=1)"
Push-Location $root
if (!(Test-Path "node_modules")) { npm ci; if ($LASTEXITCODE) { throw "npm ci failed" } }
$env:DESKTOP_BUILD = "1"
npm run build
if ($LASTEXITCODE) { throw "next build failed" }
$standalone = Join-Path $root ".next/standalone"
if (!(Test-Path (Join-Path $standalone "server.js"))) { throw "standalone server.js missing — check next.config.ts output:standalone" }
Pop-Location

# ------------------------------------------------------------- 2. server dir
Step "Assembling server/"
$server = Join-Path $desktop "server"
if (Test-Path $server) { Remove-Item $server -Recurse -Force }
Copy-Item $standalone $server -Recurse
Copy-Item (Join-Path $root ".next/static") (Join-Path $server ".next/static") -Recurse
if (Test-Path (Join-Path $root "public")) { Copy-Item (Join-Path $root "public") (Join-Path $server "public") -Recurse }

# ---------------------------------------------------------- 3. private Node
Step "Bundling private Node.js runtime"
$runtime = Join-Path $desktop "runtime"
New-Item -ItemType Directory -Force -Path $runtime | Out-Null
Invoke-WebRequest "https://nodejs.org/dist/latest-v22.x/win-x64/node.exe" -OutFile (Join-Path $runtime "node.exe")

# --------------------------------------------------------- 4. app deps (pg)
Step "Installing desktop runtime dependencies (embedded-postgres)"
Push-Location $desktop
npm ci --omit=dev
if ($LASTEXITCODE) { throw "npm ci (desktop) failed" }
if (!(Test-Path "node_modules/embedded-postgres")) { throw "embedded-postgres missing from desktop/node_modules" }
Pop-Location

# -------------------------------------------------------------- 5. Electron
if (!$ElectronVersion) {
    Step "Resolving latest stable Electron"
    $ver = $null
    try {
        $out = @(npm view electron version 2>$null) | Where-Object { $_ -match '^\d+\.\d+\.\d+$' } | Select-Object -Last 1
        if ($out) { $ver = $out.Trim() }
    } catch { Warn "npm view failed: $($_.Exception.Message)" }
    if (!$ver -and $env:GITHUB_TOKEN) {
        try {
            $releases = Invoke-RestMethod -Headers @{ Authorization = "Bearer $env:GITHUB_TOKEN" } "https://api.github.com/repos/electron/electron/releases?per_page=40"
            $stable = $releases | Where-Object { $_.tag_name -match '^v\d+\.\d+\.\d+$' -and -not $_.prerelease } | Select-Object -First 1
            if ($stable) { $ver = $stable.tag_name.TrimStart("v") }
        } catch { Warn "GitHub API failed: $($_.Exception.Message)" }
    }
    if (!$ver) { throw "could not resolve an Electron version (npm registry and GitHub API both failed)" }
    $ElectronVersion = "v$ver"
}
Write-Host "Using Electron $ElectronVersion"
$ev = $ElectronVersion.TrimStart("v")
Step "Downloading Electron $ElectronVersion (win32-x64)"
if (Test-Path $dist) { Remove-Item $dist -Recurse -Force }
New-Item -ItemType Directory -Force -Path $dist | Out-Null
$zip = Join-Path $dist "electron.zip"
Invoke-WebRequest "https://github.com/electron/electron/releases/download/v$ev/electron-v$ev-win32-x64.zip" -OutFile $zip
$unpacked = Join-Path $dist "win-unpacked"
Expand-Archive $zip -DestinationPath $unpacked
Remove-Item $zip
Remove-Item (Join-Path $unpacked "resources/default_app.asar") -ErrorAction SilentlyContinue
Rename-Item (Join-Path $unpacked "electron.exe") "GeminiStoryStudio.exe"

# ------------------------------------------------- 6. resources/app payload
Step "Packaging application payload"
$appRes = Join-Path $unpacked "resources/app"
New-Item -ItemType Directory -Force -Path $appRes | Out-Null
Copy-Item (Join-Path $desktop "main.cjs") $appRes
Copy-Item (Join-Path $desktop "preload.cjs") $appRes
# package.json tells Electron the app entry point ("main": "main.cjs") —
# without it Electron has no app to load.
Copy-Item (Join-Path $desktop "package.json") $appRes
Copy-Item $server (Join-Path $appRes "server") -Recurse
Copy-Item $runtime (Join-Path $appRes "runtime") -Recurse
Copy-Item (Join-Path $desktop "node_modules") (Join-Path $appRes "node_modules") -Recurse

# ------------------------------------------------------- 7. icon + metadata
Step "Patching icon and version resources"
$exe = Join-Path $unpacked "GeminiStoryStudio.exe"
$tools = Join-Path $env:TEMP "gss-rcedit-tools"
if (Test-Path $tools) { Remove-Item $tools -Recurse -Force }
New-Item -ItemType Directory -Force -Path $tools | Out-Null
Push-Location $tools
npm init -y | Out-Null
npm install rcedit@5 --no-save --no-audit --no-fund | Out-Null
$patch = Join-Path $tools "patch.mjs"
@(
  "import { rcedit } from 'rcedit';"
  "const [exe, icon, version] = process.argv.slice(2);"
  "await rcedit(exe, {"
  "  icon,"
  "  'version-string': {"
  "    ProductName: 'GeminiStoryStudio',"
  "    FileDescription: 'GeminiStoryStudio - AI Story Voice Production Studio',"
  "    CompanyName: 'gdboy8777-source',"
  "    LegalCopyright: 'gdboy8777-source',"
  "    OriginalFilename: 'GeminiStoryStudio.exe'"
  "  },"
  "  'file-version': version + '.0',"
  "  'product-version': version + '.0'"
  "});"
  "console.log('rcedit ok');"
) | Set-Content $patch
node $patch $exe (Join-Path $desktop "build/icon.ico") $Version
if ($LASTEXITCODE) { throw "rcedit failed" }
Pop-Location

# ------------------------------------------------------------- 8. installer
Step "Building Inno Setup installer"
$candidates = @("${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe", "$env:ProgramFiles\Inno Setup 6\ISCC.exe")
$iscc = $candidates | Where-Object { Test-Path $_ } | Select-Object -First 1
if (!$iscc) {
    $cmd = Get-Command iscc -ErrorAction SilentlyContinue
    if ($cmd) { $iscc = $cmd.Source }
}
if (!$iscc) { throw "Inno Setup (ISCC.exe) not found — install from https://jrsoftware.org/isinfo.php" }
& $iscc "/DMyAppVersion=$Version" (Join-Path $desktop "installer/GeminiStoryStudio.iss")
if ($LASTEXITCODE) { throw "ISCC failed" }
$installer = Join-Path $dist "installer/GeminiStoryStudio-Setup-$Version-win-x64.exe"
if (!(Test-Path $installer)) { throw "installer not produced at $installer" }

# ------------------------------------------------------------------ 9. zip
Step "Building portable ZIP"
$appDir = Join-Path $dist "GeminiStoryStudio"
if (Test-Path $appDir) { Remove-Item $appDir -Recurse -Force }
Rename-Item $unpacked $appDir
$zipOut = Join-Path $dist "GeminiStoryStudio-Portable-$Version-win-x64.zip"
tar -a -c -f $zipOut -C $dist GeminiStoryStudio
if ($LASTEXITCODE) { throw "zip failed" }

# ------------------------------------------------------------- 10. checksums
Step "Checksums"
$sums = Join-Path $dist "SHA256SUMS-$Version.txt"
@(
  "$( (Get-FileHash $installer -Algorithm SHA256).Hash )  GeminiStoryStudio-Setup-$Version-win-x64.exe"
  "$( (Get-FileHash $zipOut -Algorithm SHA256).Hash )  GeminiStoryStudio-Portable-$Version-win-x64.zip"
) | Set-Content $sums

Write-Host "`nDone." -ForegroundColor Green
Get-ChildItem $dist, (Join-Path $dist "installer") -File -ErrorAction SilentlyContinue | ForEach-Object { Write-Host " - $($_.FullName)" }
} catch {
  $msg = "$($_.Exception.Message)".Replace("`n", " ").Replace("`r", "")
  Write-Host "::error::ASSEMBLE FAILED at step [$($script:CurrentStep)]: $msg"
  Write-Host "ASSEMBLE FAILED at step [$($script:CurrentStep)]: $msg"
  throw
}
