@echo off
title AUDIT OF CAY OCAGI
cd /d "%~dp0"

echo ====================================
echo AUDIT OF CAY OCAGI baslatiliyor...
echo ====================================

node index.js

echo.
echo Bot kapandi veya bir hata olustu.
pause