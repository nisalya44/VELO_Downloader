package com.velo.app

import android.animation.ObjectAnimator
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.util.LruCache
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.widget.CheckBox
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

/** Small picture loader for thumbnails. */
object Img {
    private val cache = object : LruCache<String, Bitmap>(24 * 1024 * 1024) {
        override fun sizeOf(key: String, value: Bitmap) = value.byteCount
    }
    private val pool = Executors.newFixedThreadPool(3)

    fun load(url: String?, into: ImageView, ua: String? = null, referer: String? = null, maxPx: Int = 220) {
        into.tag = url
        into.setImageDrawable(null)
        if (url.isNullOrEmpty()) return
        val hit = cache.get(url)
        if (hit != null) { into.setImageBitmap(hit); return }
        pool.execute {
            try {
                val c = URL(url).openConnection() as HttpURLConnection
                c.connectTimeout = 10000; c.readTimeout = 15000
                if (!ua.isNullOrEmpty()) c.setRequestProperty("User-Agent", ua)
                if (!referer.isNullOrEmpty()) c.setRequestProperty("Referer", referer)
                val bytes = c.inputStream.use { it.readBytes() }
                val o = BitmapFactory.Options(); o.inJustDecodeBounds = true
                BitmapFactory.decodeByteArray(bytes, 0, bytes.size, o)
                var s = 1
                while (o.outWidth / s > maxPx * 2 && o.outHeight / s > maxPx * 2) s *= 2
                val o2 = BitmapFactory.Options(); o2.inSampleSize = s
                val bmp = BitmapFactory.decodeByteArray(bytes, 0, bytes.size, o2)
                if (bmp != null) {
                    cache.put(url, bmp)
                    into.post { if (into.tag == url) into.setImageBitmap(bmp) }
                }
            } catch (e: Exception) { }
        }
    }
}

/** Scroll view that never grows past a maximum height. */
class MaxScroll(c: Context, private val maxPx: () -> Int) : ScrollView(c) {
    override fun onMeasure(w: Int, h: Int) {
        super.onMeasure(w, MeasureSpec.makeMeasureSpec(maxPx(), MeasureSpec.AT_MOST))
    }
}

fun Context.dropdown(options: List<String>, start: Int, act: MainActivity, title: String, onChange: (Int) -> Unit): TextView {
    var cur = start.coerceIn(0, (options.size - 1).coerceAtLeast(0))
    val t = tv("", 14f, P.text, true)
    t.setPadding(U.dp(14), U.dp(11), U.dp(14), U.dp(11))
    t.minHeight = U.dp(44)
    t.gravity = Gravity.CENTER_VERTICAL
    t.background = rippled(rounded(P.surface2, 12, P.border))
    fun draw() { t.text = (if (options.isEmpty()) "" else options[cur]) + "   ▾" }
    draw()
    t.setOnClickListener { act.choose(title, options, cur) { i -> cur = i; draw(); onChange(i) } }
    return t
}

/** "Start now" or a chosen start time. */
class StartLater(val act: MainActivity) {
    var at = 0L
    val view: TextView = act.tv("", 13f, P.accent2, true)
    init {
        view.setPadding(U.dp(12), U.dp(10), U.dp(12), U.dp(10))
        view.background = rippled(rounded(P.surface2, 12, P.border))
        draw()
        view.setOnClickListener {
            act.choose("When should it start?", listOf("Start now", "Start at a set time"), if (at == 0L) 0 else 1) { i ->
                if (i == 0) { at = 0; draw() } else act.pickDateTime { t -> at = t; draw() }
            }
        }
    }
    private fun draw() { view.text = if (at == 0L) "Start now  ▾" else "Starts ${U.fmtWhen(at)}  ▾" }
}

/** A panel that slides up from the bottom. */
open class Sheet(val act: MainActivity, val titleText: String) {
    val root = FrameLayout(act)
    val panel = LinearLayout(act)
    val body = LinearLayout(act)
    val footer = LinearLayout(act)
    private var shown = false

