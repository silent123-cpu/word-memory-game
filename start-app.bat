@echo off
setlocal
rem Open the game in a standalone app window (no address bar / tabs).
rem Falls back to the default browser if neither Edge nor Chrome is found.

set "PAGE=%~dp0word-memory-app.html"
if not exist "%PAGE%" goto missing_page

set "BROWSER=%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"
if exist "%BROWSER%" goto launch
set "BROWSER=%ProgramFiles%\Microsoft\Edge\Application\msedge.exe"
if exist "%BROWSER%" goto launch
set "BROWSER=%ProgramFiles%\Google\Chrome\Application\chrome.exe"
if exist "%BROWSER%" goto launch
set "BROWSER=%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"
if exist "%BROWSER%" goto launch
set "BROWSER=%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe"
if exist "%BROWSER%" goto launch

rem No Chromium browser found: open with the default browser.
start "" "%PAGE%"
exit /b 0

:launch
set "URL=%PAGE:\=/%"
start "" "%BROWSER%" --app="file:///%URL%" --window-size=470,880
exit /b 0

:missing_page
echo [ERROR] Cannot find: %PAGE%
pause
exit /b 1
