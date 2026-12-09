@echo off
rem BillBull Store Hub command prompt. The hub's data folder is for administrators only, so this
rem asks for elevation first. With arguments (e.g. "pair-code") it runs that one command and waits.
net session >nul 2>&1
if errorlevel 1 (
  powershell -NoProfile -Command "Start-Process -Verb RunAs -FilePath '%~f0' -ArgumentList '%*'"
  exit /b
)
cd /d "%~dp0"
if /i "%~1"=="log" (
  powershell -NoProfile -Command "Get-Content -Tail 200 \"$env:ProgramData\BillBullStoreHub\hub.log\""
  echo.
  pause
  exit /b
)
if not "%~1"=="" (
  BillBullStoreHub.exe %*
  echo.
  pause
  exit /b
)
echo BillBull Store Hub
echo   BillBullStoreHub status       paired tills, copies waiting, last stock snapshot
echo   BillBullStoreHub pair-code    a code for pairing one till (valid 10 minutes)
echo   BillBullStoreHub enroll ...   the command BillBull Retail shows after "Add hub"
echo   Log: %ProgramData%\BillBullStoreHub\hub.log
echo.
cmd /k
