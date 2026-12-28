@echo off
title KADRO KURMA - TRANSFERMARKT VERI GUNCELLEME
cd /d "%~dp0"
echo.
echo  =========================================================
echo   TRANSFERMARKT VERITABANI GUNCELLENIYOR...
echo   1) En guncel Transfermarkt verileri indirilecek
echo   2) data/tm_players.json.gz yeniden derlenecek
echo   3) GitHub ve Render'a otomatik gonderilecek
echo  =========================================================
echo.
python scripts\update_tm_db.py --download
if errorlevel 1 (
  echo HATA olustu!
  pause
  exit /b 1
)
echo.
echo GitHub ve Render'a gonderiliyor...
git add data\tm_players.json.gz data\clubs_db.json
git commit -m "Update Transfermarkt player & club database"
git push origin main
echo.
echo TAMAMLANDI! Render ~1 dakika icinde yeni verilerle guncellenecek!
pause
