package com.velo.app

import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.text.Editable
import android.text.TextWatcher
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import java.io.File

// =============================== Downloads ===============================
class DownloadsScreen(private val act: MainActivity) : Screen {
    private val built = act.page(14)
    override val view: View = built.first
    private val col = built.second
    private var filter = "all"
    private var query = ""
    private val listBox = LinearLayout(act)
    private val tiles = LinearLayout(act)
    private val bulk = LinearLayout(act)
    private val listener: () -> Unit = { refresh() }
    private val scheduleBox = LinearLayout(act)
    private lateinit var linkInput: EditText

    init {
        col.addView(act.pageHeader("Downloads", "Everything VELO is saving for you"))
        // download from a link
        val link = act.card(12)
        link.addView(act.tv("Download from a link", 14f, P.text, true))
        link.addView(act.tv("Paste a YouTube or other video link and press Check link.", 12f, P.muted), lpm(top = 2, bottom = 8))
        linkInput = act.input("Paste link here", "", true)
        link.addView(linkInput)
        val btns = LinearLayout(act); btns.orientation = LinearLayout.HORIZONTAL
        btns.addView(act.btn("Paste", false) {
            val cm = act.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
            val t = cm.primaryClip?.getItemAt(0)?.coerceToText(act)?.toString() ?: ""
            if (t.isNotEmpty()) linkInput.setText(t.trim())
        }, lpm(w = 0, weight = 1f, end = 8))
        btns.addView(act.btn("Check link", true) {
            val u = linkInput.text.toString().trim()
            if (!u.startsWith("http")) U.toast(act, "Paste a complete link that starts with http.") else LinkSheet(act, u).show()
        }, lpm(w = 0, weight = 1.4f))
        link.addView(btns, lpm(top = 8))
        col.addView(link, lpm(bottom = 12))

        col.addView(tiles, lpm(bottom = 12))
        buildSchedule()
        col.addView(scheduleBox, lpm(bottom = 12))

        // search + filters
        val search = act.input("Search downloads")
        search.addTextChangedListener(object : TextWatcher {
            override fun afterTextChanged(s: Editable?) { query = s?.toString()?.trim()?.lowercase() ?: ""; refreshList() }
            override fun beforeTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
            override fun onTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
        })
        col.addView(search, lpm(bottom = 8))
        val hs = android.widget.HorizontalScrollView(act); hs.isHorizontalScrollBarEnabled = false
        val chips = LinearLayout(act); chips.orientation = LinearLayout.HORIZONTAL
        listOf("all" to "All", "active" to "Active", "queued" to "Queued", "paused" to "Paused", "done" to "Completed", "failed" to "Failed / Cancelled").forEach { (k, l) ->
            chips.addView(act.chip(l, filter == k) { filter = k; rebuildChips(chips); refreshList() }, lpm(end = 6))
        }
        hs.addView(chips)
        col.addView(hs, lpm(bottom = 10))
        col.addView(bulk, lpm(bottom = 10))
        col.addView(listBox)
        DM.listen(listener)
        refresh()
    }

    private fun rebuildChips(chips: LinearLayout) {
        chips.removeAllViews()
        listOf("all" to "All", "active" to "Active", "queued" to "Queued", "paused" to "Paused", "done" to "Completed", "failed" to "Failed / Cancelled").forEach { (k, l) ->
            chips.addView(act.chip(l, filter == k) { filter = k; rebuildChips(chips); refreshList() }, lpm(end = 6))
        }
    }

    override fun destroy() { DM.unlisten(listener) }

