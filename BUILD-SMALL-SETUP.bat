@echo off
setlocal enabledelayedexpansion
cd /d "%~dp0"
echo ==== VELO: building the SMALL setup (about 2 MB) ====
if not exist "package.json" (echo Run this inside your VELO project folder. & pause & exit /b 1)
if not exist "src\main\window\AppWindow.ts" (echo Run this inside your VELO project folder. & pause & exit /b 1)

for /f "delims=" %%v in ('node -p "require('./package.json').version"') do set VER=%%v
set REPO=nisalya44/VELO_Downloader
set PKGURL=https://github.com/%REPO%/releases/download/v%VER%/velo-%VER%-x64.nsis.7z
echo.
echo The small setup downloads VELO while installing from:
echo   %PKGURL%
echo.

node scripts\apply-branding.mjs || goto :fail
call npm install || goto :fail
call npm run make-icons || goto :fail
call npx electron-vite build || goto :fail
call npx electron-builder --win nsis-web --x64 "-c.nsisWeb.appPackageUrl=%PKGURL%" || goto :fail

echo.
echo ---------------------------------------------------------------
echo Built in the release folder:
echo   release\nsis-web\VELO-Setup-%VER%.exe  = the SMALL setup you give to people
echo   release\nsis-web\velo-%VER%-x64.nsis.7z = the VELO package (must be online at the address above)
echo ---------------------------------------------------------------
where gh >nul 2>nul
if errorlevel 1 goto :manual
echo GitHub CLI found. Uploading the package to %REPO% ...
gh release view v%VER% --repo %REPO% >nul 2>nul
if errorlevel 1 (
  gh release create v%VER% "release\nsis-web\velo-%VER%-x64.nsis.7z" --repo %REPO% --title "VELO %VER%" --notes "VELO %VER% package" || goto :manual
) else (
  gh release upload v%VER% "release\nsis-web\velo-%VER%-x64.nsis.7z" --repo %REPO% --clobber || goto :manual
)
echo Uploaded. The small setup is ready to use.
goto :end
:manual
echo.
echo Upload the package yourself ONCE (about 1 minute):
echo  1. Open https://github.com/%REPO%/releases/new
echo  2. Tag: v%VER%   (type it and choose "Create new tag")
echo  3. Drag release\nsis-web\velo-%VER%-x64.nsis.7z into the files box
echo  4. Press "Publish release"
echo Then VELO-Setup-%VER%.exe works on any PC with internet.
:end
explorer "%~dp0release\nsis-web"
pause
exit /b 0
:fail
echo.
echo Build failed. Copy the messages above and send them to me.
pause
exit /b 1
