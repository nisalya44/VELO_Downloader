package com.velo.app

import android.Manifest
import android.app.Activity
import android.app.Dialog
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.BitmapFactory
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.DocumentsContract
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.Window
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import java.io.File

interface Screen { val view: View; fun destroy() {} }

class MainActivity : Activity() {
    lateinit var browser: BrowserScreen
    lateinit var overlay: FrameLayout
    val sheets = ArrayList<Sheet>()
    private lateinit var rootFrame: FrameLayout
    private lateinit var mainLayout: LinearLayout
    private lateinit var contentFrame: FrameLayout
    private var nav: LinearLayout? = null
    private var screenName = "browser"
    private var screen: Screen? = null
    private var tabSwitcher: View? = null
    private var fullView: View? = null
    private var fileCb: ValueCallback<Array<Uri>>? = null
    var onFolder: (() -> Unit)? = null
    var onWallpaper: (() -> Unit)? = null
    private val ui = Handler(Looper.getMainLooper())
    private var lastClip = ""
    private val dmListener: () -> Unit = { updateBadge() }
    private var navDownloadBadge: TextView? = null

    companion object { const val RC_FILE = 41; const val RC_TREE = 42; const val RC_WALL = 43; const val RC_PERM = 44 }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        U.update(this)
        applyBars()
        rootFrame = FrameLayout(this)
        overlay = FrameLayout(this)
        browser = BrowserScreen(this)
        setContentView(rootFrame)
        buildLayout()
        DM.listen(dmListener)
        handleIntent(intent)
        if (!S.welcomeShown) {
            S.welcomeShown = true
            ui.postDelayed({ showWelcome() }, 700)
        }
    }

    override fun onDestroy() { DM.unlisten(dmListener); super.onDestroy() }

    override fun onNewIntent(intent: Intent?) { super.onNewIntent(intent); handleIntent(intent) }

    private fun handleIntent(i: Intent?) {
        if (i == null) return
        when (i.action) {
            Intent.ACTION_VIEW -> i.data?.toString()?.let { browser.openInNewTab(it); show("browser") }
            Intent.ACTION_SEND -> {
                val t = i.getStringExtra(Intent.EXTRA_TEXT) ?: ""
                val u = Regex("https?://\\S+").find(t)?.value
                if (u != null) { show("browser"); LinkSheet(this, u).show() }
            }
        }
        i.getStringExtra("screen")?.let { show(it) }
    }

    // ---------- bars, layout ----------
    private fun applyBars() {
        window.statusBarColor = P.bg
        window.navigationBarColor = P.bg
        var flags = 0
        if (!S.dark) {
            flags = flags or View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR
            if (Build.VERSION.SDK_INT >= 26) flags = flags or View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR
        }
        window.decorView.systemUiVisibility = flags
        window.setBackgroundDrawable(android.graphics.drawable.ColorDrawable(P.bg))
    }

    private fun isWide() = U.screenWidthDp(this) >= 720

    fun buildLayout() {
        rootFrame.removeAllViews()
        (overlay.parent as? ViewGroup)?.removeView(overlay)
        rootFrame.setBackgroundColor(P.bg)
        mainLayout = LinearLayout(this)
        contentFrame = FrameLayout(this)
        nav = buildNav()
        if (isWide()) {
            mainLayout.orientation = LinearLayout.HORIZONTAL
            mainLayout.addView(nav, LinearLayout.LayoutParams(U.dp(84), ViewGroup.LayoutParams.MATCH_PARENT))
            mainLayout.addView(contentFrame, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f))
        } else {
            mainLayout.orientation = LinearLayout.VERTICAL
            mainLayout.addView(contentFrame, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
            mainLayout.addView(nav, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, U.dp(60)))
        }
        rootFrame.addView(mainLayout, FrameLayout.LayoutParams(-1, -1))
        rootFrame.addView(overlay, FrameLayout.LayoutParams(-1, -1))
        show(screenName)
    }

    private fun buildNav(): LinearLayout {
        val n = LinearLayout(this)
        val wide = isWide()
        n.orientation = if (wide) LinearLayout.VERTICAL else LinearLayout.HORIZONTAL
        n.setBackgroundColor(P.surface)
        n.gravity = if (wide) Gravity.CENTER_HORIZONTAL else Gravity.CENTER_VERTICAL
        if (wide) n.setPadding(0, U.dp(12), 0, 0)
        val items = listOf(Triple("browser", R2.search, "Browser"), Triple("downloads", R2.download, "Downloads"), Triple("history", R2.history, "History"), Triple("settings", R2.settings, "Settings"))
        items.forEach { (key, icon, label) ->
            val on = key == screenName
            val cell = FrameLayout(this)
            val inner = LinearLayout(this); inner.orientation = LinearLayout.VERTICAL; inner.gravity = Gravity.CENTER
            val iv = android.widget.ImageView(this); iv.setImageResource(icon)
            iv.imageTintList = android.content.res.ColorStateList.valueOf(if (on) P.accent else P.muted)
            val pill = FrameLayout(this)
            pill.background = if (on) rounded(if (S.dark) 0x337B68EE else 0x227B68EE, 16) else null
            pill.addView(iv, FrameLayout.LayoutParams(U.dp(24), U.dp(24), Gravity.CENTER))
            inner.addView(pill, LinearLayout.LayoutParams(U.dp(54), U.dp(30)))
            inner.addView(tv(label, 11f, if (on) P.accent else P.muted, on), lpm(top = 2))
            cell.addView(inner, FrameLayout.LayoutParams(-1, -1, Gravity.CENTER))
            if (key == "downloads") {
                val b = tv("", 10f, P.onAccent, true); b.gravity = Gravity.CENTER
                b.background = rounded(P.danger, 9); b.setPadding(U.dp(5), U.dp(1), U.dp(5), U.dp(1)); b.visibility = View.GONE
                cell.addView(b, FrameLayout.LayoutParams(-2, -2, Gravity.TOP or Gravity.CENTER_HORIZONTAL).also { it.setMargins(U.dp(22), U.dp(4), 0, 0) })
                navDownloadBadge = b
            }
            cell.background = rippled(null, 0x22888888)
            cell.setOnClickListener { show(key) }
            val lp = if (wide) LinearLayout.LayoutParams(-1, U.dp(72)) else LinearLayout.LayoutParams(0, -1, 1f)
            n.addView(cell, lp)
        }
        updateBadge()
        return n
    }

    private fun updateBadge() {
        val b = navDownloadBadge ?: return
        val n = DM.active().size
        b.text = n.toString(); b.visibility = if (n > 0) View.VISIBLE else View.GONE
    }

    fun show(name: String) {
        screenName = name
        screen?.destroy(); screen = null
        contentFrame.removeAllViews()
        val v: View = when (name) {
            "downloads" -> DownloadsScreen(this).also { screen = it }.view
            "history" -> HistoryScreen(this).also { screen = it }.view
            "settings" -> SettingsScreen(this).also { screen = it }.view
            "about" -> AboutScreen(this).also { screen = it }.view
            "diagnostics" -> DiagnosticsScreen(this).also { screen = it }.view
            else -> { screenName = "browser"; (browser.view.parent as? ViewGroup)?.removeView(browser.view); browser.view }
        }
        contentFrame.addView(v, FrameLayout.LayoutParams(-1, -1))
        // refresh nav highlight
        val old = nav
        val fresh = buildNav()
        if (old != null && old.parent is ViewGroup) {
            val parent = old.parent as ViewGroup
            val idx = parent.indexOfChild(old)
            val lp = old.layoutParams
            parent.removeView(old)
            parent.addView(fresh, idx, lp)
        }
        nav = fresh
    }

    fun themeChanged() {
        applyBars()
        browser.rebuild()
        buildLayout()
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        U.update(this)
        applyBars()
        sheets.toList().forEach { it.dismiss() }
        buildLayout()
    }

    // ---------- overlays ----------
    fun openDetect(tab: Tab?, mode: String) {
        if (tab == null || tab.start) { U.toast(this, "Open a web page first."); return }
        DetectSheet(this, tab, mode).show()
    }

    fun showMenu() {
        val s = Sheet(this, "VELO")
        fun row(icon: Int, label: String, action: () -> Unit) {
            val l = LinearLayout(this); l.orientation = LinearLayout.HORIZONTAL; l.gravity = Gravity.CENTER_VERTICAL
            l.setPadding(U.dp(8), U.dp(4), U.dp(8), U.dp(4))
            l.background = rippled(null, 0x22888888)
            l.addView(icon(icon, P.accent, 22, 10), LinearLayout.LayoutParams(U.dp(42), U.dp(42)))
            l.addView(tv(label, 15f, P.text), lpm(w = 0, weight = 1f, start = 8))
            l.setOnClickListener { s.dismiss(); action() }
            s.body.addView(l, lpm())
        }
        row(R2.add, "New tab") { browser.newTab(null, false); show("browser") }
        row(R2.person, "New Incognito tab") { browser.newTab(null, true); show("browser") }
        row(R2.tabs, "Tabs (${browser.tabs.size})") { openTabSwitcher() }
        row(R2.forward, "Forward") { browser.current?.webView?.let { if (it.canGoForward()) it.goForward() } }
        row(R2.download, "Downloads") { show("downloads") }
        row(R2.history, "History") { show("history") }
        row(R2.delete, "Delete browsing data") { askDeleteBrowsingData() }
        row(R2.settings, "Settings") { show("settings") }
        row(R2.book, "Welcome & feature guide") { showWelcome() }
        row(R2.wrench, "Diagnostics") { show("diagnostics") }
        row(R2.info, "About VELO") { show("about") }
        row(R2.close, "Exit") { finishAffinity() }
        s.show()
    }

    fun askDeleteBrowsingData() {
        val opts = arrayOf("Browsing history and searches", "Cache", "Cookies and site data")
        val on = booleanArrayOf(true, true, false)
        android.app.AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
            .setTitle("Delete browsing data")
            .setMultiChoiceItems(opts, on) { _, i, c -> on[i] = c }
            .setPositiveButton("Delete") { _, _ -> browser.clearBrowsingData(on[0], on[1], on[2]); U.toast(this, "Deleted") }
            .setNegativeButton("Cancel", null).show()
    }

    fun openTabSwitcher() {
        if (tabSwitcher != null) return
        val root = FrameLayout(this); root.setBackgroundColor(P.bg); root.isClickable = true
        val col = LinearLayout(this); col.orientation = LinearLayout.VERTICAL
        val head = LinearLayout(this); head.orientation = LinearLayout.HORIZONTAL; head.gravity = Gravity.CENTER_VERTICAL
        head.setPadding(U.dp(16), U.dp(10), U.dp(6), U.dp(6))
        head.addView(tv("Tabs", 20f, P.text, true), lpm(w = 0, weight = 1f))
        head.addView(btn("New", true) { closeTabSwitcher(); browser.newTab(null, false); show("browser") }, lpm(end = 8))
        head.addView(btn("Incognito", false) { closeTabSwitcher(); browser.newTab(null, true); show("browser") }, lpm(end = 4))
        head.addView(icon(R2.close) { closeTabSwitcher() })
        col.addView(head)
        val sc = ScrollView(this)
        val grid = LinearLayout(this); grid.orientation = LinearLayout.VERTICAL; grid.setPadding(U.dp(10), U.dp(4), U.dp(10), U.dp(20))
        val perRow = if (U.screenWidthDp(this) >= 600) 3 else 2
        val list = browser.tabs.toList()
        var row: LinearLayout? = null
        list.forEachIndexed { i, t ->
            if (i % perRow == 0) { row = LinearLayout(this); row!!.orientation = LinearLayout.HORIZONTAL; grid.addView(row, lpm(bottom = 8)) }
            val c = LinearLayout(this); c.orientation = LinearLayout.VERTICAL; c.setPadding(U.dp(12), U.dp(10), U.dp(6), U.dp(12))
            c.background = rippled(rounded(P.surface, 14, if (t === browser.current) P.accent else P.border, if (t === browser.current) 2 else 1))
            val top = LinearLayout(this); top.orientation = LinearLayout.HORIZONTAL; top.gravity = Gravity.CENTER_VERTICAL
            val dot = tv(t.title.take(1).uppercase().ifEmpty { "V" }, 12f, P.onAccent, true); dot.gravity = Gravity.CENTER
            dot.background = rounded(if (t.incognito) P.accent else colorOf(t.title), 12)
            top.addView(dot, LinearLayout.LayoutParams(U.dp(24), U.dp(24)))
            top.addView(tv(if (t.incognito) "Incognito" else U.host(t.url).ifEmpty { "New tab" }, 11.5f, if (t.incognito) P.accent2 else P.muted), lpm(w = 0, weight = 1f, start = 8))
            top.addView(icon(R2.close, P.muted, 16, 6) { closeTabSwitcher(); browser.closeTab(t); if (browser.tabs.size > 1 || true) ui.post { openTabSwitcher() } })
            c.addView(top)
            val title = tv(t.title, 13.5f, P.text, true); title.maxLines = 3; title.ellipsize = android.text.TextUtils.TruncateAt.END
            c.addView(title, lpm(top = 10))
            c.setOnClickListener { closeTabSwitcher(); browser.switchTo(t); show("browser") }
            row!!.addView(c, lpm(w = 0, h = U.dp(120), weight = 1f, end = 8))
        }
        val rem = (perRow - list.size % perRow) % perRow
        for (n in 0 until rem) row?.addView(View(this), lpm(w = 0, h = 1, weight = 1f, end = 8))
        sc.addView(grid)
        col.addView(sc, LinearLayout.LayoutParams(-1, 0, 1f))
        val box = MaxWidth(this, 760)
        box.addView(col, FrameLayout.LayoutParams(-1, -1))
        root.addView(box, FrameLayout.LayoutParams(-1, -1, Gravity.CENTER_HORIZONTAL))
        overlay.addView(root, FrameLayout.LayoutParams(-1, -1))
        tabSwitcher = root
    }

    fun closeTabSwitcher() { tabSwitcher?.let { overlay.removeView(it) }; tabSwitcher = null }

    fun showFullscreen(v: View) {
        fullView = v
        mainLayout.visibility = View.GONE
        overlay.visibility = View.GONE
        rootFrame.addView(v, FrameLayout.LayoutParams(-1, -1))
        window.decorView.systemUiVisibility = View.SYSTEM_UI_FLAG_FULLSCREEN or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY or View.SYSTEM_UI_FLAG_LAYOUT_STABLE
    }

    fun hideFullscreen() {
        fullView?.let { rootFrame.removeView(it) }
        fullView = null
        mainLayout.visibility = View.VISIBLE
        overlay.visibility = View.VISIBLE
        applyBars()
    }

    // ---------- welcome ----------
    fun showWelcome() { WelcomeDialog(this).show() }

    // ---------- permissions, pickers ----------
    fun askNotifyPermission() {
        val need = ArrayList<String>()
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED && !S.askedNotif) { need.add(Manifest.permission.POST_NOTIFICATIONS); S.askedNotif = true }
        if (Build.VERSION.SDK_INT <= 28 && checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED) need.add(Manifest.permission.WRITE_EXTERNAL_STORAGE)
        if (need.isNotEmpty()) requestPermissions(need.toTypedArray(), RC_PERM)
    }

    fun chooseFile(cb: ValueCallback<Array<Uri>>, p: WebChromeClient.FileChooserParams): Boolean {
        fileCb?.onReceiveValue(null)
        fileCb = cb
        return try {
            val i = Intent(Intent.ACTION_GET_CONTENT); i.addCategory(Intent.CATEGORY_OPENABLE); i.type = "*/*"
            if (p.mode == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE) i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
            startActivityForResult(i, RC_FILE); true
        } catch (e: Exception) { fileCb = null; cb.onReceiveValue(null); false }
    }

    fun pickFolder(done: () -> Unit) {
        onFolder = done
        try {
            val i = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE)
            i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION)
            startActivityForResult(i, RC_TREE)
        } catch (e: Exception) { U.toast(this, "This phone cannot choose a folder.") }
    }

    fun pickWallpaper(done: () -> Unit) {
        onWallpaper = done
        try {
            val i = Intent(Intent.ACTION_OPEN_DOCUMENT); i.addCategory(Intent.CATEGORY_OPENABLE); i.type = "image/*"
            startActivityForResult(i, RC_WALL)
        } catch (e: Exception) { U.toast(this, "This phone cannot choose a picture.") }
    }

    override fun onActivityResult(req: Int, res: Int, data: Intent?) {
        super.onActivityResult(req, res, data)
        when (req) {
            RC_FILE -> {
                val out: Array<Uri>? = if (res == RESULT_OK && data != null) {
                    val c = data.clipData
                    if (c != null) Array(c.itemCount) { c.getItemAt(it).uri } else data.data?.let { arrayOf(it) }
                } else null
                fileCb?.onReceiveValue(out); fileCb = null
            }
            RC_TREE -> if (res == RESULT_OK && data?.data != null) {
                val u = data.data!!
                try { contentResolver.takePersistableUriPermission(u, Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION) } catch (e: Exception) { }
                S.treeUri = u.toString()
                S.treeName = try { Uri.decode(DocumentsContract.getTreeDocumentId(u)).substringAfter(':').ifEmpty { "Chosen folder" } } catch (e: Exception) { "Chosen folder" }
                onFolder?.invoke()
            }
            RC_WALL -> if (res == RESULT_OK && data?.data != null) {
                try {
                    val u = data.data!!
                    val o = BitmapFactory.Options(); o.inJustDecodeBounds = true
                    contentResolver.openInputStream(u)?.use { BitmapFactory.decodeStream(it, null, o) }
                    var s = 1
                    while (o.outWidth / s > 2400 || o.outHeight / s > 2400) s *= 2
                    val o2 = BitmapFactory.Options(); o2.inSampleSize = s
                    val bmp = contentResolver.openInputStream(u)?.use { BitmapFactory.decodeStream(it, null, o2) }
                    if (bmp != null) {
                        File(filesDir, "wallpaper.jpg").outputStream().use { bmp.compress(android.graphics.Bitmap.CompressFormat.JPEG, 88, it) }
                        S.wallpaper = true
                        onWallpaper?.invoke()
                    } else U.toast(this, "That picture could not be used.")
                } catch (e: Exception) { U.toast(this, "That picture could not be used.") }
            }
        }
    }

    // ---------- clipboard link ----------
    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) checkClipboard()
    }

    private fun checkClipboard() {
        if (!S.clipboardDetect || !S.welcomeShown) return
        try {
            val cm = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
            val t = cm.primaryClip?.getItemAt(0)?.coerceToText(this)?.toString() ?: return
            val url = Regex("https?://\\S+").find(t)?.value ?: return
            if (url == lastClip) return
            lastClip = url
            val bar = LinearLayout(this); bar.orientation = LinearLayout.HORIZONTAL; bar.gravity = Gravity.CENTER_VERTICAL
            bar.setPadding(U.dp(14), U.dp(8), U.dp(6), U.dp(8))
            bar.background = rounded(P.surface, 16, P.accent, 2); bar.elevation = U.dp(8).toFloat()
            val txt = LinearLayout(this); txt.orientation = LinearLayout.VERTICAL
            txt.addView(tv("Link copied", 13f, P.text, true))
            txt.addView(tv(U.host(url).ifEmpty { url }, 12f, P.muted))
            bar.addView(txt, lpm(w = 0, weight = 1f))
            val holder = FrameLayout(this)
            bar.addView(btn("Check", true) { overlay.removeView(holder); LinkSheet(this, url).show() }, lpm(end = 6))
            bar.addView(btn("Open", false) { overlay.removeView(holder); browser.openInNewTab(url); show("browser") }, lpm(end = 2))
            bar.addView(icon(R2.close, P.muted, 18, 8) { overlay.removeView(holder) })
            holder.addView(bar, FrameLayout.LayoutParams(-1, -2).also { it.setMargins(U.dp(12), U.dp(12), U.dp(12), 0) })
            overlay.addView(holder, FrameLayout.LayoutParams(-1, -2, Gravity.TOP))
            ui.postDelayed({ overlay.removeView(holder) }, 10000)
        } catch (e: Exception) { }
    }

    // ---------- lifecycle ----------
    override fun onPause() { browser.onPause(); super.onPause() }
    override fun onResume() { super.onResume(); browser.onResume() }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        if (fullView != null) { browser.onBack(); return }
        if (sheets.isNotEmpty()) { sheets.last().dismiss(); return }
        if (tabSwitcher != null) { closeTabSwitcher(); return }
        if (screenName != "browser") { show(if (screenName == "diagnostics" || screenName == "about") "settings" else "browser"); return }
        if (!browser.onBack()) {
            @Suppress("DEPRECATION") super.onBackPressed()
        }
    }
}

