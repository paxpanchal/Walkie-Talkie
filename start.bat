@echo off
title FM Logistics - Local Wi-Fi Dispatch Radio Server
color 0A
cd /d "%~dp0"

echo ============================================================
echo   FM LOGISTICS - LOCAL WI-FI DISPATCH RADIO (WINDOWS HOST)
echo ============================================================
echo.

where node >nul 2>&1
if %errorlevel% neq 0 (
  echo [ERROR] Node.js is not installed or not in PATH.
  echo         Install Node.js 20 LTS and run this script again.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo [SETUP] Installing dependencies ^(one-time setup^)...
  call npm install
  if %errorlevel% neq 0 (
    echo [ERROR] npm install failed. Check internet connection for first-time setup.
    pause
    exit /b 1
  )
)

if not exist "public\pwa-192x192.png" (
  echo [SETUP] Generating PWA icons...
  call npm run generate-icons
)

if not exist "dist\index.html" (
  echo [BUILD] Building production web app...
  call npm run build
  if %errorlevel% neq 0 (
    echo [ERROR] Production build failed.
    pause
    exit /b 1
  )
)

if not exist "certs\cert.pem" (
  echo.
  echo [WARNING] Local HTTPS certificate not found at certs\cert.pem
  echo           Android Chrome requires HTTPS for microphone access over Wi-Fi.
  echo           Run scripts\setup-certs.bat to generate local certificates.
  echo.
)

set NODE_ENV=production
set PORT=3000
echo [START] Launching FM Logistics Dispatch Radio on port %PORT%...
echo         Keep this window open during warehouse shifts.
echo         Press Ctrl+C to stop the server.
echo.

call npm start
pause