    private fun buildSchedule() {
        scheduleBox.removeAllViews()
        val c = act.card(12)
        val row = LinearLayout(act); row.orientation = LinearLayout.HORIZONTAL; row.gravity = Gravity.CENTER_VERTICAL
        row.addView(act.icon(R2.schedule, P.accent, 20, 4), LinearLayout.LayoutParams(U.dp(28), U.dp(28)))
        val t = LinearLayout(act); t.orientation = LinearLayout.VERTICAL
        t.addView(act.tv("Download schedule", 14f, P.text, true))
        t.addView(act.tv("Only download during the scheduled window", 12f, P.muted))
        row.addView(t, lpm(w = 0, weight = 1f, start = 8))
        val sw = android.widget.Switch(act); sw.isChecked = S.scheduleOn
        sw.setOnCheckedChangeListener { _, on -> S.scheduleOn = on; buildSchedule(); DM.pump() }
        row.addView(sw)
        c.addView(row)
        if (S.scheduleOn) {
            val times = LinearLayout(act); times.orientation = LinearLayout.HORIZONTAL
            times.addView(act.btn("Start ${U.fmtMinutes(S.scheduleStart)}", false) { act.pickTime(S.scheduleStart) { S.scheduleStart = it; buildSchedule(); DM.pump() } }, lpm(w = 0, weight = 1f, end = 8))
            times.addView(act.btn("End ${U.fmtMinutes(S.scheduleEnd)}", false) { act.pickTime(S.scheduleEnd) { S.scheduleEnd = it; buildSchedule(); DM.pump() } }, lpm(w = 0, weight = 1f))
            c.addView(times, lpm(top = 10))
            c.addView(act.tv(if (DM.scheduleAllows()) "The window is open now. Downloads can run." else "The window is closed. Downloads wait and start by themselves.", 12f, if (DM.scheduleAllows()) P.success else P.warn), lpm(top = 8))
        }
        scheduleBox.addView(c)
    }

    private fun refresh() {
        tiles.removeAllViews()
        tiles.orientation = LinearLayout.HORIZONTAL
        fun tile(label: String, n: Int, color: Int) {
            val t = LinearLayout(act); t.orientation = LinearLayout.VERTICAL; t.gravity = Gravity.CENTER
            t.setPadding(U.dp(4), U.dp(10), U.dp(4), U.dp(10))
            t.background = rounded(P.surface, 14, P.border)
            t.addView(act.tv(n.toString(), 20f, color, true))
            t.addView(act.tv(label, 10.5f, P.muted), lpm(top = 2))
            tiles.addView(t, lpm(w = 0, weight = 1f, end = 6))
        }
        tile("Active", DM.count(DState.DOWNLOADING, DState.MERGING), P.accent2)
        tile("Queued", DM.count(DState.QUEUED, DState.WAITING_SCHEDULE), P.accent)
        tile("Completed", DM.count(DState.COMPLETED), P.success)
        tile("Failed / cancelled", DM.count(DState.FAILED, DState.CANCELLED), P.danger)
        refreshBulk()
        refreshList()
    }

    private fun refreshBulk() {
        bulk.removeAllViews()
        bulk.orientation = LinearLayout.VERTICAL
        val pausable = DM.items.count { it.state in listOf(DState.DOWNLOADING, DState.MERGING, DState.QUEUED, DState.WAITING_SCHEDULE) }
        val paused = DM.count(DState.PAUSED)
        val retry = DM.count(DState.FAILED, DState.CANCELLED)
        val unfinished = DM.items.count { it.state != DState.COMPLETED }
        val total = DM.items.size
        val r1 = LinearLayout(act); r1.orientation = LinearLayout.HORIZONTAL
        r1.addView(act.btn("Pause all ($pausable)", false) { if (pausable > 0) DM.pauseAll() }, lpm(w = 0, weight = 1f, end = 6))
        r1.addView(act.btn("Resume all ($paused)", false) { if (paused > 0) DM.resumeAll() }, lpm(w = 0, weight = 1f, end = 6))
        r1.addView(act.btn("Retry all ($retry)", false) { if (retry > 0) DM.retryAll() }, lpm(w = 0, weight = 1f))
        bulk.addView(r1, lpm(bottom = 6))
        val r2 = LinearLayout(act); r2.orientation = LinearLayout.HORIZONTAL
        r2.addView(act.btn("Delete unfinished ($unfinished)", false) {
            if (unfinished > 0) act.confirm("Remove $unfinished unfinished download(s) and their partial files? Completed downloads are not touched.") { DM.deleteUnfinished() }
        }, lpm(w = 0, weight = 1f, end = 6))
        r2.addView(act.btn("Delete all ($total)", false) {
            if (total > 0) act.confirm("Remove all $total downloads from the list? Files already saved stay in your folder.") { DM.deleteAll() }
        }, lpm(w = 0, weight = 1f))
        bulk.addView(r2)
        bulk.visibility = if (total == 0) View.GONE else View.VISIBLE
    }

