@echo off
setlocal EnableExtensions DisableDelayedExpansion
cd /d "%~dp0" || exit /b 1
set "arch=%PROCESSOR_ARCHITECTURE%"
if defined PROCESSOR_ARCHITEW6432 set "arch=%PROCESSOR_ARCHITEW6432%"
set "platform="
if /i "%arch%"=="AMD64" set "platform=win-cpu-x64"
if /i "%arch%"=="ARM64" set "platform=win-cpu-arm64"
if not defined platform (
  echo Caramel-2 needs Windows x64 or ARM64.
  goto failed
)
set "server=runtime\%platform%\llama-server.exe"
if not exist "%server%" (
  echo Could not find %server%. Extract the complete ZIP before starting.
  goto failed
)
echo.
echo   Caramel-2  ^|  http://127.0.0.1:8172/
echo   Leave this window open. Press Ctrl+C to stop.
echo.
if /i not "%~1"=="--no-browser" start "" /b "%COMSPEC%" /d /c runtime\open.cmd
set "threads=6"
for %%i in (1 2 3 4 5) do if "%NUMBER_OF_PROCESSORS%"=="%%i" set "threads=%%i"
set "LLAMA_CACHE=%CD%\runtime"
"%server%" --host 127.0.0.1 --port 8172 --cors-origins localhost --path editor -m models\caramel-2-Q4_0.gguf -mm models\mmproj-caramel-2-Q4_0.gguf -a caramel-2 -c 2048 -np 1 -t %threads% --offline
if not errorlevel 1 exit /b 0
:failed
echo If MSVCP140.dll or VCRUNTIME140.dll is missing, see START HERE.txt.
if /i not "%~1"=="--no-browser" pause
exit /b 1
