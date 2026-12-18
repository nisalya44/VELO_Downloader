; Custom NSIS steps for the VELO installer.

; ---- VELO look: dark header, welcome and finish pages in VELO colours ----
; (customWelcomePage is the first page hook, so these settings are read by every page after it.)
!macro customWelcomePage
  !define MUI_BGCOLOR 0C0B1A
  !define MUI_TEXTCOLOR EDEBFA
  !define MUI_WELCOMEPAGE_TITLE "Welcome to VELO"
  !define MUI_WELCOMEPAGE_TEXT "VELO is your browser and download manager in one.$\r$\n$\r$\nDetect the videos, audio and pictures on any page, choose the quality you want, and save them in a click.$\r$\n$\r$\nThis wizard installs VELO on your computer. Click Next to continue."
  !define MUI_FINISHPAGE_TITLE "VELO is ready"
  !define MUI_FINISHPAGE_TEXT "VELO has been installed on your computer.$\r$\n$\r$\nThe first time VELO opens, a short welcome shows everything it can do."
  !define MUI_FINISHPAGE_RUN_TEXT "Launch VELO Now"
  !insertmacro MUI_PAGE_WELCOME
!macroend

!macro customUnWelcomePage
  !define MUI_BGCOLOR 0C0B1A
  !define MUI_TEXTCOLOR EDEBFA
  !define MUI_UNWELCOMEPAGE_TITLE "Uninstall VELO"
  !define MUI_UNWELCOMEPAGE_TEXT "This wizard removes VELO from your computer.$\r$\n$\r$\nYour downloaded files are not deleted.$\r$\n$\r$\nClick Next to continue."
  !define MUI_UNFINISHPAGE_TITLE "VELO was removed"
  !insertmacro MUI_UNPAGE_WELCOME
!macroend

!macro customInstall
  ; Show the welcome window again after a (re)install.
  Delete "$APPDATA\VELO\first-run.json"

  ; Download yt-dlp, FFmpeg and Deno into <install folder>\resources\bin.
  SetOutPath "$PLUGINSDIR"
  File "/oname=$PLUGINSDIR\install-components.ps1" "${BUILD_RESOURCES_DIR}\install-components.ps1"
  DetailPrint "Downloading VELO components (yt-dlp, FFmpeg, Deno)..."
  nsExec::ExecToLog '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "$PLUGINSDIR\install-components.ps1" -Dest "$INSTDIR\resources\bin"'
  Pop $0
  ${If} $0 != "0"
    DetailPrint "Some components could not be downloaded (code $0)."
    MessageBox MB_OK|MB_ICONINFORMATION "VELO is installed, but some download components could not be fetched (no internet?).$\r$\n$\r$\nConnect to the internet, then run 'VELO Repair Components' from the Start Menu." /SD IDOK
  ${EndIf}

  ; Start Menu: feature guide and a repair shortcut (both carry the VELO logo).
  CreateShortCut "$SMPROGRAMS\VELO Feature Guide.lnk" "$INSTDIR\resources\VELO-Feature-Guide.pdf"
  CreateShortCut "$SMPROGRAMS\VELO Repair Components.lnk" "$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" '-NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\resources\install-components.ps1" -Dest "$INSTDIR\resources\bin"' "$INSTDIR\${APP_EXECUTABLE_FILENAME}" 0
!macroend

!macro customUnInstall
  RMDir /r "$INSTDIR\resources\bin"
  Delete "$SMPROGRAMS\VELO Feature Guide.lnk"
  Delete "$SMPROGRAMS\VELO Repair Components.lnk"
!macroend
