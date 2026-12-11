package com.velo.app

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

enum class DState { QUEUED, DOWNLOADING, PAUSED, MERGING, COMPLETED, FAILED, CANCELLED, WAITING_SCHEDULE }

/** One download in the list. */
class DItem(val id: String) {
    var title = ""
    var pageUrl = ""
    var mediaUrl = ""
    var kind = "video"            // video | audio | image | file
    var useEngine = true          // true: yt-dlp, false: plain HTTP
    var optionId = "best"         // best | h:720 | a-m4a | a-mp3 | a-best | s-only | t-only | i-0 | i-jpg | i-png | i-s1280 | i-s640
    var optionLabel = ""
    var thumb: String? = null
    var site = ""
    var state = DState.QUEUED
    var progress = 0
    var speedBps = 0L
    var totalBytes = 0L
    var doneBytes = 0L
    var startAt = 0L
    var caption: String? = null
    var embedThumb = true
    var error: String? = null
    var openUri: String? = null
    var fileName: String? = null
    var mime: String? = null
    var createdAt = System.currentTimeMillis()
    var step = ""
    var userAgent: String? = null
    var cookies: String? = null
    @Volatile var stopReason = 0  // 0 none, 1 pause, 2 cancel, 3 schedule

    fun toJson(): JSONObject = JSONObject().apply {
        put("id", id); put("title", title); put("pageUrl", pageUrl); put("mediaUrl", mediaUrl); put("kind", kind)
        put("useEngine", useEngine); put("optionId", optionId); put("optionLabel", optionLabel)
        put("thumb", thumb ?: ""); put("site", site); put("state", state.name); put("progress", progress)
        put("totalBytes", totalBytes); put("doneBytes", doneBytes); put("startAt", startAt)
        put("caption", caption ?: ""); put("embedThumb", embedThumb); put("error", error ?: "")
        put("openUri", openUri ?: ""); put("fileName", fileName ?: ""); put("mime", mime ?: "")
        put("createdAt", createdAt); put("userAgent", userAgent ?: ""); put("cookies", cookies ?: "")
    }

    companion object {
        fun fromJson(j: JSONObject): DItem {
            val d = DItem(j.getString("id"))
            d.title = j.optString("title"); d.pageUrl = j.optString("pageUrl"); d.mediaUrl = j.optString("mediaUrl")
            d.kind = j.optString("kind", "video"); d.useEngine = j.optBoolean("useEngine", true)
            d.optionId = j.optString("optionId", "best"); d.optionLabel = j.optString("optionLabel")
            d.thumb = j.optString("thumb").ifEmpty { null }; d.site = j.optString("site")
            d.state = try { DState.valueOf(j.optString("state", "QUEUED")) } catch (e: Exception) { DState.QUEUED }
            d.progress = j.optInt("progress"); d.totalBytes = j.optLong("totalBytes"); d.doneBytes = j.optLong("doneBytes")
            d.startAt = j.optLong("startAt"); d.caption = j.optString("caption").ifEmpty { null }
            d.embedThumb = j.optBoolean("embedThumb", true); d.error = j.optString("error").ifEmpty { null }
            d.openUri = j.optString("openUri").ifEmpty { null }; d.fileName = j.optString("fileName").ifEmpty { null }
            d.mime = j.optString("mime").ifEmpty { null }; d.createdAt = j.optLong("createdAt", System.currentTimeMillis())
            d.userAgent = j.optString("userAgent").ifEmpty { null }; d.cookies = j.optString("cookies").ifEmpty { null }
            return d
        }
    }
}

class HEntry(val type: String, val title: String, val url: String, val time: Long)
class Dial(val name: String, val url: String)

/** All saved settings. */
object S {
    private lateinit var sp: SharedPreferences
    fun init(c: Context) { sp = c.getSharedPreferences("velo", Context.MODE_PRIVATE) }

    private fun b(k: String, d: Boolean) = sp.getBoolean(k, d)
    private fun s(k: String, d: String) = sp.getString(k, d) ?: d
    private fun i(k: String, d: Int) = sp.getInt(k, d)

