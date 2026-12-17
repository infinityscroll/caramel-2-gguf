@echo off
setlocal EnableExtensions DisableDelayedExpansion
set "site=http://127.0.0.1:8172"
for /l %%i in (1,1,90) do (
  "%SystemRoot%\System32\curl.exe" --noproxy "*" -fs --max-time 2 "%site%/health" >nul 2>&1 && goto check
  "%SystemRoot%\System32\ping.exe" -n 2 127.0.0.1 >nul
)
exit /b 1
:check
"%SystemRoot%\System32\curl.exe" --noproxy "*" -fs --max-time 2 "%site%/" 2>nul | "%SystemRoot%\System32\findstr.exe" /L /C:"Caramel-2" >nul
if not errorlevel 1 start "" "%site%/"
exit /b 0
