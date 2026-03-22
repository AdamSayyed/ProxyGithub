@echo off
TITLE LLM Proxy Server
echo ====================================================
echo Starting LLM Proxy Server and Admin Dashboard...
echo ====================================================
echo.
echo Opening Admin Dashboard in your default web browser...
start http://localhost:3000

echo Starting Node.js backend. Keep this window open!
npm start

echo.
echo Server closed or crashed.
pause
