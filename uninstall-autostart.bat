@echo off
chcp 65001 >nul
set "LNK=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\SoChiLocal.lnk"
if exist "%LNK%" (
    del /f /q "%LNK%"
    echo [DA GO] Da tat tu dong chay ngam SoChi Local cung Windows.
) else (
    echo Khong tim thay shortcut tu khoi dong SoChiLocal.lnk.
)
pause