/** First-run welcome pop-up. It opens by itself once, and any time from the menu. */
class WelcomeDialog(private val act: MainActivity) {
    private class Feature(val icon: Int, val title: String, val text: String)
    private val features = listOf(
        Feature(R2.search, "Browse your way", "Tabs, a private Incognito tab and a start page with your favourite sites."),
        Feature(R2.video, "Video detection", "Finds the videos on a page. Pick the quality and format, then save."),
        Feature(R2.music, "Audio detection", "Finds audio on a page, or saves the sound of a video as MP3 or M4A."),
        Feature(R2.image, "Image detection", "Lists every picture on the page. Choose size and quality, then download."),
        Feature(R2.download, "Downloads that keep going", "If one method fails VELO tries the next. Paused or failed downloads can be resumed or retried."),
        Feature(R2.pause, "Easy download manager", "Pause all, resume all, retry all, delete unfinished, filters, search and a download schedule."),
        Feature(R2.link, "Playlists, captions & covers", "Choose items from a playlist and save subtitles and cover pictures with them."),
        Feature(R2.shield, "Ads kept apart", "Likely ads are listed separately so they do not mix with real videos."),
        Feature(R2.folder, "Yours to control", "Choose your download folder, organise into subfolders, clear history, light or dark theme.")
    )

