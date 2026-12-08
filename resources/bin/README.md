# Extraction tools

VELO downloads YouTube and other sites through three external tools. They are not
committed to git. Install them with:

    npm run fetch-binaries

That puts `yt-dlp`, `ffmpeg` and `deno` (`.exe` on Windows) in this folder. VELO also
finds them on your PATH, or at the paths in `VELO_YTDLP_PATH`, `VELO_FFMPEG_PATH` and
`VELO_DENO_PATH`.

When a site stops working, update yt-dlp (sites change often):

    npm run update-ytdlp
