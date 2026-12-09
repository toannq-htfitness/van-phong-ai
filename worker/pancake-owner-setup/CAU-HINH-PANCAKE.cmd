@echo off
setlocal
chcp 65001 >nul
where node >nul 2>nul
if errorlevel 1 (
  echo May nay chua co Node.js. Hay mo goi nay tren may dang chay worker Toon Office.
  pause
  exit /b 1
)
node "%~dp0cau-hinh-pancake.cjs"
pause
