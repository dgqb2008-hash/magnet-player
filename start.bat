@echo off
cd /d "%~dp0"
set "NODE_EXE=%~dp0runtime\node.exe"
if not exist "%NODE_EXE%" (
  where node >nul 2>nul
  if errorlevel 1 (
    echo Node.js runtime not found. Keep the "runtime" folder beside start.bat.
    pause
    exit /b 1
  )
  set "NODE_EXE=node"
)
powershell -NoProfile -Command "try { $null = Invoke-WebRequest 'http://127.0.0.1:8765/api/state' -UseBasicParsing -TimeoutSec 2; exit 0 } catch { exit 1 }"
if not errorlevel 1 (
  echo Service is already running at http://127.0.0.1:8765
  start "" "http://127.0.0.1:8765"
  exit /b 0
)
start "" "http://127.0.0.1:8765"
"%NODE_EXE%" server.js
pause
