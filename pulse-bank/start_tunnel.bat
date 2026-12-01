@echo off
setlocal
rem Public HTTPS address for the backend (port 8000) via Pinggy, free, about 60 minutes.
rem Use it only if the phone is NOT in the same Wi-Fi as this computer.
rem After it starts, copy the https://....pinggy.link address into mobile\.env:
rem     EXPO_PUBLIC_API_URL=https://....pinggy.link
rem and restart start_mobile.bat. Only the backend is published; the STT service stays local.

where ssh >nul 2>nul || (
    echo ERROR: ssh not found. Windows 10/11: Settings - Apps - Optional features - OpenSSH Client.
    pause
    goto :eof
)
echo If asked "Are you sure you want to continue connecting" - type yes and press Enter.
echo If asked for a password - just press Enter.
echo.
ssh -p 443 -o ServerAliveInterval=30 -R0:localhost:8000 a.pinggy.io
echo.
echo Tunnel stopped.
pause
