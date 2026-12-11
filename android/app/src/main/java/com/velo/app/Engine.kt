package com.velo.app

import android.app.Application
import com.yausername.ffmpeg.FFmpeg
import com.yausername.youtubedl_android.YoutubeDL
import com.yausername.youtubedl_android.YoutubeDLRequest
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.Locale

class FormatOpt(val id: String, val label: String)
class SubLang(val code: String, val label: String)
class Entry(val title: String, val url: String, val duration: Double, val thumb: String)
class MediaInfo(
    val title: String, val uploader: String, val duration: Double, val thumb: String, val pageUrl: String,
    val options: List<FormatOpt>, val subs: List<SubLang>, val entries: List<Entry>
)

/** The download engine: yt-dlp + FFmpeg bundled inside the app. */
object Engine {
    @Volatile var ready = false
    @Volatile var ffmpegReady = false
    @Volatile var error: String? = null
    @Volatile var ffmpegError: String? = null
    private var started = false

    @Synchronized fun init(app: Application) {
        if (started) return
        started = true
        Thread {
            try { YoutubeDL.getInstance().init(app); ready = true } catch (e: Throwable) { error = e.message ?: e.toString() }
            try { FFmpeg.getInstance().init(app); ffmpegReady = true } catch (e: Throwable) { ffmpegError = e.message ?: e.toString() }
        }.start()
    }

    fun waitReady(ms: Long = 30000): Boolean {
        val end = System.currentTimeMillis() + ms
        while (!ready && error == null && System.currentTimeMillis() < end) Thread.sleep(150)
        return ready
    }

    /** Looks up a link and returns title, cover, qualities, captions and playlist items. */
    fun probe(url: String): MediaInfo {
        if (!waitReady()) throw IllegalStateException(error ?: "The download engine is still starting. Try again in a moment.")
        val req = YoutubeDLRequest(url)
        req.addOption("--dump-single-json")
        req.addOption("--flat-playlist")
        req.addOption("--no-warnings")
        req.addOption("--socket-timeout", "20")
        req.addOption("--playlist-end", "100")
        val resp = YoutubeDL.getInstance().execute(req)
        val out = resp.out.trim()
        val start = out.indexOf('{')
        if (start < 0) throw IllegalStateException("This link could not be checked.")
        return parse(JSONObject(out.substring(start)), url)
    }

    private fun parse(j: JSONObject, url: String): MediaInfo {
        val title = j.optString("title", "Video")
        val thumb = bestThumb(j)
        val entries = ArrayList<Entry>()
        val arr = j.optJSONArray("entries")
        if (arr != null) {
            for (n in 0 until arr.length()) {
                val e = arr.optJSONObject(n) ?: continue
                val u = e.optString("url").ifEmpty { e.optString("webpage_url") }
                if (u.isEmpty()) continue
                entries.add(Entry(e.optString("title", "Item ${n + 1}"), u, e.optDouble("duration", 0.0), bestThumb(e)))
            }
        }
        val heights = sortedSetOf<Int>()
        val fm = j.optJSONArray("formats")
        if (fm != null) {
            for (n in 0 until fm.length()) {
                val f = fm.optJSONObject(n) ?: continue
                val h = f.optInt("height", 0)
                if (h > 0 && f.optString("vcodec", "x") != "none") heights.add(h)
            }
        }
        val opts = ArrayList<FormatOpt>()
        opts.add(FormatOpt("best", "Best available"))
        heights.toList().sortedDescending().forEach { opts.add(FormatOpt("h:$it", "${it}p")) }
        opts.add(FormatOpt("a-m4a", "Audio only (M4A)"))
        opts.add(FormatOpt("a-mp3", "Audio only (MP3)"))
        return MediaInfo(title, j.optString("uploader"), j.optDouble("duration", 0.0), thumb, j.optString("webpage_url", url),
            opts, subsOf(j), entries)
    }

    private fun bestThumb(j: JSONObject): String {
        val t = j.optString("thumbnail")
        if (t.isNotEmpty()) return t
        val a = j.optJSONArray("thumbnails") ?: return ""
        return if (a.length() > 0) a.optJSONObject(a.length() - 1)?.optString("url") ?: "" else ""
    }

    private fun subsOf(j: JSONObject): List<SubLang> {
        val out = ArrayList<SubLang>()
        val manual = j.optJSONObject("subtitles")
        if (manual != null) {
            val keys = manual.keys()
            while (keys.hasNext()) {
                val k = keys.next()
                if (k == "live_chat") continue
                out.add(SubLang(k, langName(k)))
            }
        }
        if (out.isEmpty()) {
            val auto = j.optJSONObject("automatic_captions")
            if (auto != null) {
                for (k in listOf("en", "en-orig")) if (auto.has(k)) { out.add(SubLang(k, langName(k) + " (automatic)")); break }
            }
        }
        return out
    }

    private fun langName(code: String): String {
        val n = Locale.forLanguageTag(code).getDisplayName(Locale.ENGLISH)
        return if (n.isNullOrEmpty() || n.equals(code, true)) code else "$n ($code)"
    }