    private fun matches(d: DItem): Boolean {
        val ok = when (filter) {
            "active" -> d.state == DState.DOWNLOADING || d.state == DState.MERGING
            "queued" -> d.state == DState.QUEUED || d.state == DState.WAITING_SCHEDULE
            "paused" -> d.state == DState.PAUSED
            "done" -> d.state == DState.COMPLETED
            "failed" -> d.state == DState.FAILED || d.state == DState.CANCELLED
            else -> true
        }
        return ok && (query.isEmpty() || d.title.lowercase().contains(query) || d.site.lowercase().contains(query) || (d.fileName ?: "").lowercase().contains(query))
    }

    private fun stateLabel(d: DItem): Pair<String, Int> = when (d.state) {
        DState.QUEUED -> if (d.startAt > System.currentTimeMillis()) Pair("Starts ${U.fmtWhen(d.startAt)}", P.accent) else Pair("Queued", P.muted)
        DState.DOWNLOADING -> Pair("Downloading", P.accent2)
        DState.PAUSED -> Pair("Paused", P.warn)
        DState.MERGING -> Pair(if (d.step.isEmpty()) "Merging" else d.step, P.accent2)
        DState.COMPLETED -> Pair("Completed", P.success)
        DState.FAILED -> Pair("Failed", P.danger)
        DState.CANCELLED -> Pair("Cancelled", P.danger)
        DState.WAITING_SCHEDULE -> Pair(if (DM.scheduleAllows()) "Waiting" else "Paused by schedule", P.warn)
    }

    private fun refreshList() {
        listBox.removeAllViews(); listBox.orientation = LinearLayout.VERTICAL
        val shown = DM.items.filter { matches(it) }
        if (shown.isEmpty()) {
            val e = act.card(20); e.gravity = Gravity.CENTER
            e.addView(act.tv(if (DM.items.isEmpty()) "No downloads yet" else "Nothing matches", 15f, P.text, true))
            e.addView(act.tv(if (DM.items.isEmpty()) "Open a web page and press the purple download button, or paste a link above." else "Try another filter or search.", 12.5f, P.muted).also { it.gravity = Gravity.CENTER }, lpm(top = 4))
            listBox.addView(e); return
        }
        shown.forEach { listBox.addView(rowFor(it), lpm(bottom = 8)) }
    }

