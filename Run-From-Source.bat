@echo off
REM Starts the desktop app from source (needs the .NET 8 SDK). Most people should use the installer from the Releases page.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0windows\scripts\run-from-source.ps1"
pause
