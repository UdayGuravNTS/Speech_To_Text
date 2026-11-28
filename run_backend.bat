@echo off
title SpeakEasy — Django Backend (already installed)
echo ============================================
echo  SpeakEasy Backend — Starting server
echo ============================================
echo.

cd /d %~dp0backend
call venv\Scripts\activate.bat

echo  Backend running at: http://localhost:8000
echo  Press Ctrl+C to stop.
echo.
python manage.py runserver

pause

