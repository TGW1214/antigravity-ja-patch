@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js not found. Please install Node.js from https://nodejs.org/ and try again.
  pause
  exit /b 1
)
node "%~dp0antigravity-ja.js" menu %*
echo.
pause
