<#
.SYNOPSIS
  Publishes the WPF app (self-contained, win-x64), builds the Inno Setup installer and a portable ZIP.
.EXAMPLE
  ./build-installer.ps1 -Version 0.1.0
#>
param(
    [string]$Version = "0.1.0",
    [string]$DisplayVersion = ""
)

$ErrorActionPreference = "Stop"
if (-not $DisplayVersion) { $DisplayVersion = $Version }

$root = Split-Path -Parent $PSScriptRoot          # .../windows
$artifacts = Join-Path $root "artifacts"
$publish = Join-Path $artifacts "publish"

if (Test-Path $artifacts) { Remove-Item $artifacts -Recurse -Force }

Write-Host "Publishing $Version ..."
dotnet publish (Join-Path $root "src/GeminiStoryEngine.Desktop/GeminiStoryEngine.Desktop.csproj") `
    -c Release -r win-x64 --self-contained true -p:Version=$Version -o $publish
if ($LASTEXITCODE -ne 0) { throw "dotnet publish failed" }

$candidates = @(
    "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe",
    "$env:ProgramFiles\Inno Setup 6\ISCC.exe"
)
$iscc = $candidates | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $iscc) {
    $cmd = Get-Command iscc -ErrorAction SilentlyContinue
    if ($cmd) { $iscc = $cmd.Source }
}
if (-not $iscc) { throw "Inno Setup (ISCC.exe) was not found. Install it from https://jrsoftware.org/isinfo.php" }

Write-Host "Building installer with $iscc ..."
& $iscc "/DMyAppVersion=$DisplayVersion" "/DMyAppVersionNumeric=$Version" (Join-Path $root "installer/GeminiStoryEngine.iss")
if ($LASTEXITCODE -ne 0) { throw "Inno Setup failed" }

$zip = Join-Path $artifacts "GeminiOnlyStoryEngine-Portable-$DisplayVersion-win-x64.zip"
Compress-Archive -Path (Join-Path $publish "*") -DestinationPath $zip
$sums = Get-ChildItem -Path @((Join-Path $artifacts "installer\*"), (Join-Path $artifacts "*")) -File -Include *.exe, *.zip |
    ForEach-Object { "{0}  {1}" -f (Get-FileHash $_.FullName -Algorithm SHA256).Hash.ToLower(), $_.Name }
$sums | Set-Content (Join-Path $artifacts "SHA256SUMS.txt") -Encoding ascii
Write-Host "Done:"
Get-ChildItem (Join-Path $artifacts "installer"), $artifacts -File | ForEach-Object { Write-Host " - $($_.FullName)" }
