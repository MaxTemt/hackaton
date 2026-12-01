@echo off
setlocal
cd /d "%~dp0"

if not exist "venv\Scripts\python.exe" (
    echo [1/3] Creating virtual environment...
    python -m venv venv || goto :error
)

echo [2/3] Installing dependencies...
venv\Scripts\python.exe -m pip install -q -r requirements.txt || goto :error

echo [3/3] Checking .env and API key...
venv\Scripts\python.exe scripts\init_env.py || goto :error

echo.
echo Starting server on http://127.0.0.1:8000  (Ctrl+C to stop)
echo First start may take a while: the Whisper model is loading.
echo.
venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000
goto :eof

:error
echo.
echo ERROR: see the message above.
pause
