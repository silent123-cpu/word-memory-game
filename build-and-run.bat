@echo off
chcp 936 >nul
setlocal
cd /d "%~dp0"
title Word Memory Challenge - Build and Run

rem ---- Locate g++ (uses PATH first) ----
where g++ >nul 2>nul
if errorlevel 1 (
  echo.
  echo   [ERROR] g++ not found.
  echo   Install MinGW-w64, MSYS2 or TDM-GCC, or open this folder from a
  echo   shell where g++ is available, such as Dev-C++ or the MSYS2 terminal.
  echo.
  pause
  exit /b 1
)

echo ==================================================
echo   Word Memory Challenge - Build ^& Run
echo ==================================================
echo.
echo [1/2] Compiling word_memory_game.cpp ...
g++ -std=c++11 -O2 -Wall -finput-charset=UTF-8 -fexec-charset=GBK -static -o "word_memory_game.exe" "word_memory_game.cpp"
if errorlevel 1 (
  echo.
  echo [ERROR] Compile failed. See messages above.
  pause
  exit /b 1
)
echo [2/2] Build OK. Starting the game...
echo.
"word_memory_game.exe"
echo.
echo Game closed.
pause
endlocal
