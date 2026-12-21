@echo off
title KADRO KURMA 3P - CANLI YAYIN (INTERNET)
cd /d "%~dp0"
echo.
echo  =========================================================
echo   KADRO KURMA 3P - CANLI HTTPS LINKI ACILIYOR...
echo   Asagida gorunecek "https://....trycloudflare.com"
echo   linkini arkadaslarina atip hemen oynayabilirsiniz!
echo   (Oyun bitene kadar bu pencereyi kapatmayin)
echo  =========================================================
echo.
start "Kadro Kurma Sunucu" /min cmd /c "node server.js"
timeout /t 2 /nobreak >nul
cloudflared.exe tunnel --url http://127.0.0.1:3456 --protocol http2
pause
