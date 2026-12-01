@echo off
setlocal
cd /d "%~dp0mobile"
rem Starts the Expo dev server. Scan the QR code with Expo Go (SDK 58) on the phone.

where node >nul 2>nul || (
    echo ERROR: Node.js not found. Install Node.js 22 LTS or newer from https://nodejs.org
    pause
    goto :eof
)
node -e "process.exit(+process.versions.node.split('.')[0] >= 22 ? 0 : 1)" || (
    echo ERROR: Node.js 22 or newer is required. Current version:
    node -v
    pause
    goto :eof
)

if not exist "node_modules" (
    echo Installing packages, first time only...
    call npm install || goto :error
)

if not exist ".env" (
    echo NOTE: mobile\.env not found - the app will use local mock data.
    echo Start start_all.bat first to connect the app to the backend.
)

call npx expo start -c
goto :eof

:error
echo.
echo ERROR: see the message above.
pause
