@echo off
chcp 65001 >nul
title SoChi Local — Quan Ly Chi Tieu
cd /d "%~dp0"
echo Dang khoi dong SoChi Local...
start "" http://localhost:3456
node server/index.js
pause