    fun show() {
        val d = Dialog(act)
        d.requestWindowFeature(Window.FEATURE_NO_TITLE)
        d.window?.setBackgroundDrawable(android.graphics.drawable.ColorDrawable(Color.TRANSPARENT))
        val outer = FrameLayout(act)
        val box = MaxWidth(act, 560)
        val card = LinearLayout(act); card.orientation = LinearLayout.VERTICAL
        card.background = android.graphics.drawable.GradientDrawable(android.graphics.drawable.GradientDrawable.Orientation.TOP_BOTTOM, intArrayOf(0xFF241C63.toInt(), 0xFF0C0B1A.toInt())).also { it.cornerRadius = U.dp(24).toFloat(); it.setStroke(U.dp(1), 0xFF2A2850.toInt()) }

        val hero = LinearLayout(act); hero.orientation = LinearLayout.VERTICAL; hero.gravity = Gravity.CENTER_HORIZONTAL
        hero.setPadding(U.dp(20), U.dp(22), U.dp(20), U.dp(8))
        val logo = android.widget.ImageView(act); logo.setImageResource(R.drawable.velo_logo)
        hero.addView(logo, lpm(w = U.dp(68), h = U.dp(68)))
        hero.addView(act.tv("Welcome to VELO", 24f, 0xFFEDEBFA.toInt(), true), lpm(top = 10))
        hero.addView(act.tv("Your browser and download manager in one. Here is what VELO can do.", 13f, 0xFFA1A1B5.toInt()).also { it.gravity = Gravity.CENTER }, lpm(top = 6))
        card.addView(hero)

        val maxH = { (act.resources.displayMetrics.heightPixels * 0.9f).toInt() - U.dp(250) }
        val sc = MaxScroll(act, maxH)
        val grid = LinearLayout(act); grid.orientation = LinearLayout.VERTICAL; grid.setPadding(U.dp(12), U.dp(8), U.dp(12), U.dp(8))
        val wDp = U.screenWidthDp(act)
        val cols = if (wDp >= 520) 3 else if (wDp >= 340) 2 else 1
        var row: LinearLayout? = null
        features.forEachIndexed { i, f ->
            if (i % cols == 0) { row = LinearLayout(act); row!!.orientation = LinearLayout.HORIZONTAL; grid.addView(row, lpm(bottom = 8)) }
            val c = LinearLayout(act); c.orientation = LinearLayout.VERTICAL; c.setPadding(U.dp(12), U.dp(12), U.dp(10), U.dp(12))
            c.background = rounded(0xFF16152B.toInt(), 14, 0xFF2A2850.toInt())
            val ic = android.widget.ImageView(act); ic.setImageResource(f.icon); ic.imageTintList = android.content.res.ColorStateList.valueOf(0xFF0C0B1A.toInt())
            ic.setPadding(U.dp(8), U.dp(8), U.dp(8), U.dp(8))
            ic.background = android.graphics.drawable.GradientDrawable(android.graphics.drawable.GradientDrawable.Orientation.TL_BR, intArrayOf(P.accent, P.accent2)).also { it.cornerRadius = U.dp(10).toFloat() }
            c.addView(ic, LinearLayout.LayoutParams(U.dp(36), U.dp(36)))
            c.addView(act.tv(f.title, 13.5f, 0xFFEDEBFA.toInt(), true), lpm(top = 8))
            c.addView(act.tv(f.text, 12f, 0xFFA1A1B5.toInt()), lpm(top = 3))
            row!!.addView(c, lpm(w = 0, weight = 1f, end = 8))
            // gentle fade-in
            c.alpha = 0f; c.translationY = U.dp(10).toFloat()
            c.animate().alpha(1f).translationY(0f).setStartDelay(60L * i).setDuration(320).start()
        }
        val rem = (cols - features.size % cols) % cols
        for (n in 0 until rem) row?.addView(View(act), lpm(w = 0, h = 1, weight = 1f, end = 8))
        sc.addView(grid)
        card.addView(sc, LinearLayout.LayoutParams(-1, -2))

        val foot = LinearLayout(act); foot.orientation = LinearLayout.VERTICAL; foot.setPadding(U.dp(16), U.dp(8), U.dp(16), U.dp(16))
        val status = act.tv("", 12.5f, P.accent2)
        foot.addView(act.btn("Download feature guide (PDF)", false) {
            if (Build.VERSION.SDK_INT <= 28 && act.checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED) {
                act.askNotifyPermission()
                status.text = "Allow storage access, then press the button again."
            } else {
                status.text = if (Storage.saveGuide(act)) "Saved to your Downloads folder as VELO-Feature-Guide.pdf" else "Could not save the guide. Please try again."
            }
        })
        foot.addView(status, lpm(top = 6, bottom = 6))
        foot.addView(act.btn("Get started", true) { d.dismiss() })
        foot.addView(act.tv("This window opens by itself only the first time. Open it again from the VELO menu: Welcome & feature guide.", 11.5f, 0xFFA1A1B5.toInt()).also { it.gravity = Gravity.CENTER }, lpm(top = 10))
        card.addView(foot)

        box.addView(card, FrameLayout.LayoutParams(-1, -2))
        outer.addView(box, FrameLayout.LayoutParams(-1, -2, Gravity.CENTER))
        outer.setPadding(U.dp(14), U.dp(24), U.dp(14), U.dp(24))
        d.setContentView(outer)
        d.setOnDismissListener { act.askNotifyPermission() }
        d.show()
        d.window?.setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
    }
}
