@echo off
setlocal
cd /d "%~dp0"
rem Backend: AI agent + mock bank API. Listens on all interfaces, port 8000,
rem so a phone in the same Wi-Fi can reach it.

if not exist ".venv\Scripts\python.exe" (
    echo [1/3] Creating virtual environment...
    python -m venv .venv || goto :error
)

echo [2/3] Installing dependencies...
.venv\Scripts\python.exe -m pip install -q -r requirements.txt || goto :error

echo [3/3] Preparing backend\.env and mobile\.env...
.venv\Scripts\python.exe scripts\init_env.py || goto :error

echo.
echo Backend: http://localhost:8000/docs  (Ctrl+C to stop)
echo If Windows Firewall asks - allow access for Private networks.
echo.
.venv\Scripts\python.exe -m uvicorn app.main:app --host 0.0.0.0 --port 8000 --env-file .env
goto :eof

:error
echo.
echo ERROR: see the message above.
pause