    private fun rowFor(d: DItem): View {
        val c = act.card(12)
        val top = LinearLayout(act); top.orientation = LinearLayout.HORIZONTAL
        val iv = ImageView(act); iv.scaleType = ImageView.ScaleType.CENTER_CROP; iv.background = rounded(P.surface2, 10); iv.clipRounded(10)
        if (d.thumb.isNullOrEmpty() && d.kind != "image") { iv.scaleType = ImageView.ScaleType.CENTER; iv.setImageResource(if (d.kind == "audio") R2.music else if (d.kind == "video") R2.video else R2.folder); iv.imageTintList = android.content.res.ColorStateList.valueOf(P.muted) }
        else Img.load(d.thumb ?: d.mediaUrl, iv, d.userAgent, d.pageUrl)
        top.addView(iv, LinearLayout.LayoutParams(U.dp(64), U.dp(48)))
        val info = LinearLayout(act); info.orientation = LinearLayout.VERTICAL; info.setPadding(U.dp(10), 0, 0, 0)
        val title = act.tv(d.fileName ?: d.title.ifEmpty { "Download" }, 14f, P.text, true); title.maxLines = 2; title.ellipsize = android.text.TextUtils.TruncateAt.END
        info.addView(title)
        val (lbl, color) = stateLabel(d)
        val meta = ArrayList<String>()
        if (d.site.isNotEmpty()) meta.add(d.site)
        if (d.optionLabel.isNotEmpty()) meta.add(d.optionLabel)
        info.addView(act.tv(meta.joinToString("  •  "), 11.5f, P.muted), lpm(top = 3))
        val st = act.tv(lbl, 12.5f, color, true); info.addView(st, lpm(top = 4))
        top.addView(info, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        c.addView(top)

        if (d.state == DState.DOWNLOADING || d.state == DState.MERGING || d.state == DState.PAUSED || (d.progress in 1..99)) {
            val pb = ProgressBar(act, null, android.R.attr.progressBarStyleHorizontal)
            pb.max = 100; pb.progress = d.progress
            pb.progressTintList = android.content.res.ColorStateList.valueOf(P.accent)
            pb.isIndeterminate = d.state == DState.MERGING
            c.addView(pb, lpm(top = 10, h = U.dp(4)))
            val line = ArrayList<String>()
            line.add("${d.progress}%")
            if (d.totalBytes > 0) line.add("${U.fmtBytes(d.doneBytes)} of ${U.fmtBytes(d.totalBytes)}")
            if (d.speedBps > 0) line.add("${U.fmtBytes(d.speedBps)}/s")
            if (d.step.isNotEmpty() && d.state != DState.PAUSED) line.add(d.step)
            c.addView(act.tv(line.joinToString("  •  "), 11.5f, P.muted), lpm(top = 5))
        }
        if (d.state == DState.FAILED && !d.error.isNullOrEmpty()) c.addView(act.tv(d.error!!, 11.5f, P.danger), lpm(top = 6))

        val actions = android.widget.HorizontalScrollView(act); actions.isHorizontalScrollBarEnabled = false
        val a = LinearLayout(act); a.orientation = LinearLayout.HORIZONTAL
        fun add(label: String, primary: Boolean = false, f: () -> Unit) { a.addView(act.chip(label, primary) { f() }, lpm(end = 6)) }
        when (d.state) {
            DState.DOWNLOADING, DState.MERGING -> { add("Pause") { DM.pause(d) }; add("Cancel") { DM.cancel(d) } }
            DState.QUEUED, DState.WAITING_SCHEDULE -> {
                add("Pause") { DM.pause(d) }
                if (d.startAt > 0) { add("Start now", true) { DM.startNow(d) }; add("Change start time") { act.pickDateTime { t -> DM.setStart(d, t) } } }
                else add("Start at a set time") { act.pickDateTime { t -> DM.setStart(d, t) } }
                add("Cancel") { DM.cancel(d) }
            }
            DState.PAUSED -> { add("Resume", true) { DM.resume(d) }; add("Start at a set time") { act.pickDateTime { t -> DM.setStart(d, t) } }; add("Cancel") { DM.cancel(d) } }
            DState.FAILED, DState.CANCELLED -> add("Retry", true) { DM.resume(d) }
            DState.COMPLETED -> { add("Open file", true) { Storage.openFile(act, d) }; add("Show in folder") { Storage.showFolder(act) } }
        }
        add("Remove from list") { DM.remove(d) }
        actions.addView(a)
        c.addView(actions, lpm(top = 10))
        return c
    }
}

// =============================== History ===============================
class HistoryScreen(private val act: MainActivity) : Screen {
    private val built = act.page(14)
    override val view: View = built.first
    private val col = built.second
    private var type = "browse"
    private var query = ""
    private val listBox = LinearLayout(act)
    private val chips = LinearLayout(act)

