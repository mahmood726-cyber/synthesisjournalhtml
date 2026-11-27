@echo off
rem Double-click to start the demo, then close this window to stop it.
cd /d "%~dp0"
if not exist node_modules call npm install --no-audit --no-fund
start "" http://127.0.0.1:8000/
node scripts/serve.mjs
pause
