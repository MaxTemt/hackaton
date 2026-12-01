@echo off
setlocal
cd /d "%~dp0"
rem Starts the whole project on this computer:
rem   1) stt-service (speech-to-text, 127.0.0.1:9000) in its own window
rem   2) backend (AI agent + mock bank, 0.0.0.0:8000) in its own window
rem The mobile app is started separately: start_mobile.bat

echo Starting STT service window...
start "PULSE STT service :9000" cmd /k "stt-service\start_server.bat"

echo Waiting for stt-service\.env (first start installs packages, this can take several minutes)...
:wait_env
if exist "stt-service\.env" goto env_ready
timeout /t 3 /nobreak >nul
goto wait_env

:env_ready
echo Starting backend window...
start "PULSE backend :8000" cmd /k "backend\start_backend.bat"

echo.
echo Two windows were opened: "PULSE STT service" and "PULSE backend".
echo Do not close them while you use the app.
echo Check in the browser: http://localhost:8000/docs
echo Next step: start_mobile.bat
echo.
pause