    init {
        col.addView(act.pageHeader("History", "Kept only on this phone"))
        val hs = android.widget.HorizontalScrollView(act); hs.isHorizontalScrollBarEnabled = false
        chips.orientation = LinearLayout.HORIZONTAL
        hs.addView(chips)
        col.addView(hs, lpm(bottom = 10))
        val search = act.input("Search history")
        search.addTextChangedListener(object : TextWatcher {
            override fun afterTextChanged(s: Editable?) { query = s?.toString() ?: ""; refreshList() }
            override fun beforeTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
            override fun onTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
        })
        col.addView(search, lpm(bottom = 10))
        col.addView(listBox)
        buildChips(); refreshList()
    }

    private fun buildChips() {
        chips.removeAllViews()
        listOf("browse" to "Browsing", "search" to "Searches", "download" to "Downloads", "activity" to "Activity").forEach { (k, l) ->
            chips.addView(act.chip(l, type == k) { type = k; buildChips(); refreshList() }, lpm(end = 6))
        }
    }

    private fun refreshList() {
        listBox.removeAllViews(); listBox.orientation = LinearLayout.VERTICAL
        val rows = Hist.query(type, query)
        val head = LinearLayout(act); head.orientation = LinearLayout.HORIZONTAL; head.gravity = Gravity.CENTER_VERTICAL
        head.addView(act.tv("${rows.size} entries", 12.5f, P.muted), lpm(w = 0, weight = 1f))
        var armed = false
        val clear = act.btn("Clear all history", false) { }
        clear.setOnClickListener {
            if (!armed) { armed = true; clear.text = "Tap again to confirm"; clear.setTextColor(P.danger); clear.postDelayed({ armed = false; clear.text = "Clear all history"; clear.setTextColor(P.text) }, 4000) }
            else { Hist.clear(null); refreshList() }
        }
        head.addView(clear)
        listBox.addView(head, lpm(bottom = 8))
        if (rows.isEmpty()) {
            val e = act.card(20); e.gravity = Gravity.CENTER
            e.addView(act.tv("Nothing here yet", 15f, P.text, true))
            listBox.addView(e); return
        }
        rows.take(300).forEach { e ->
            val c = act.card(12)
            c.addView(act.tv(e.title.ifEmpty { e.url }, 14f, P.text, true).also { it.maxLines = 2; it.ellipsize = android.text.TextUtils.TruncateAt.END })
            if (e.url.isNotEmpty()) c.addView(act.tv(e.url, 11.5f, P.muted).also { it.maxLines = 1; it.ellipsize = android.text.TextUtils.TruncateAt.END }, lpm(top = 3))
            c.addView(act.tv(U.fmtWhen(e.time), 11f, P.muted), lpm(top = 3))
            val a = LinearLayout(act); a.orientation = LinearLayout.HORIZONTAL
            if (e.url.startsWith("http")) a.addView(act.chip("Open in a new tab", true) { act.browser.openInNewTab(e.url); act.show("browser") }, lpm(end = 6))
            a.addView(act.chip("Delete from history", false) { Hist.delete(e); refreshList() })
            c.addView(a, lpm(top = 8))
            listBox.addView(c, lpm(bottom = 8))
        }
    }
}

// =============================== Settings ===============================
class SettingsScreen(private val act: MainActivity) : Screen {
    private val built = act.page(14)
    override val view: View = built.first
    private val col = built.second

    init { render() }

