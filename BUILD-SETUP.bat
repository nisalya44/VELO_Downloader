@echo off
setlocal
cd /d "%~dp0"
echo ==== VELO: building the setup installer ====
if not exist "package.json" goto :wrongfolder
if not exist "src\main\window\AppWindow.ts" goto :wrongfolder
where node >nul 2>nul || (echo Node.js is required on THIS computer only to build the setup. Install it from nodejs.org, then run this again. & pause & exit /b 1)
node scripts\apply-branding.mjs || goto :fail
call npm install || goto :fail
call npm run dist || goto :fail
echo.
echo Done. Your installer: %~dp0release\VELO-Setup-0.1.0.exe
explorer "%~dp0release"
pause
exit /b 0
:wrongfolder
echo.
echo This is not your VELO project folder.
echo The files from the zip must be extracted INTO the folder that contains
echo package.json and the "src" folder (your VELO_Downloader project).
echo Current folder: %~dp0
pause
exit /b 1
:fail
echo.
echo Build failed. Copy the messages above and send them to me.
pause
exit /b 1