    var dark: Boolean get() = b("dark", true); set(v) { sp.edit().putBoolean("dark", v).apply() }
    var homeSite: Boolean get() = b("homeSite", false); set(v) { sp.edit().putBoolean("homeSite", v).apply() }
    var homeUrl: String get() = s("homeUrl", "https://www.google.com"); set(v) { sp.edit().putString("homeUrl", v).apply() }
    var clipboardDetect: Boolean get() = b("clipboardDetect", true); set(v) { sp.edit().putBoolean("clipboardDetect", v).apply() }
    var notifications: Boolean get() = b("notifications", true); set(v) { sp.edit().putBoolean("notifications", v).apply() }
    var defaultQuality: String get() = s("defaultQuality", "best"); set(v) { sp.edit().putString("defaultQuality", v).apply() }
    var defaultFormat: String get() = s("defaultFormat", "mp4"); set(v) { sp.edit().putString("defaultFormat", v).apply() }
    var simultaneous: Int get() = i("simultaneous", 3); set(v) { sp.edit().putInt("simultaneous", v.coerceIn(1, 6)).apply() }
    var subfolders: Boolean get() = b("subfolders", false); set(v) { sp.edit().putBoolean("subfolders", v).apply() }
    var treeUri: String get() = s("treeUri", ""); set(v) { sp.edit().putString("treeUri", v).apply() }
    var treeName: String get() = s("treeName", ""); set(v) { sp.edit().putString("treeName", v).apply() }
    var wallpaper: Boolean get() = b("wallpaper", false); set(v) { sp.edit().putBoolean("wallpaper", v).apply() }
    var scheduleOn: Boolean get() = b("scheduleOn", false); set(v) { sp.edit().putBoolean("scheduleOn", v).apply() }
    var scheduleStart: Int get() = i("scheduleStart", 22 * 60); set(v) { sp.edit().putInt("scheduleStart", v).apply() }
    var scheduleEnd: Int get() = i("scheduleEnd", 6 * 60); set(v) { sp.edit().putInt("scheduleEnd", v).apply() }
    var welcomeShown: Boolean get() = b("welcomeShown", false); set(v) { sp.edit().putBoolean("welcomeShown", v).apply() }
    var askedNotif: Boolean get() = b("askedNotif", false); set(v) { sp.edit().putBoolean("askedNotif", v).apply() }

    fun dials(): MutableList<Dial> {
        val out = mutableListOf<Dial>()
        val raw = s("dials", "")
        if (raw.isEmpty()) {
            out += Dial("Google", "https://www.google.com"); out += Dial("YouTube", "https://m.youtube.com")
            out += Dial("Wikipedia", "https://www.wikipedia.org"); out += Dial("Vimeo", "https://vimeo.com")
            return out
        }
        try {
            val a = JSONArray(raw)
            for (n in 0 until a.length()) { val o = a.getJSONObject(n); out += Dial(o.optString("n"), o.optString("u")) }
        } catch (e: Exception) { }
        return out
    }
    fun saveDials(list: List<Dial>) {
        val a = JSONArray()
        list.forEach { a.put(JSONObject().put("n", it.name).put("u", it.url)) }
        sp.edit().putString("dials", a.toString()).apply()
    }

    /** Settings reset to defaults. The theme is kept. */
    fun reset() {
        val keep = dark
        sp.edit().clear().apply()
        dark = keep
        welcomeShown = true
    }
}

/** Browsing, search, download and activity history kept on this phone. */
object Hist {
    private val list = ArrayList<HEntry>()
    private lateinit var file: File
    private var loaded = false

    fun init(c: Context) {
        file = File(c.filesDir, "history.json")
        try {
            if (file.exists()) {
                val a = JSONArray(file.readText())
                for (n in 0 until a.length()) {
                    val o = a.getJSONObject(n)
                    list.add(HEntry(o.optString("t"), o.optString("title"), o.optString("url"), o.optLong("time")))
                }
            }
        } catch (e: Exception) { }
        loaded = true
    }

    @Synchronized private fun save() {
        if (!loaded) return
        try {
            val a = JSONArray()
            list.forEach { a.put(JSONObject().put("t", it.type).put("title", it.title).put("url", it.url).put("time", it.time)) }
            file.writeText(a.toString())
        } catch (e: Exception) { }
    }

    @Synchronized fun add(type: String, title: String, url: String) {
        val last = list.firstOrNull()
        if (last != null && last.type == type && last.url == url && System.currentTimeMillis() - last.time < 3000) return
        list.add(0, HEntry(type, title, url, System.currentTimeMillis()))
        while (list.size > 2000) list.removeAt(list.size - 1)
        save()
    }

    @Synchronized fun query(type: String, text: String): List<HEntry> {
        val q = text.trim().lowercase()
        return list.filter { it.type == type && (q.isEmpty() || it.title.lowercase().contains(q) || it.url.lowercase().contains(q)) }
    }

    @Synchronized fun delete(e: HEntry) { list.remove(e); save() }
    @Synchronized fun clear(type: String?) { if (type == null) list.clear() else list.removeAll { it.type == type }; save() }
}