    private fun render() {
        col.removeAllViews()
        col.addView(act.pageHeader("Settings", "Make VELO yours"))
        section("General") { c ->
            c.addView(choiceRow("Home button opens", if (S.homeSite) "A website" else "VELO start page") {
                act.choose("Home button opens", listOf("VELO start page", "A website"), if (S.homeSite) 1 else 0) { S.homeSite = it == 1; render() }
            })
            if (S.homeSite) c.addView(choiceRow("Home page address", S.homeUrl) {
                act.ask("Home page address", listOf("Web address" to S.homeUrl)) { v -> if (v[0].isNotEmpty()) { S.homeUrl = if (v[0].startsWith("http")) v[0] else "https://${v[0]}"; render() } }
            })
            c.addView(switchRow("Clipboard link detection", "Offer to check a link you copied", S.clipboardDetect) { S.clipboardDetect = it })
            c.addView(switchRow("Show download notifications", "Tell me when a download finishes", S.notifications) { S.notifications = it })
        }
        section("Appearance") { c ->
            c.addView(choiceRow("Theme", if (S.dark) "Dark" else "Light") {
                act.choose("Theme", listOf("Dark", "Light"), if (S.dark) 0 else 1) { S.dark = it == 0; act.themeChanged() }
            })
            c.addView(choiceRow("Start page background", if (S.wallpaper) "Your picture" else "VELO look") {
                act.choose("Start page background", listOf("VELO look", "Choose a picture"), if (S.wallpaper) 1 else 0) { i ->
                    if (i == 0) { S.wallpaper = false; render() } else act.pickWallpaper { render() }
                }
            })
            c.addView(act.tv("Incognito tabs always use the dark theme look on their start page.", 11.5f, P.muted), lpm(top = 4, bottom = 2))
        }
        section("Downloads") { c ->
            c.addView(choiceRow("Download folder", if (S.treeUri.isEmpty()) "Downloads / VELO" else S.treeName) {
                act.choose("Download folder", listOf("Downloads / VELO (default)", "Choose a folder"), if (S.treeUri.isEmpty()) 0 else 1) { i ->
                    if (i == 0) { S.treeUri = ""; S.treeName = ""; render() } else act.pickFolder { render() }
                }
            })
            val qs = listOf("Best available" to "best", "1080p" to "1080", "720p" to "720", "480p" to "480", "360p" to "360")
            c.addView(choiceRow("Default quality", qs.firstOrNull { it.second == S.defaultQuality }?.first ?: "Best available") {
                act.choose("Default quality", qs.map { it.first }, qs.indexOfFirst { it.second == S.defaultQuality }) { S.defaultQuality = qs[it].second; render() }
            })
            val fs = listOf("MP4 (most compatible)" to "mp4", "Best available format" to "best")
            c.addView(choiceRow("Default format", fs.firstOrNull { it.second == S.defaultFormat }?.first ?: "MP4 (most compatible)") {
                act.choose("Default format", fs.map { it.first }, fs.indexOfFirst { it.second == S.defaultFormat }) { S.defaultFormat = fs[it].second; render() }
            })
            val row = LinearLayout(act); row.orientation = LinearLayout.HORIZONTAL; row.gravity = Gravity.CENTER_VERTICAL
            row.setPadding(0, U.dp(8), 0, U.dp(8))
            val t = LinearLayout(act); t.orientation = LinearLayout.VERTICAL
            t.addView(act.tv("Simultaneous downloads", 14.5f, P.text, true)); t.addView(act.tv("How many run at the same time", 12f, P.muted))
            row.addView(t, lpm(w = 0, weight = 1f))
            val num = act.tv(S.simultaneous.toString(), 16f, P.text, true); num.gravity = Gravity.CENTER
            row.addView(act.icon(R2.back, P.text, 18, 8) { S.simultaneous = S.simultaneous - 1; render(); DM.pump() })
            row.addView(num, LinearLayout.LayoutParams(U.dp(28), ViewGroup.LayoutParams.WRAP_CONTENT))
            row.addView(act.icon(R2.forward, P.text, 18, 8) { S.simultaneous = S.simultaneous + 1; render(); DM.pump() })
            c.addView(row)
            c.addView(switchRow("Organise into subfolders", "Save each download in a folder named after its website", S.subfolders) { S.subfolders = it })
            c.addView(act.btn("Update the download engine", false) {
                U.toast(act, "Updating...")
                Thread { val r = Engine.update(act.application); act.runOnUiThread { U.toast(act, r) } }.start()
            }, lpm(top = 8))
        }
        section("Privacy") { c ->
            c.addView(choiceRow("Browsing history and data", "Open history") { act.show("history") })
            c.addView(choiceRow("Delete browsing data", "History, cache, cookies") { act.askDeleteBrowsingData() })
            c.addView(choiceRow("Incognito tab", "Opens a private tab") { act.browser.newTab(null, true); act.show("browser") })
        }
        section("Account") { c ->
            c.addView(act.tv("Signing in is optional and not needed on Android. VELO works fully without an account.", 12.5f, P.muted))
        }
        section("More") { c ->
            c.addView(choiceRow("Welcome & feature guide", "See what VELO can do and save the PDF") { act.showWelcome() })
            c.addView(choiceRow("Diagnostics", "Run a quick self-check") { act.show("diagnostics") })
            c.addView(choiceRow("About VELO", "Version, tools and responsible use") { act.show("about") })
        }
        col.addView(act.btn("Reset settings to defaults", false) {
            act.confirm("Reset all settings to their defaults? Your theme is kept.", "Reset") { S.reset(); render(); U.toast(act, "Settings reset to defaults. Your theme was kept.") }
        }, lpm(top = 6))
    }

