# VELO - Delete unfinished (extract over your project folder, choose Replace)

Downloads tab: new "Delete unfinished" button next to "Delete all". It removes running, waiting, paused, failed and cancelled downloads (and their partial files) and never touches completed downloads. Pause all, Continue all and Restart all already leave completed downloads alone. Changed: DownloadsPage.tsx, bulkActions.ts, shared downloads and schemas, bulk test.

---

# VELO - Bulk actions in the Downloads tab (extract over your project folder, choose Replace)

Downloads tab: new buttons Pause all, Continue all, Restart all and Delete all, each showing how many downloads it will affect.
Pause all: waiting and running downloads. Continue all: paused downloads, continuing where they stopped. Restart all: failed and cancelled downloads. Delete all (asks to confirm): stops unfinished downloads, deletes their half-written files and clears the whole list; files already finished and saved stay in your folder.
New: src/main/downloads/bulkActions.ts, tests/bulkDownloadActions.test.ts. Changed: DownloadsPage.tsx, registerDownloadHandlers.ts, preload, shared downloads/ipc-channels/schemas, package.json.

---

# VELO - Google sign-in (extract over your project folder, choose Replace)

Adds Google sign-in. See GOOGLE_SIGN_IN.md for the 5-minute setup. New: src/main/account/*, registerAccountHandlers.ts, accountMenu.ts, AccountButton.tsx, AccountAvatar.tsx, accountStore.ts, useAccountBridge.ts and tests. Changed: TabManager.ts, browserSession.ts, googleAuth.ts, AppWindow.ts, index.ts, preload, shared types, TitleBar, SettingsPage, App.tsx.

---

# VELO universal downloader - v10 (extract over your project folder, choose Replace)

v10: multi-engine download chain. Each download tries engines in order and switches automatically when one fails:
  plain file  : plain downloader -> browser engine -> yt-dlp -> FFmpeg
  HLS/DASH    : yt-dlp -> FFmpeg
  other pages : yt-dlp
Also fixes "Invalid download request." (option id 'direct' is now 'v-direct').
Earlier fixes included: lists trailer + full movie, finds hidden streams, browser-like requests, browser-engine download for HTTP 403.

This zip contains the WHOLE update (all earlier versions included): 18 new files and 18 overwritten files, placed at their project paths.
New in v10: src/main/downloads/FfmpegDownloadExecutor.ts. Changed in v10: createUniversalExecutor.ts, ExtractorService.ts, index.ts, tests.

Then: npm run fetch-binaries   and   npm run dev
