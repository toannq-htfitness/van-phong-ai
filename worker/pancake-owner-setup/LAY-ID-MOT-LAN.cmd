@echo off
setlocal
set NODE_OPTIONS=
set NODE_DEBUG=
set NODE_DEBUG_NATIVE=
set SSLKEYLOGFILE=
node "%~dp0lay-id-mot-lan.cjs"
pause
