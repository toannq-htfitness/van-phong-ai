@echo off
chcp 65001 >nul
title Van phong AI - worker
cd /d "%~dp0worker"
echo Van phong AI: worker dang chay. Dong cua so nay = cac phong nghi lam.
echo.
node worker.js
echo.
pause