    fun heightSelector(h: Int): String {
        val mp4 = S.defaultFormat == "mp4"
        return if (mp4) "bv*[height<=$h][ext=mp4]+ba[ext=m4a]/b[height<=$h][ext=mp4]/bv*[height<=$h]+ba/b[height<=$h]/b"
        else "bv*[height<=$h]+ba/b[height<=$h]/b"
    }

    private fun bestSelector(): String {
        val q = S.defaultQuality
        if (q != "best") q.toIntOrNull()?.let { return heightSelector(it) }
        return if (S.defaultFormat == "mp4") "bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/bv*+ba/b" else "bv*+ba/b"
    }

    /** Downloads one item into [dir]. [onUpdate] gets percent (-1 when unknown) and a step description. */
    fun download(item: DItem, dir: File, onUpdate: (Int, String) -> Unit) {
        if (!waitReady()) throw IllegalStateException(error ?: "The download engine is not ready.")
        val src = item.mediaUrl.ifEmpty { item.pageUrl }
        val req = YoutubeDLRequest(src)
        req.addOption("-o", File(dir, "%(title).120B.%(ext)s").absolutePath)
        req.addOption("--no-playlist")
        req.addOption("--no-mtime")
        req.addOption("--windows-filenames")
        req.addOption("--newline")
        req.addOption("-N", "4")
        req.addOption("--socket-timeout", "30")
        req.addOption("--retries", "5")
        item.userAgent?.let { req.addOption("--user-agent", it) }
        if (item.pageUrl.isNotEmpty() && item.mediaUrl.isNotEmpty()) req.addOption("--referer", item.pageUrl)
        item.cookies?.let { if (it.isNotEmpty()) req.addOption("--add-header", "Cookie:$it") }

        val opt = item.optionId
        var skipVideo = false
        when {
            opt == "s-only" -> { req.addOption("--skip-download"); skipVideo = true }
            opt == "t-only" -> { req.addOption("--skip-download"); req.addOption("--write-thumbnail"); req.addOption("--convert-thumbnails", "jpg"); skipVideo = true }
            opt == "a-m4a" -> { req.addOption("-f", "ba[ext=m4a]/ba/b"); req.addOption("-x"); req.addOption("--audio-format", "m4a") }
            opt == "a-mp3" -> { req.addOption("-f", "ba/b"); req.addOption("-x"); req.addOption("--audio-format", "mp3"); req.addOption("--audio-quality", "0") }
            opt == "a-best" -> req.addOption("-f", "ba/b")
            opt.startsWith("h:") -> { req.addOption("-f", heightSelector(opt.substring(2).toIntOrNull() ?: 1080)); req.addOption("--merge-output-format", "mp4") }
            else -> { req.addOption("-f", bestSelector()); if (S.defaultFormat == "mp4") req.addOption("--merge-output-format", "mp4") }
        }
        val cap = item.caption
        if (cap != null) {
            req.addOption("--write-subs"); req.addOption("--write-auto-subs")
            req.addOption("--sub-langs", cap); req.addOption("--convert-subs", "srt")
        }
        if (item.embedThumb && !skipVideo && (item.kind == "video" || item.kind == "audio")) {
            req.addOption("--embed-thumbnail"); req.addOption("--convert-thumbnails", "jpg")
        }
        YoutubeDL.getInstance().execute(req, item.id, callback = { p: Float, _: Long, line: String ->
            val l = line
            var step = ""
            if (l.contains("[Merger]") || l.contains("[ExtractAudio]") || l.contains("[VideoConvertor]") || l.contains("[FixupM3u8]")) step = "Merging"
            else if (l.contains("[EmbedThumbnail]") || l.contains("[ThumbnailsConvertor]")) step = "Merging thumbnail"
            else if (l.contains("[info] Writing video subtitles") || l.contains("[SubtitlesConvertor]") || l.contains("[EmbedSubtitle]")) step = "Adding captions"
            onUpdate(if (p < 0f) -1 else p.toInt(), step)
        })
    }

    /** Asks the engine to stop a running download. */
    fun stop(id: String) { try { YoutubeDL.getInstance().destroyProcessById(id) } catch (e: Throwable) { } }

    /** Updates yt-dlp from inside the app (done through reflection so a changed library API cannot stop the app from building). */
    fun update(app: Application): String {
        return try {
            val inst = YoutubeDL.getInstance()
            val cls = Class.forName("com.yausername.youtubedl_android.YoutubeDL\$UpdateChannel")
            val stable = try { cls.getField("STABLE").get(null) } catch (e: Throwable) { cls.getMethod("getSTABLE").invoke(null) }
            val m = YoutubeDL::class.java.methods.first { it.name == "updateYoutubeDL" }
            val r = m.invoke(inst, app, stable)
            "Updated: ${r ?: "done"}"
        } catch (e: Throwable) {
            "Could not update: ${e.cause?.message ?: e.message ?: "unknown error"}"
        }
    }
}