    private fun section(title: String, build: (LinearLayout) -> Unit) {
        col.addView(act.tv(title.uppercase(), 12f, P.accent, true), lpm(top = 12, bottom = 6, start = 4))
        val c = act.card(14)
        build(c)
        col.addView(c)
    }

    private fun choiceRow(title: String, value: String, onClick: () -> Unit): View {
        val l = LinearLayout(act); l.orientation = LinearLayout.VERTICAL
        l.setPadding(0, U.dp(9), 0, U.dp(9))
        l.background = rippled(null, 0x22888888)
        l.addView(act.tv(title, 14.5f, P.text, true))
        l.addView(act.tv(value, 12.5f, P.muted), lpm(top = 3))
        l.setOnClickListener { onClick() }
        return l
    }

    private fun switchRow(title: String, sub: String, on: Boolean, change: (Boolean) -> Unit): View {
        val r = LinearLayout(act); r.orientation = LinearLayout.HORIZONTAL; r.gravity = Gravity.CENTER_VERTICAL
        r.setPadding(0, U.dp(8), 0, U.dp(8))
        val t = LinearLayout(act); t.orientation = LinearLayout.VERTICAL
        t.addView(act.tv(title, 14.5f, P.text, true)); t.addView(act.tv(sub, 12f, P.muted), lpm(top = 2))
        r.addView(t, lpm(w = 0, weight = 1f, end = 8))
        val sw = android.widget.Switch(act); sw.isChecked = on
        sw.setOnCheckedChangeListener { _, v -> change(v) }
        r.addView(sw)
        return r
    }
}

// =============================== About ===============================
class AboutScreen(private val act: MainActivity) : Screen {
    private val built = act.page(14)
    override val view: View = built.first
    init {
        val col = built.second
        col.addView(act.pageHeader("About VELO", "Browse. Detect. Download."))
        val top = act.card(16); top.gravity = Gravity.CENTER_HORIZONTAL
        val logo = ImageView(act); logo.setImageResource(R.drawable.velo_logo)
        top.addView(logo, lpm(w = U.dp(72), h = U.dp(72)))
        top.addView(act.tv("VELO for Android", 18f, P.text, true), lpm(top = 10))
        top.addView(act.tv("Version 0.1.0", 12.5f, P.muted), lpm(top = 4))
        col.addView(top, lpm(bottom = 12))
        val tools = act.card(14)
        tools.addView(act.tv("Built with", 14f, P.text, true))
        tools.addView(act.tv("Android WebView for browsing, yt-dlp for supported websites, FFmpeg for joining and converting.", 12.5f, P.muted), lpm(top = 4, bottom = 8))
        tools.addView(act.tv("Download engine: ${if (Engine.ready) "ready" else (Engine.error ?: "starting")}", 12.5f, if (Engine.ready) P.success else P.warn), lpm(bottom = 2))
        tools.addView(act.tv("FFmpeg (merging, MP3 and M4A): ${if (Engine.ffmpegReady) "ready" else (Engine.ffmpegError ?: "starting")}", 12.5f, if (Engine.ffmpegReady) P.success else P.warn))
        col.addView(tools, lpm(bottom = 12))
        val resp = act.card(14)
        resp.addView(act.tv("Responsible use", 14f, P.text, true))
        resp.addView(act.tv("Only save content that you own, that is in the public domain, or that you have permission to download. Follow the laws of your country and the rules of each website. VELO does not bypass copy protection (DRM), paywalls or login restrictions.", 12.5f, P.muted), lpm(top = 4))
        col.addView(resp)
    }
}

// =============================== Diagnostics ===============================
class DiagnosticsScreen(private val act: MainActivity) : Screen {
    private val built = act.page(14)
    override val view: View = built.first
    private val col = built.second
    private val results = LinearLayout(act)

