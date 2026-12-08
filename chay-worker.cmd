@echo off
chcp 65001 >nul
title Van phong AI - worker
cd /d "%~dp0worker"
rem Mo Google Drive for desktop neu chua co o G: (phong video / dang bai can footage tren Drive)
set "GDRIVE=C:\Program Files\Google\Drive File Stream\launch.bat"
if not exist "G:\" if exist "%GDRIVE%" (
  echo Chua co o G: - dang mo Google Drive...
  rem call: chay trong chinh cua so nay roi quay lai, khong mo them cua so cmd
  call "%GDRIVE%"
)
echo Van phong AI: worker dang chay. Dong cua so nay = cac phong nghi lam.
echo.
node worker.js
echo.
pause
