@echo off
setlocal
cd /d "%~dp0"
if "%~1"=="" (
    echo Usage: check_api.bat path\to\audio.m4a [public_url]
    echo Example: check_api.bat test.m4a https://xxxx.trycloudflare.com
    pause
    goto :eof
)
venv\Scripts\python.exe scripts\check_api.py %*
pause
