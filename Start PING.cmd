@echo off
setlocal
cd /d "%~dp0"
if exist "%ProgramFiles%\nodejs\node.exe" set "PATH=%ProgramFiles%\nodejs;%PATH%"
where.exe node.exe >nul 2>nul || (
  echo Please install Node.js 20 or newer from https://nodejs.org/ and reopen PING.
  pause
  exit /b 1
)
node.exe ping.mjs board
if errorlevel 1 pause
