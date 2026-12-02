@echo off
REM ==========================================
REM web_tts_tool (Xiaohui Voice Tool) - one-click dev launcher
REM   backend  : node server.js   http://localhost:5001
REM   frontend : vite dev server  http://localhost:5174
REM prerequisite: none (backend is pure Node, uses msedge-tts)
REM usage: double-click this file. Double-clicking again = clean restart.
REM NOTE: keep this file pure ASCII + CRLF. cmd.exe cannot parse
REM       UTF-8 Chinese (decoded as GBK) or LF-only line endings.
REM       Waits use "ping" instead of "timeout" so the script also
REM       works when stdin is redirected (IDE terminals, CI).
REM ==========================================

cd /d "%~dp0"

echo.
echo [0/2] Stopping any previous instances on port 5001 / 5174 ...
for /f "tokens=5" %%a in ('netstat -ano ^| findstr /R /C:":5001 " ^| findstr LISTENING') do taskkill /PID %%a /F >nul 2>&1
for /f "tokens=5" %%a in ('netstat -ano ^| findstr /R /C:":5174 " ^| findstr LISTENING') do taskkill /PID %%a /F >nul 2>&1
ping -n 3 127.0.0.1 >nul

echo [1/2] Starting backend on port 5001 ...
start "tts-backend" /MIN cmd /k node server.js

echo [2/2] Starting frontend on port 5174 ...
start "tts-frontend" /MIN cmd /k pnpm.cmd run dev

echo.
echo Waiting 8 seconds for services to come up ...
ping -n 9 127.0.0.1 >nul

echo Opening browser: http://localhost:5174/
start "" http://localhost:5174/

echo.
echo Done. Two minimized windows are running in the background:
echo   tts-backend  (node server.js)
echo   tts-frontend (vite dev server)
echo To stop: close those two windows, or end node.exe in Task Manager.
echo.
ping -n 6 127.0.0.1 >nul
