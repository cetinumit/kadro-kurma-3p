@echo off
title KADRO KURMA 3P - Adminsiz Sunucu
cd /d "%~dp0"
echo.
echo  KADRO KURMA 3P baslatiliyor...
echo  Tarayici otomatik acilacak (http://localhost:3456)
echo.
start "" "http://localhost:3456"
node server.js
pause
