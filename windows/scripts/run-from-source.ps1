<#
.SYNOPSIS
  Runs the desktop app straight from the source code (needs the .NET 8 SDK).
  Normal users should install the app from the Releases page instead.
#>
$ErrorActionPreference = "Stop"
if (-not (Get-Command dotnet -ErrorAction SilentlyContinue)) {
    Write-Host "The .NET 8 SDK is required: https://dotnet.microsoft.com/download/dotnet/8.0" -ForegroundColor Yellow
    exit 1
}
$root = Split-Path -Parent $PSScriptRoot
dotnet run --project (Join-Path $root "src/GeminiStoryEngine.Desktop/GeminiStoryEngine.Desktop.csproj") -c Release
