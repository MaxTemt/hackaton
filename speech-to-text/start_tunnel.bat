@echo off
setlocal
cd /d "%~dp0"

set "CF="
if exist "%~dp0cloudflared.exe" set "CF=%~dp0cloudflared.exe"
if not defined CF if exist "%USERPROFILE%\Downloads\cloudflared.exe" set "CF=%USERPROFILE%\Downloads\cloudflared.exe"
if not defined CF (
    where cloudflared >nul 2>nul && set "CF=cloudflared"
)
if not defined CF (
    echo cloudflared.exe not found.
    echo Put cloudflared.exe into this folder or into Downloads,
    echo or install it: winget install --id Cloudflare.cloudflared
    pause
    goto :eof
)

echo Make sure start_server.bat is already running in another window.
echo Look below for a line with https://....trycloudflare.com - that is your public API URL.
echo.
"%CF%" tunnel --url http://localhost:8000
