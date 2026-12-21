@echo off
chcp 65001 >nul
echo ============================================================
echo   Mo cong TCP 3456 tren Windows Firewall cho SoChi Local
echo   (Giup dien thoai trong cung mang Wi-Fi truy cap duoc)
echo ============================================================
echo.
net session >nul 2>&1
if %errorlevel% neq 0 (
    echo Dang yeu cau quyen Administrator...
    powershell -Command "Start-Process '%~f0' -Verb RunAs"
    exit /b
)
netsh advfirewall firewall delete rule name="SoChi Local (Port 3456)" >nul 2>&1
netsh advfirewall firewall add rule name="SoChi Local (Port 3456)" dir=in action=allow protocol=TCP localport=3456 profile=private,domain
if %errorlevel% equ 0 (
    echo.
    echo [THANH CONG] Da mo cong 3456 cho mang Wi-Fi Private!
    echo Dien thoai cung Wi-Fi da co the quet ma QR de mo SoChi Local.
) else (
    echo [LOI] Khong the them quy tac Firewall.
)
echo.
pause