    init {
        root.setBackgroundColor(0x99000000.toInt())
        root.isClickable = true
        root.setOnClickListener { dismiss() }
        panel.orientation = LinearLayout.VERTICAL
        val top = (act.resources.displayMetrics.density * 20).toInt().toFloat()
        val bg = rounded(P.surface, 0)
        bg.cornerRadii = floatArrayOf(top, top, top, top, 0f, 0f, 0f, 0f)
        panel.background = bg
        panel.isClickable = true
        val header = LinearLayout(act)
        header.orientation = LinearLayout.HORIZONTAL
        header.gravity = Gravity.CENTER_VERTICAL
        header.setPadding(U.dp(18), U.dp(6), U.dp(6), U.dp(2))
        val t = act.tv(titleText, 17f, P.text, true)
        header.addView(t, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        header.addView(act.icon(R2.close, P.muted) { dismiss() })
        panel.addView(header)
        body.orientation = LinearLayout.VERTICAL
        body.setPadding(U.dp(16), U.dp(4), U.dp(16), U.dp(8))
        val maxH = { (act.resources.displayMetrics.heightPixels * 0.9f).toInt() - U.dp(170) }
        val sc = MaxScroll(act, maxH)
        sc.addView(body, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        panel.addView(sc, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        footer.orientation = LinearLayout.VERTICAL
        footer.setPadding(U.dp(16), U.dp(8), U.dp(16), U.dp(14))
        panel.addView(footer)
        val wide = U.screenWidthDp(act) > 700
        val lp = FrameLayout.LayoutParams(if (wide) U.dp(620) else ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL)
        root.addView(panel, lp)
    }

    fun show() {
        if (shown) return
        shown = true
        act.overlay.addView(root, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        act.sheets.add(this)
        panel.post {
            panel.translationY = panel.height.toFloat()
            ObjectAnimator.ofFloat(panel, "translationY", panel.height.toFloat(), 0f).setDuration(220).start()
        }
    }

    open fun dismiss() {
        if (!shown) return
        shown = false
        act.sheets.remove(this)
        val a = ObjectAnimator.ofFloat(panel, "translationY", 0f, panel.height.toFloat()).setDuration(180)
        a.addListener(object : android.animation.AnimatorListenerAdapter() {
            override fun onAnimationEnd(animation: android.animation.Animator) { (root.parent as? ViewGroup)?.removeView(root) }
        })
        a.start()
    }
}

/** Finds videos, audio and pictures on the open page. */
class DetectSheet(act: MainActivity, private val tab: Tab, private var mode: String) : Sheet(act, "Media on this page") {
    private var result: ScanResult? = null
    private val picked = HashSet<Found>()
    private var qualityIdx = 0
    private var audioFmt = 0
    private var imgSize = 0
    private var imgQuality = 0
    private val later = StartLater(act)
    private val qualities = listOf("Best available", "1080p", "720p", "480p", "360p")
    private val qualityIds = listOf("best", "h:1080", "h:720", "h:480", "h:360")

    init {
        val q = S.defaultQuality
        qualityIdx = qualityIds.indexOf(if (q == "best") "best" else "h:$q").let { if (it < 0) 0 else it }
        scan()
    }

    private fun scan() {
        body.removeAllViews(); footer.removeAllViews()
        body.addView(act.tv("Scanning this page...", 14f, P.muted))
        val wv = tab.webView
        if (wv == null) { result = Detect.parse(null, tab.net); render(); return }
        wv.evaluateJavascript(Detect.SCRIPT) { raw -> result = Detect.parse(raw, tab.net); picked.clear(); render() }
    }

    private fun render() {
        body.removeAllViews(); footer.removeAllViews()
        val r = result ?: return
        val tabs = LinearLayout(act); tabs.orientation = LinearLayout.HORIZONTAL
        val sets = listOf("media" to "Videos ${r.videos.count { !it.isAd }}", "audio" to "Audio ${r.audios.size}", "image" to "Pictures ${r.images.size}")
        sets.forEach { (k, label) ->
            tabs.addView(act.chip(label, mode == k) { mode = k; picked.clear(); render() }, lpm(w = 0, weight = 1f, end = 6))
        }
        body.addView(tabs, lpm(bottom = 10))
        when (mode) { "media" -> renderMedia(r); "audio" -> renderAudio(r); else -> renderImages(r) }
        val rescan = act.btn("Scan this page again", false) { scan() }
        footer.addView(rescan, 0, lpm(bottom = 8))
    }

    private fun engineCard(r: ScanResult) {
        val show = Detect.isEngineSite(tab.url) || r.embedded.isNotEmpty() || r.blobOnly || r.videos.isEmpty()
        if (!show || tab.url.isEmpty()) return
        val c = act.card(12)
        c.background = rounded(P.surface2, 14, P.accent)
        c.addView(act.tv("Use VELO's download engine on this page", 14f, P.text, true))
        c.addView(act.tv("Works for YouTube and many other sites. Shows every quality, captions and playlists.", 12f, P.muted), lpm(top = 3, bottom = 8))
        c.addView(act.btn("Check this page", true) { dismiss(); LinkSheet(act, tab.url).show() })
        body.addView(c, lpm(bottom = 12))
    }

    private fun row(f: Found, enabled: Boolean = true): View {
        val l = LinearLayout(act); l.orientation = LinearLayout.HORIZONTAL; l.gravity = Gravity.CENTER_VERTICAL
        l.setPadding(U.dp(10), U.dp(8), U.dp(10), U.dp(8)); l.background = rounded(P.surface2, 12)
        val cb = CheckBox(act); cb.isChecked = picked.contains(f); cb.isEnabled = enabled
        cb.buttonTintList = android.content.res.ColorStateList.valueOf(P.accent)
        cb.setOnCheckedChangeListener { _, on -> if (on) picked.add(f) else picked.remove(f); updateButton() }
        l.addView(cb)
        val iv = ImageView(act); iv.scaleType = ImageView.ScaleType.CENTER_CROP
        iv.background = rounded(P.border, 8); iv.clipRounded(8)
        l.addView(iv, LinearLayout.LayoutParams(U.dp(64), U.dp(48)))
        val thumb = if (f.kind == "image") f.url else f.poster
        Img.load(thumb, iv, tab.ua(), tab.url)
        val col = LinearLayout(act); col.orientation = LinearLayout.VERTICAL
        col.setPadding(U.dp(10), 0, 0, 0)
        val title = act.tv(f.title.ifEmpty { "Untitled" }, 13.5f, P.text, true); title.maxLines = 2; title.ellipsize = android.text.TextUtils.TruncateAt.END
        col.addView(title)
        val meta = ArrayList<String>()
        meta.add(f.source)
        if (f.width > 0 && f.height > 0) meta.add("${f.width}x${f.height}")
        if (f.durationSec > 0) meta.add(U.fmtDur(f.durationSec))
        val metaTv = act.tv(meta.joinToString("  •  "), 11.5f, P.muted)
        col.addView(metaTv, lpm(top = 3))
        if (f.drm) col.addView(act.tv("DRM protected - VELO does not download this", 11.5f, P.warn, true), lpm(top = 3))
        else if (f.kind == "image" && f.width == 0) col.addView(act.tv("Size not known yet", 11.5f, P.muted), lpm(top = 2))
        if (f.sizeBytes < 0 && !f.viaEngine && f.kind != "image") {
            Thread { f.sizeBytes = Direct.headSize(f.url, tab.ua(), tab.url, tab.cookie(f.url)); if (f.sizeBytes > 0) metaTv.post { metaTv.text = (meta + U.fmtBytes(f.sizeBytes)).joinToString("  •  ") } }.start()
        } else if (f.sizeBytes > 0) metaTv.text = (meta + U.fmtBytes(f.sizeBytes)).joinToString("  •  ")
        l.addView(col, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        l.setOnClickListener { if (enabled) cb.toggle() }
        val wrap = LinearLayout(act); wrap.orientation = LinearLayout.VERTICAL; wrap.addView(l); wrap.setPadding(0, 0, 0, U.dp(6))
        return wrap
    }

    private var dlButton: TextView? = null
    private fun updateButton() { dlButton?.text = if (picked.isEmpty()) "Download" else "Download (${picked.size})" }

    private fun renderMedia(r: ScanResult) {
        engineCard(r)
        val real = r.videos.filter { !it.isAd }
        val ads = r.videos.filter { it.isAd }
        if (real.isEmpty()) {
            body.addView(act.tv("No downloadable video found yet.", 14f, P.text, true))
            body.addView(act.tv("Start playing the video, wait a few seconds, then press \"Scan this page again\". If the page shows a trailer first, start the movie or episode before scanning.", 12.5f, P.muted), lpm(top = 4, bottom = 8))
        }
        real.forEach { body.addView(row(it, !it.drm)) }
        if (ads.isNotEmpty()) {
            body.addView(act.tv("Ads found (${ads.size})", 13f, P.warn, true), lpm(top = 8, bottom = 6))
            ads.forEach { body.addView(row(it)) }
        }
        if (real.any { it.viaEngine }) {
            footer.addView(act.tv("Quality (streams)", 12f, P.muted), lpm(bottom = 4))
            footer.addView(act.dropdown(qualities, qualityIdx, act, "Quality") { qualityIdx = it }, lpm(bottom = 8))
        }
        footer.addView(later.view, lpm(bottom = 8))
        dlButton = act.btn("Download", true) { startDownload(r) }
        footer.addView(dlButton)
        updateButton()
    }

    private fun renderAudio(r: ScanResult) {
        if (r.audios.isEmpty()) {
            body.addView(act.tv("No audio found yet.", 14f, P.text, true))
            body.addView(act.tv("Open a page with audio, start playing it, then press \"Scan this page again\".", 12.5f, P.muted), lpm(top = 4, bottom = 8))
        }
        r.audios.forEach { body.addView(row(it)) }
        footer.addView(act.tv("Format", 12f, P.muted), lpm(bottom = 4))
        footer.addView(act.dropdown(listOf("Original", "MP3", "M4A"), audioFmt, act, "Audio format") { audioFmt = it }, lpm(bottom = 8))
        footer.addView(later.view, lpm(bottom = 8))
        dlButton = act.btn("Download", true) { startDownload(r) }
        footer.addView(dlButton)
        footer.addView(act.btn("Download thumbnail only", false) {
            val sel = picked.filter { !it.poster.isNullOrEmpty() }
            if (picked.isEmpty()) { U.toast(act, "Tick at least one track first."); return@btn }
            val items = sel.map { f -> newItem(f, "image").also { it.mediaUrl = f.poster ?: ""; it.useEngine = false; it.optionId = "i-0"; it.optionLabel = "Thumbnail"; it.title = f.title } }
            if (items.isEmpty()) { U.toast(act, "These tracks have no thumbnail."); return@btn }
            DM.add(items); U.toast(act, "Thumbnails added to downloads."); dismiss()
        }, lpm(top = 8))
        updateButton()
    }

    private val sizeOpts = listOf("All sizes", "At least 200 px", "At least 500 px", "At least 1000 px")
    private val sizeMin = listOf(0, 200, 500, 1000)
    private val imgQ = listOf("Best quality (original)", "Convert all to JPG", "Convert all to PNG", "JPG, 1280 px wide", "JPG, 640 px wide")
    private val imgQId = listOf("i-0", "i-jpg", "i-png", "i-s1280", "i-s640")

    private fun renderImages(r: ScanResult) {
        val min = sizeMin[imgSize]
        val all = r.images.filter { min == 0 || it.width == 0 || maxOf(it.width, it.height) >= min }
        val shown = all.take(200)
        if (r.images.isEmpty()) body.addView(act.tv("No pictures found on this page.", 14f, P.text, true))
        else {
            val top = LinearLayout(act); top.orientation = LinearLayout.HORIZONTAL; top.gravity = Gravity.CENTER_VERTICAL
            top.addView(act.tv("${shown.size} pictures", 13f, P.muted), LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            top.addView(act.btn(if (picked.size >= shown.size && shown.isNotEmpty()) "Deselect all" else "Select all", false) {
                if (picked.size >= shown.size) picked.clear() else picked.addAll(shown)
                render()
            })
            body.addView(top, lpm(bottom = 8))
            if (all.size > 200) body.addView(act.tv("Only the first 200 pictures are listed.", 12f, P.warn), lpm(bottom = 6))
        }
        shown.forEach { body.addView(row(it)) }
        footer.addView(act.tv("Show pictures of at least this size", 12f, P.muted), lpm(bottom = 4))
        footer.addView(act.dropdown(sizeOpts, imgSize, act, "Picture size") { imgSize = it; picked.clear(); render() }, lpm(bottom = 8))
        footer.addView(act.tv("Quality for all pictures", 12f, P.muted), lpm(bottom = 4))
        footer.addView(act.dropdown(imgQ, imgQuality, act, "Picture quality") { imgQuality = it }, lpm(bottom = 8))
        dlButton = act.btn("Download", true) { startDownload(r) }
        footer.addView(dlButton)
        updateButton()
    }

    private fun newItem(f: Found, kind: String): DItem {
        val d = DM.newItem()
        d.kind = kind; d.title = f.title.ifEmpty { Detect.nameOf(f.url) }; d.mediaUrl = f.url; d.pageUrl = tab.url
        d.site = U.host(tab.url); d.userAgent = tab.ua(); d.cookies = tab.cookie(f.url); d.thumb = f.poster; d.startAt = later.at
        return d
    }

    private fun startDownload(r: ScanResult) {
        if (picked.isEmpty()) { U.toast(act, if (mode == "audio") "Tick at least one track first." else "Tick at least one item first."); return }
        val items = ArrayList<DItem>()
        for (f in picked) {
            when (mode) {
                "media" -> {
                    val d = newItem(f, "video")
                    if (f.viaEngine) { d.useEngine = true; d.optionId = qualityIds[qualityIdx]; d.optionLabel = qualities[qualityIdx] }
                    else { d.useEngine = false; d.optionId = "orig"; d.optionLabel = "Original file" }
                    items.add(d)
                }
                "audio" -> {
                    val d = newItem(f, "audio")
                    if (f.soundFromVideo || audioFmt != 0) {
                        d.useEngine = true
                        d.optionId = when (audioFmt) { 1 -> "a-mp3"; 2 -> "a-m4a"; else -> "a-best" }
                        d.optionLabel = listOf("Original audio", "MP3", "M4A")[audioFmt]
                        d.embedThumb = false
                    } else { d.useEngine = false; d.optionId = "orig"; d.optionLabel = "Original file" }
                    items.add(d)
                }
                else -> {
                    val d = newItem(f, "image")
                    d.useEngine = false; d.optionId = imgQId[imgQuality]; d.optionLabel = imgQ[imgQuality]
                    items.add(d)
                }
            }
        }
        DM.add(items)
        act.askNotifyPermission()
        U.toast(act, "${items.size} added to downloads")
        dismiss()
    }
}

/** Checks one link (or the open page) with the engine and lets you pick quality, captions and playlist items. */
class LinkSheet(act: MainActivity, private val url: String) : Sheet(act, "Download from a link") {
    private var info: MediaInfo? = null
    private var optIdx = 0
    private var subIdx = 0
    private var embed = true
    private var captionsOnly = false
    private val picked = HashSet<Entry>()
    private val later = StartLater(act)

    init { check() }

    private fun check() {
        body.removeAllViews(); footer.removeAllViews()
        body.addView(act.tv("Checking link...", 14f, P.muted))
        Thread {
            try {
                val i = Engine.probe(url)
                act.runOnUiThread { info = i; show(i) }
            } catch (e: Throwable) {
                act.runOnUiThread {
                    body.removeAllViews()
                    body.addView(act.tv("This link could not be checked.", 14f, P.danger, true))
                    val why = (e.message ?: "").lineSequence().firstOrNull { it.isNotBlank() }?.take(200) ?: ""
                    if (why.isNotEmpty()) body.addView(act.tv(why, 12f, P.muted), lpm(top = 6))
                    footer.addView(act.btn("Try again", true) { check() })
                }
            }
        }.start()
    }

    private fun show(i: MediaInfo) {
        body.removeAllViews(); footer.removeAllViews()
        val top = LinearLayout(act); top.orientation = LinearLayout.HORIZONTAL
        val iv = ImageView(act); iv.scaleType = ImageView.ScaleType.CENTER_CROP; iv.background = rounded(P.border, 10); iv.clipRounded(10)
        top.addView(iv, LinearLayout.LayoutParams(U.dp(110), U.dp(70)))
        Img.load(i.thumb, iv)
        val col = LinearLayout(act); col.orientation = LinearLayout.VERTICAL; col.setPadding(U.dp(12), 0, 0, 0)
        val t = act.tv(i.title, 15f, P.text, true); t.maxLines = 3; t.ellipsize = android.text.TextUtils.TruncateAt.END
        col.addView(t)
        col.addView(act.tv(listOf(i.uploader, if (i.entries.isEmpty()) U.fmtDur(i.duration) else "${i.entries.size} items").filter { it.isNotEmpty() }.joinToString("  •  "), 12f, P.muted), lpm(top = 4))
        top.addView(col, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        body.addView(top, lpm(bottom = 12))

        if (i.entries.isNotEmpty()) {
            val bar = LinearLayout(act); bar.orientation = LinearLayout.HORIZONTAL
            bar.addView(act.btn("Select all", false) { picked.addAll(i.entries); show(i) }, lpm(w = 0, weight = 1f, end = 6))
            bar.addView(act.btn("Deselect all", false) { picked.clear(); show(i) }, lpm(w = 0, weight = 1f))
            body.addView(bar, lpm(bottom = 8))
            i.entries.forEach { e ->
                val l = LinearLayout(act); l.orientation = LinearLayout.HORIZONTAL; l.gravity = Gravity.CENTER_VERTICAL
                l.setPadding(U.dp(8), U.dp(6), U.dp(10), U.dp(6)); l.background = rounded(P.surface2, 12)
                val cb = CheckBox(act); cb.isChecked = picked.contains(e); cb.buttonTintList = android.content.res.ColorStateList.valueOf(P.accent)
                cb.setOnCheckedChangeListener { _, on -> if (on) picked.add(e) else picked.remove(e) }
                l.addView(cb)
                val c2 = LinearLayout(act); c2.orientation = LinearLayout.VERTICAL
                val tt = act.tv(e.title, 13.5f, P.text, true); tt.maxLines = 2; tt.ellipsize = android.text.TextUtils.TruncateAt.END
                c2.addView(tt)
                if (e.duration > 0) c2.addView(act.tv(U.fmtDur(e.duration), 11.5f, P.muted), lpm(top = 2))
                l.addView(c2, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
                l.setOnClickListener { cb.toggle() }
                body.addView(l, lpm(bottom = 6))
            }
        }

        footer.addView(act.tv("Quality or format", 12f, P.muted), lpm(bottom = 4))
        footer.addView(act.dropdown(i.options.map { it.label }, optIdx, act, "Quality or format") { optIdx = it }, lpm(bottom = 8))
        if (i.subs.isNotEmpty()) {
            footer.addView(act.tv("Captions (SRT)", 12f, P.muted), lpm(bottom = 4))
            val labels = listOf("No captions") + i.subs.map { it.label }
            footer.addView(act.dropdown(labels, subIdx, act, "Captions (SRT)") { subIdx = it }, lpm(bottom = 8))
        } else footer.addView(act.tv("No captions were found for this video.", 12f, P.muted), lpm(bottom = 8))
        val cb1 = CheckBox(act); cb1.text = "Put the cover picture inside the file"; cb1.isChecked = embed; cb1.setTextColor(P.text); cb1.buttonTintList = android.content.res.ColorStateList.valueOf(P.accent)
        cb1.setOnCheckedChangeListener { _, on -> embed = on }
        footer.addView(cb1)
        if (i.subs.isNotEmpty()) {
            val cb2 = CheckBox(act); cb2.text = "Download captions only"; cb2.isChecked = captionsOnly; cb2.setTextColor(P.text); cb2.buttonTintList = android.content.res.ColorStateList.valueOf(P.accent)
            cb2.setOnCheckedChangeListener { _, on -> captionsOnly = on }
            footer.addView(cb2)
        }
        footer.addView(later.view, lpm(top = 6, bottom = 8))
        footer.addView(act.btn("Add to downloads", true) { add(i) })
        footer.addView(act.btn("Download thumbnail only", false) { add(i, thumbOnly = true) }, lpm(top = 8))
    }

    private fun base(i: MediaInfo, pageUrl: String, title: String, thumb: String): DItem {
        val d = DM.newItem()
        d.kind = "video"; d.useEngine = true; d.pageUrl = pageUrl; d.mediaUrl = ""; d.title = title; d.thumb = thumb
        d.site = U.host(pageUrl); d.startAt = later.at; d.embedThumb = embed
        return d
    }

    private fun add(i: MediaInfo, thumbOnly: Boolean = false) {
        val sub = if (subIdx > 0 && subIdx - 1 < i.subs.size) i.subs[subIdx - 1].code else null
        if (captionsOnly && sub == null && !thumbOnly) { U.toast(act, "Choose a caption language first."); return }
        val opt = i.options[optIdx]
        val list = ArrayList<DItem>()
        val targets: List<Triple<String, String, String>> =
            if (i.entries.isNotEmpty()) {
                if (picked.isEmpty()) { U.toast(act, "Tick at least one item from the playlist."); return }
                picked.map { Triple(it.url, it.title, it.thumb) }
            } else listOf(Triple(i.pageUrl.ifEmpty { url }, i.title, i.thumb))
        for ((u, title, thumb) in targets) {
            val d = base(i, u, title, thumb)
            d.mediaUrl = ""
            d.pageUrl = u
            d.optionId = if (thumbOnly) "t-only" else if (captionsOnly) "s-only" else opt.id
            d.optionLabel = if (thumbOnly) "Thumbnail only" else if (captionsOnly) "Captions only" else opt.label
            if (opt.id.startsWith("a-")) d.kind = "audio"
            d.caption = sub
            list.add(d)
        }
        DM.add(list)
        act.askNotifyPermission()
        U.toast(act, "${list.size} added to downloads")
        dismiss()
    }
}
