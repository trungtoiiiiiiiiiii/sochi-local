@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo ====================================================
echo   Day code SoChi Local len GitHub (1-Click Sync)
echo ====================================================
git add .
git diff --cached --quiet || git commit -m "Update SoChi Local"
git push -u origin main
echo.
if %errorlevel% equ 0 (
    echo [THANH CONG] Code da duoc day len GitHub!
) else (
    echo [LUU Y] Neu hien cua so dang nhap GitHub, hay bam "Sign in with your browser".
)
pause
