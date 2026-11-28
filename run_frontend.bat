@echo off
title SpeakEasy — React Frontend
echo ============================================
echo  SpeakEasy Frontend
echo ============================================
echo.
echo  Frontend running at: http://localhost:5173
echo  Open in Chrome or Edge (required for microphone)
echo  Press Ctrl+C to stop.
echo.

cd /d %~dp0
npm run dev

pause