    init {
        col.addView(act.pageHeader("Diagnostics", "A quick self-check of VELO"))
        col.addView(act.btn("Run checks again", true) { run() }, lpm(bottom = 12))
        col.addView(results)
        run()
    }

    private fun line(name: String, ok: Boolean, detail: String) {
        val c = act.card(12)
        val r = LinearLayout(act); r.orientation = LinearLayout.HORIZONTAL; r.gravity = Gravity.CENTER_VERTICAL
        val badge = act.tv(if (ok) "PASS" else "FAIL", 11.5f, P.onAccent, true)
        badge.setPadding(U.dp(8), U.dp(3), U.dp(8), U.dp(3)); badge.background = rounded(if (ok) P.success else P.danger, 8)
        r.addView(badge)
        r.addView(act.tv(name, 14f, P.text, true), lpm(w = 0, weight = 1f, start = 10))
        c.addView(r)
        if (detail.isNotEmpty()) c.addView(act.tv(detail, 12f, P.muted), lpm(top = 6))
        results.addView(c, lpm(bottom = 8))
    }

    private fun run() {
        results.removeAllViews(); results.orientation = LinearLayout.VERTICAL
        line("Download engine (yt-dlp)", Engine.ready, if (Engine.ready) "Ready" else (Engine.error ?: "Still starting. Try again in a moment."))
        line("FFmpeg (merge and convert)", Engine.ffmpegReady, if (Engine.ffmpegReady) "Ready" else (Engine.ffmpegError ?: "Still starting. Try again in a moment."))
        val cm = act.getSystemService(Context.CONNECTIVITY_SERVICE) as android.net.ConnectivityManager
        val online = cm.activeNetworkInfo?.isConnected == true
        line("Internet connection", online, if (online) "Connected" else "No connection found")
        val dir = act.getExternalFilesDir(null) ?: act.filesDir
        val writable = try { val f = File(dir, ".velo-check"); f.writeText("ok"); f.delete(); true } catch (e: Exception) { false }
        line("Storage for downloads", writable, if (writable) "Writable" else "VELO cannot write to storage")
        val free = dir.usableSpace
        line("Free space", free > 200L * 1024 * 1024, U.fmtBytes(free) + " free")
        line("Download folder", true, if (S.treeUri.isEmpty()) "Downloads / VELO" else S.treeName)
        line("Notifications", S.notifications, if (S.notifications) "Turned on in VELO settings" else "Turned off in VELO settings")
    }
}
