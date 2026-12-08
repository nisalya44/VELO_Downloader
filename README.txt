VELO Phase 5B — Stage 3: Safe download file management

This archive adds two new files only:
  src/main/downloads/DownloadFileManager.ts
  tests/downloadFileManager.test.ts

DownloadFileManager provides an isolated filesystem layer for the upcoming HTTP
executor. It allocates unique output names and .part files, validates saved
paths against a configured download directory, rejects symlink partial files,
reports and truncates partial file sizes, removes only .part files, and
finalizes without replacing an existing destination.

It does not yet perform HTTP requests, resume transfers, or connect to the
DownloadManager. Those responsibilities are introduced in the next stage.

From the VELO project root:
  node --test tests/downloadFileManager.test.ts
  npm.cmd run typecheck:node

The ZIP contains new paths only; it does not replace existing project files.
Do not commit until tests and the project typecheck pass.
