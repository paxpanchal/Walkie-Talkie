@echo off
title FM Logistics Radio - Local HTTPS Certificate Setup
cd /d "%~dp0\.."

echo ============================================================
echo   FM LOGISTICS RADIO - LOCAL HTTPS CERTIFICATE SETUP
echo ============================================================
echo.

if not exist "certs" mkdir certs

where mkcert >nul 2>&1
if %errorlevel% neq 0 (
  echo [INFO] mkcert is not installed on this PC.
  echo.
  echo Install mkcert once while online ^(choose one^):
  echo   winget install FiloSottile.mkcert
  echo   choco install mkcert
  echo.
  echo Then re-run scripts\setup-certs.bat
  pause
  exit /b 1
)

echo [1/3] Installing local Certificate Authority on this PC...
mkcert -install

echo.
echo [2/3] Detecting local IPv4 address...
for /f "tokens=2 delims=:" %%a in ('ipconfig ^| findstr /c:"IPv4 Address"') do (
  set LOCAL_IP=%%a
  goto :found_ip
)
:found_ip
set LOCAL_IP=%LOCAL_IP: =%
echo       Detected IP: %LOCAL_IP%
echo       Hostname   : %COMPUTERNAME%.local

echo.
echo [3/3] Generating local TLS certificate for warehouse Wi-Fi...
mkcert -key-file certs\key.pem -cert-file certs\cert.pem localhost 127.0.0.1 %LOCAL_IP% %COMPUTERNAME% %COMPUTERNAME%.local

echo.
echo [DONE] Certificates saved to:
echo        certs\key.pem
echo        certs\cert.pem
echo.
echo IMPORTANT FOR ANDROID PHONES:
echo Copy rootCA.pem from the folder shown below to each phone once and
echo install it under Settings -^> Security -^> Install a certificate -^> CA certificate.
mkcert -CAROOT
echo.
pause
