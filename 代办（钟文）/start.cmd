@echo off
setlocal
cd /d "%~dp0"
set "HOST=127.0.0.1"
set "PORT=8081"
if /I "%~1"=="lan" set "HOST=0.0.0.0"
set "RUNTIME=node"
node -e "require('node:sqlite')" >nul 2>nul
if errorlevel 1 if exist "%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe" set "RUNTIME=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe"
"%RUNTIME%" -e "require('node:sqlite')" >nul 2>nul
if errorlevel 1 (
  echo Please install Node.js 24 LTS from https://nodejs.org/ and retry.
  pause
  exit /b 1
)
if not exist "backend\node_modules\express\package.json" (
  call npm ci --prefix backend --omit=dev
  if errorlevel 1 (
    pause
    exit /b 1
  )
)
echo Open http://localhost:8081 in a browser. Press Ctrl+C to stop.
"%RUNTIME%" backend/server.js
pause
