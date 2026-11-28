@echo off
title SpeakEasy — Django Backend Setup
echo ============================================
echo  SpeakEasy Backend Setup
echo ============================================
echo.

cd /d %~dp0backend

echo [1/4] Creating virtual environment...
python -m venv venv
if errorlevel 1 (echo ERROR: Python not found. Install Python 3.10+ && pause && exit /b 1)

echo [2/4] Activating venv and installing packages...
call venv\Scripts\activate.bat
pip install -r requirements.txt
if errorlevel 1 (echo ERROR: pip install failed && pause && exit /b 1)

echo [3/4] Running database migrations...
python manage.py makemigrations
python manage.py migrate
if errorlevel 1 (echo ERROR: migrations failed — check your .env DB credentials && pause && exit /b 1)

echo [4/4] Done! Starting Django server...
echo.
echo  Backend running at: http://localhost:8000
echo  Press Ctrl+C to stop.
echo.
python manage.py runserver

pause

