# Building the VELO installer (Windows 10/11, 64-bit)

1. Extract this zip INTO your VELO project folder (the one that contains package.json and the src folder). Not a new folder.
2. Double-click  BUILD-SETUP.bat
3. Your installer appears in  release\VELO-Setup-0.1.0.exe  - that single file is the setup you give to anyone.
   Node/npm are needed only on the PC that builds it, never on the PCs that install it.

The installer steps
- Welcome page, then the License Agreement (user must accept to continue)
- Choose the install folder (changeable)
- Install (downloads yt-dlp, FFmpeg and Deno automatically)
- Finish page with the "Launch VELO Now" checkbox (untick = VELO does not open)
- Uninstaller (Windows Settings > Apps, or the uninstall exe in the install folder), also with the VELO logo

After install
- First time VELO opens: a small Welcome window shows the features, with a button to save the feature guide PDF.
- Later: VELO menu (three dots) > Welcome & feature guide, or Start Menu > VELO Feature Guide.
- Start Menu also has "VELO Repair Components" (re-downloads the tools if setup had no internet).

The license text is in build\license.txt - edit it if you want different wording.
The installer is not code-signed, so Windows SmartScreen may warn once ("More info" > "Run anyway").

Small setup (about 2 MB)
- Run BUILD-SMALL-SETUP.bat. It builds release\nsis-web\VELO-Setup-0.1.0.exe plus velo-0.1.0-x64.nsis.7z.
- Upload the .7z to https://github.com/nisalya44/VELO_Downloader/releases (tag v0.1.0) once. If you have the GitHub CLI (gh) logged in, the script does this for you.
- Give people release\nsis-web\VELO-Setup-0.1.0.exe. It downloads VELO while installing (internet needed).

Important for the small setup: every build creates a NEW velo-0.1.0-x64.nsis.7z and the small setup checks
that exact file. After each build, upload the new .7z to the release (delete the old asset first, or edit the release),
otherwise the install fails with a checksum error.
