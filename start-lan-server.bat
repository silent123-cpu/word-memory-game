@echo off
setlocal
title Word Memory - LAN Server
cd /d "%~dp0"

rem ---- Locate Node.js ----
set "NODE_EXE="
if exist "%~dp0node.exe" set "NODE_EXE=%~dp0node.exe"
if not defined NODE_EXE (
  for /f "delims=" %%N in ('where node 2^>nul') do if not defined NODE_EXE set "NODE_EXE=%%N"
)
if not defined NODE_EXE if exist "%ProgramFiles%\nodejs\node.exe" set "NODE_EXE=%ProgramFiles%\nodejs\node.exe"
if not defined NODE_EXE if exist "%ProgramFiles(x86)%\nodejs\node.exe" set "NODE_EXE=%ProgramFiles(x86)%\nodejs\node.exe"
if not defined NODE_EXE if exist "%LOCALAPPDATA%\Programs\nodejs\node.exe" set "NODE_EXE=%LOCALAPPDATA%\Programs\nodejs\node.exe"

if not defined NODE_EXE (
  echo.
  echo   [ERROR] Node.js not found.
  echo   Install it from https://nodejs.org  or  put node.exe next to this file.
  echo.
  pause
  exit /b 1
)

if not exist "%~dp0lan-server.js" (
  echo.
  echo   [ERROR] lan-server.js is missing. Keep all files in the same folder.
  echo.
  pause
  exit /b 1
)

echo.
echo   Starting LAN server ... KEEP THIS WINDOW OPEN while playing.
echo   Press Ctrl+C or close this window to stop the server.
echo.
"%NODE_EXE%" "%~dp0lan-server.js" 8787

echo.
echo   Server stopped.
pause
endlocal
