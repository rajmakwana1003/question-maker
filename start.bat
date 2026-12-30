@echo off
cd /d "%~dp0"
for /f "tokens=5" %%a in ('netstat -ano ^| findstr /R ":4500 .*LISTENING"') do (
  taskkill /F /PID %%a >nul 2>&1
)
echo Starting Question Maker on http://localhost:4500 ...
start "" "http://localhost:4500"
node server.js
pause
