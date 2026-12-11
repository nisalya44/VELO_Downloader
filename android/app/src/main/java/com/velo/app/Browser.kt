package com.velo.app

import android.app.AlertDialog
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.webkit.ConsoleMessage
import android.webkit.CookieManager
import android.webkit.GeolocationPermissions
import android.webkit.JsResult
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.TextView
import java.io.File
import java.net.URLEncoder

class Tab(val id: Int, val incognito: Boolean) {
    var webView: WebView? = null
    var title = "New tab"
    var url = ""
    var progress = 0
    var loading = false
    var start = true
    var favicon: Bitmap? = null
    val net = LinkedHashMap<String, Found>()
    fun ua(): String? = webView?.settings?.userAgentString
    fun cookie(u: String): String? = try { CookieManager.getInstance().getCookie(u) } catch (e: Exception) { null }
}

class BrowserScreen(private val act: MainActivity) {
    val tabs = ArrayList<Tab>()
    var current: Tab? = null
    private var nextId = 1
    private val ui = Handler(Looper.getMainLooper())

    val view = LinearLayout(act)
    private val content = FrameLayout(act)
    private val webHolder = FrameLayout(act)
    private val startHolder = FrameLayout(act)
    private lateinit var address: EditText
    private lateinit var progressBar: ProgressBar
    private lateinit var tabCount: TextView
    private lateinit var reloadIcon: ImageView
    private lateinit var fab: FrameLayout
    private lateinit var badge: TextView
    private var customView: View? = null
    private var customCallback: WebChromeClient.CustomViewCallback? = null

    init { build(); newTab(null, false) }

    /** Rebuilds the toolbar and start page (used when the theme changes). Open tabs are kept. */
    fun rebuild() {
        view.removeAllViews(); content.removeAllViews(); webHolder.removeAllViews(); startHolder.removeAllViews()
        build()
        current?.let { switchTo(it) }
    }

    // ---------- layout ----------
    private fun build() {
        view.orientation = LinearLayout.VERTICAL
        view.setBackgroundColor(P.bg)
        val bar = LinearLayout(act); bar.orientation = LinearLayout.HORIZONTAL; bar.gravity = Gravity.CENTER_VERTICAL
        bar.setPadding(U.dp(4), U.dp(2), U.dp(4), 0)
        bar.addView(act.icon(R2.back) { goBack() })
        bar.addView(act.icon(R2.forward) { current?.webView?.let { if (it.canGoForward()) it.goForward() } })
        reloadIcon = act.icon(R2.reload) { reloadOrStop() }
        bar.addView(reloadIcon)
        bar.addView(act.icon(R2.home) { goHome() })
        bar.addView(View(act), LinearLayout.LayoutParams(0, 1, 1f))
        val tabBtn = FrameLayout(act)
        tabBtn.addView(act.icon(R2.tabs) { act.openTabSwitcher() })
        tabCount = act.tv("1", 11f, P.text, true); tabCount.gravity = Gravity.CENTER
        tabBtn.addView(tabCount, FrameLayout.LayoutParams(U.dp(44), U.dp(44), Gravity.CENTER))
        bar.addView(tabBtn, LinearLayout.LayoutParams(U.dp(44), U.dp(44)))
        bar.addView(act.icon(R2.more) { act.showMenu() })
        view.addView(bar)

        address = EditText(act)
        address.hint = "Search or enter address"
        address.setHintTextColor(P.muted); address.setTextColor(P.text)
        address.setTextSize(android.util.TypedValue.COMPLEX_UNIT_SP, 15f)
        address.isSingleLine = true
        address.imeOptions = EditorInfo.IME_ACTION_GO
        address.inputType = android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_VARIATION_URI
        address.setPadding(U.dp(16), U.dp(10), U.dp(16), U.dp(10))
        address.background = rounded(P.surface2, 24, P.border)
        address.setSelectAllOnFocus(true)
        address.setOnEditorActionListener { _, id, ev ->
            if (id == EditorInfo.IME_ACTION_GO || (ev != null && ev.keyCode == KeyEvent.KEYCODE_ENTER)) { go(address.text.toString()); true } else false
        }
        view.addView(address, lpm(top = 4, bottom = 6, start = 10, end = 10))

        progressBar = ProgressBar(act, null, android.R.attr.progressBarStyleHorizontal)
        progressBar.max = 100
        progressBar.progressTintList = android.content.res.ColorStateList.valueOf(P.accent2)
        progressBar.visibility = View.INVISIBLE
        view.addView(progressBar, lpm(h = U.dp(3)))

        content.addView(webHolder, FrameLayout.LayoutParams(-1, -1))
        content.addView(startHolder, FrameLayout.LayoutParams(-1, -1))
        fab = FrameLayout(act)
        val fabBg = FrameLayout(act)
        fabBg.background = rounded(P.accent, 28)
        fabBg.elevation = U.dp(6).toFloat()
        val ic = ImageView(act); ic.setImageResource(R2.download)
        ic.imageTintList = android.content.res.ColorStateList.valueOf(P.onAccent)
        ic.setPadding(U.dp(15), U.dp(15), U.dp(15), U.dp(15))
        fabBg.addView(ic, FrameLayout.LayoutParams(U.dp(56), U.dp(56)))
        fabBg.setOnClickListener { act.openDetect(current, "media") }
        fabBg.setOnLongClickListener { act.choose("Detect", listOf("Videos", "Audio", "Pictures"), -1) { i -> act.openDetect(current, listOf("media", "audio", "image")[i]) }; true }
        fab.addView(fabBg, FrameLayout.LayoutParams(U.dp(56), U.dp(56)))
        badge = act.tv("", 11f, P.onAccent, true); badge.gravity = Gravity.CENTER
        badge.background = rounded(P.danger, 10); badge.setPadding(U.dp(5), U.dp(2), U.dp(5), U.dp(2)); badge.visibility = View.GONE
        fab.addView(badge, FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP or Gravity.END))
        content.addView(fab, FrameLayout.LayoutParams(U.dp(64), U.dp(64), Gravity.BOTTOM or Gravity.END).also { it.setMargins(0, 0, U.dp(14), U.dp(14)) })
        view.addView(content, LinearLayout.LayoutParams(-1, 0, 1f))
    }

    // ---------- tabs ----------
    fun newTab(url: String?, incognito: Boolean): Tab {
        val t = Tab(nextId++, incognito)
        tabs.add(t)
        if (url != null) { t.start = false; ensureWebView(t); t.webView?.loadUrl(url) }
        switchTo(t)
        refreshChrome()
        return t
    }

    fun switchTo(t: Tab) {
        current?.webView?.onPause()
        current = t
        webHolder.removeAllViews()
        if (!t.start) { ensureWebView(t); t.webView?.let { webHolder.addView(it, FrameLayout.LayoutParams(-1, -1)); it.onResume() } }
        refreshChrome()
    }

    fun closeTab(t: Tab) {
        val idx = tabs.indexOf(t)
        tabs.remove(t)
        t.webView?.let { w ->
            (w.parent as? ViewGroup)?.removeView(w)
            if (t.incognito) { w.clearHistory(); w.clearCache(true); w.clearFormData() }
            w.destroy()
        }
        t.webView = null
        if (tabs.isEmpty()) newTab(null, false)
        else if (current === t) switchTo(tabs[(idx - 1).coerceAtLeast(0)])
        refreshChrome()
    }

    private fun ensureWebView(t: Tab) {
        if (t.webView != null) return
        val wv = WebView(act)
        t.webView = wv
        val s = wv.settings
        s.javaScriptEnabled = true
        s.domStorageEnabled = true
        s.loadWithOverviewMode = true
        s.useWideViewPort = true
        s.setSupportZoom(true); s.builtInZoomControls = true; s.displayZoomControls = false
        s.allowFileAccess = false; s.allowContentAccess = false
        s.mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
        s.userAgentString = s.userAgentString.replace("; wv", "").replace(" Version/4.0", "")
        if (t.incognito) s.cacheMode = WebSettings.LOAD_NO_CACHE
        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(wv, true)
        wv.setBackgroundColor(if (S.dark) 0xFF0C0B1A.toInt() else 0xFFFFFFFF.toInt())

        wv.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(v: WebView, r: WebResourceRequest): Boolean {
                val u = r.url.toString()
                if (u.startsWith("http://") || u.startsWith("https://")) return false
                try {
                    if (u.startsWith("intent:")) {
                        val i = Intent.parseUri(u, Intent.URI_INTENT_SCHEME)
                        val fb = i.getStringExtra("browser_fallback_url")
                        if (fb != null) v.loadUrl(fb) else act.startActivity(i)
                    } else act.startActivity(Intent(Intent.ACTION_VIEW, r.url))
                } catch (e: Exception) { }
                return true
            }
            override fun onPageStarted(v: WebView, url: String, icon: Bitmap?) {
                t.url = url; t.loading = true; t.start = false
                synchronized(t.net) { t.net.clear() }
                if (t === current) { refreshChrome(); startHolder.visibility = View.GONE }
            }
            override fun onPageFinished(v: WebView, url: String) {
                t.loading = false; t.url = url
                t.title = v.title?.ifEmpty { null } ?: url
                if (!t.incognito) Hist.add("browse", t.title, url)
                if (t === current) refreshChrome()
            }
            override fun shouldInterceptRequest(v: WebView, r: WebResourceRequest): WebResourceResponse? {
                Detect.sniff(t.net, r.url.toString())
                ui.post { if (t === current) updateBadge() }
                return null
            }
            override fun onReceivedError(v: WebView, r: WebResourceRequest, e: WebResourceError) {
                if (!r.isForMainFrame) return
                val u = r.url.toString()
                val bg = if (S.dark) "#0C0B1A" else "#F6F5FD"; val fg = if (S.dark) "#EDEBFA" else "#1B1933"
                val html = "<html><head><meta name='viewport' content='width=device-width,initial-scale=1'></head><body style='background:$bg;color:$fg;font-family:sans-serif;text-align:center;padding:48px 24px'>" +
                    "<div style='font-size:42px'>&#9888;</div><h2>This page could not be opened</h2><p style='opacity:.7'>${e.description}</p>" +
                    "<p><a href='$u' style='color:#7B68EE;font-size:18px'>Try again</a></p></body></html>"
                v.loadDataWithBaseURL(u, html, "text/html", "utf-8", u)
            }
        }
        wv.webChromeClient = object : WebChromeClient() {
            override fun onProgressChanged(v: WebView, p: Int) { t.progress = p; if (t === current) updateProgress() }
            override fun onReceivedTitle(v: WebView, title: String?) { if (!title.isNullOrEmpty()) { t.title = title; if (t === current) refreshChrome() } }
            override fun onReceivedIcon(v: WebView, icon: Bitmap?) { t.favicon = icon }
            override fun onShowCustomView(v: View, cb: CustomViewCallback) {
                customView = v; customCallback = cb
                act.showFullscreen(v)
            }
            override fun onHideCustomView() { exitFullscreen() }
            override fun onShowFileChooser(w: WebView, cb: ValueCallback<Array<Uri>>, p: FileChooserParams): Boolean = act.chooseFile(cb, p)
            override fun onGeolocationPermissionsShowPrompt(origin: String, cb: GeolocationPermissions.Callback) { cb.invoke(origin, false, false) }
            override fun onPermissionRequest(r: PermissionRequest) { r.deny() }
            override fun onJsAlert(v: WebView, url: String, message: String, r: JsResult): Boolean {
                AlertDialog.Builder(act, android.R.style.Theme_DeviceDefault_Dialog_Alert).setMessage(message).setPositiveButton("OK") { _, _ -> r.confirm() }.setOnCancelListener { r.cancel() }.show(); return true
            }
            override fun onJsConfirm(v: WebView, url: String, message: String, r: JsResult): Boolean {
                AlertDialog.Builder(act, android.R.style.Theme_DeviceDefault_Dialog_Alert).setMessage(message).setPositiveButton("OK") { _, _ -> r.confirm() }.setNegativeButton("Cancel") { _, _ -> r.cancel() }.setOnCancelListener { r.cancel() }.show(); return true
            }
            override fun onConsoleMessage(m: ConsoleMessage): Boolean = true
        }
        wv.setDownloadListener { url, ua, disposition, mime, _ ->
            val d = DM.newItem()
            d.kind = "file"; d.useEngine = false; d.mediaUrl = url; d.pageUrl = t.url; d.userAgent = ua; d.cookies = t.cookie(url)
            d.mime = mime; d.fileName = Direct.fileNameFrom(disposition, url)
            d.title = d.fileName ?: Detect.nameOf(url); d.site = U.host(t.url); d.optionLabel = "File"
            DM.add(listOf(d)); act.askNotifyPermission()
            U.toast(act, "Added to downloads")
        }
        wv.setOnLongClickListener {
            val h = wv.hitTestResult
            val type = h.type; val extra = h.extra
            if (extra != null && (type == WebView.HitTestResult.SRC_ANCHOR_TYPE || type == WebView.HitTestResult.SRC_IMAGE_ANCHOR_TYPE || type == WebView.HitTestResult.IMAGE_TYPE)) {
                val isImg = type != WebView.HitTestResult.SRC_ANCHOR_TYPE
                val opts = ArrayList<String>()
                opts.add("Open in new tab"); opts.add("Open in Incognito tab"); opts.add("Copy link")
                if (isImg) opts.add("Download picture")
                act.choose(extra.take(60), opts, -1) { i ->
                    when (opts[i]) {
                        "Open in new tab" -> newTab(extra, false)
                        "Open in Incognito tab" -> newTab(extra, true)
                        "Copy link" -> { (act.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager).setPrimaryClip(ClipData.newPlainText("link", extra)); U.toast(act, "Link copied") }
                        else -> {
                            val d = DM.newItem(); d.kind = "image"; d.useEngine = false; d.mediaUrl = extra; d.pageUrl = t.url
                            d.title = Detect.nameOf(extra); d.optionId = "i-0"; d.optionLabel = "Original"; d.site = U.host(t.url)
                            d.userAgent = t.ua(); d.cookies = t.cookie(extra)
                            DM.add(listOf(d)); act.askNotifyPermission(); U.toast(act, "Added to downloads")
                        }
                    }
                }
                true
            } else false
        }
    }

    // ---------- navigation ----------
    private fun normalize(raw: String): String {
        val s = raw.trim()
        if (s.isEmpty()) return ""
        if (s.startsWith("http://") || s.startsWith("https://")) return s
        if (!s.contains(' ') && (s.contains('.') || s.startsWith("localhost")) && !s.startsWith("file:") && !s.startsWith("content:")) return "https://$s"
        return "https://www.google.com/search?q=" + URLEncoder.encode(s, "UTF-8")
    }

    fun go(raw: String) {
        val t = current ?: return
        val url = normalize(raw)
        if (url.isEmpty()) return
        if (url.contains("google.com/search?q=")) Hist.add("search", raw.trim(), url)
        hideKeyboard()
        t.start = false
        ensureWebView(t)
        if (t.webView?.parent == null) { webHolder.removeAllViews(); webHolder.addView(t.webView, FrameLayout.LayoutParams(-1, -1)) }
        startHolder.visibility = View.GONE
        t.webView?.loadUrl(url)
        refreshChrome()
    }

    fun openInNewTab(url: String) { newTab(url, false) }

    fun goHome() {
        val t = current ?: return
        if (S.homeSite && S.homeUrl.isNotEmpty()) { go(S.homeUrl); return }
        t.start = true; t.url = ""; t.title = "New tab"
        t.webView?.stopLoading()
        refreshChrome()
    }

    private fun reloadOrStop() {
        val t = current ?: return
        val w = t.webView ?: return
        if (t.loading) w.stopLoading() else w.reload()
    }

    fun goBack() {
        val t = current ?: return
        val w = t.webView
        if (w != null && !t.start && w.canGoBack()) w.goBack() else if (!t.start) goHome()
    }

    /** Returns true when the back press was used. */
    fun onBack(): Boolean {
        if (customView != null) { exitFullscreen(); return true }
        val t = current ?: return false
        val w = t.webView
        if (!t.start && w != null && w.canGoBack()) { w.goBack(); return true }
        if (!t.start) { if (tabs.size > 1) closeTab(t) else goHome(); return true }
        if (tabs.size > 1) { closeTab(t); return true }
        return false
    }

    fun focusAddress() { address.requestFocus(); (act.getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager).showSoftInput(address, 0) }
    private fun hideKeyboard() { address.clearFocus(); (act.getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager).hideSoftInputFromWindow(address.windowToken, 0) }

    private fun exitFullscreen() {
        if (customView == null) return
        act.hideFullscreen()
        customCallback?.onCustomViewHidden()
        customView = null; customCallback = null
    }

    // ---------- chrome ----------
    fun refreshChrome() {
        val t = current ?: return
        tabCount.text = tabs.size.toString()
        tabCount.setTextColor(if (t.incognito) P.accent2 else P.text)
        if (!address.hasFocus()) address.setText(if (t.start) "" else t.url)
        address.background = rounded(P.surface2, 24, if (t.incognito) P.accent else P.border, if (t.incognito) 2 else 1)
        reloadIcon.setImageResource(if (t.loading) R2.close else R2.reload)
        if (t.start) { buildStart(); startHolder.visibility = View.VISIBLE } else startHolder.visibility = View.GONE
        updateProgress(); updateBadge()
        fab.visibility = if (t.start) View.GONE else View.VISIBLE
    }

    private fun updateProgress() {
        val t = current ?: return
        progressBar.progress = t.progress
        progressBar.visibility = if (t.loading && t.progress < 100) View.VISIBLE else View.INVISIBLE
        reloadIcon.setImageResource(if (t.loading) R2.close else R2.reload)
    }

    private fun updateBadge() {
        val t = current ?: return
        val n = synchronized(t.net) { t.net.values.count { !it.isAd } }
        badge.text = if (n > 99) "99+" else n.toString()
        badge.visibility = if (n > 0) View.VISIBLE else View.GONE
    }

    // ---------- start page ----------
    private fun buildStart() {
        startHolder.removeAllViews()
        val t = current
        val bgView = View(act)
        val wall = File(act.filesDir, "wallpaper.jpg")
        if (S.wallpaper && wall.exists()) {
            val iv = ImageView(act); iv.scaleType = ImageView.ScaleType.CENTER_CROP
            iv.setImageBitmap(android.graphics.BitmapFactory.decodeFile(wall.absolutePath))
            startHolder.addView(iv, FrameLayout.LayoutParams(-1, -1))
            bgView.setBackgroundColor(if (S.dark) 0xAA0C0B1A.toInt() else 0x99FFFFFF.toInt())
        } else {
            val top = if (S.dark) 0xFF241C63.toInt() else 0xFFE4DFFF.toInt()
            bgView.background = GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM, intArrayOf(top, P.bg, P.bg))
        }
        startHolder.addView(bgView, FrameLayout.LayoutParams(-1, -1))
        val scroll = ScrollView(act); scroll.isFillViewport = true
        val box = MaxWidth(act, 560)
        val col = LinearLayout(act); col.orientation = LinearLayout.VERTICAL; col.gravity = Gravity.CENTER_HORIZONTAL
        col.setPadding(U.dp(20), U.dp(36), U.dp(20), U.dp(100))
        val logo = ImageView(act); logo.setImageResource(R.drawable.velo_logo)
        col.addView(logo, lpm(w = U.dp(84), h = U.dp(84)))
        val word = act.tv(if (t?.incognito == true) "VELO Incognito" else "VELO", 30f, P.text, true)
        word.letterSpacing = 0.12f
        col.addView(word, lpm(top = 12))
        col.addView(act.tv(if (t?.incognito == true) "Pages you open here stay out of your history." else "Browse. Detect. Download.", 13f, P.muted), lpm(top = 6, bottom = 22))
        val search = act.tv("Search or enter address", 15f, P.muted)
        search.gravity = Gravity.CENTER_VERTICAL
        search.setPadding(U.dp(18), U.dp(14), U.dp(18), U.dp(14))
        search.background = rippled(rounded(P.surface, 28, P.border))
        search.setOnClickListener { focusAddress() }
        col.addView(search, lpm())
        col.addView(act.tv("Speed dial", 13f, P.muted, true), lpm(top = 26, bottom = 10))
        val dials = S.dials()
        val perRow = if (U.screenWidthDp(act) >= 600) 5 else 4
        val all = ArrayList<Dial?>(dials); all.add(null)
        var row: LinearLayout? = null
        all.forEachIndexed { i, d ->
            if (i % perRow == 0) { row = LinearLayout(act); row!!.orientation = LinearLayout.HORIZONTAL; col.addView(row, lpm(bottom = 10)) }
            val cell = LinearLayout(act); cell.orientation = LinearLayout.VERTICAL; cell.gravity = Gravity.CENTER_HORIZONTAL
            val circle = act.tv(if (d == null) "+" else d.name.take(1).uppercase(), 20f, P.onAccent, true)
            circle.gravity = Gravity.CENTER
            circle.background = rippled(rounded(if (d == null) P.surface2 else colorOf(d.name), 28, if (d == null) P.border else 0))
            if (d == null) circle.setTextColor(P.text)
            cell.addView(circle, LinearLayout.LayoutParams(U.dp(56), U.dp(56)))
            val label = act.tv(d?.name ?: "Add a site", 11.5f, P.text); label.maxLines = 1; label.gravity = Gravity.CENTER
            label.ellipsize = android.text.TextUtils.TruncateAt.END
            cell.addView(label, lpm(top = 6, w = U.dp(70)))
            if (d == null) cell.setOnClickListener { addDial() }
            else {
                cell.setOnClickListener { go(d.url) }
                cell.setOnLongClickListener { act.confirm("Remove ${d.name} from speed dial?", "Remove") { val l = S.dials(); l.removeAll { it.url == d.url && it.name == d.name }; S.saveDials(l); buildStart() }; true }
            }
            row!!.addView(cell, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        }
        // fill last row so tiles keep their size
        val rem = (perRow - all.size % perRow) % perRow
        for (n in 0 until rem) row?.addView(View(act), LinearLayout.LayoutParams(0, 1, 1f))
        box.addView(col, FrameLayout.LayoutParams(-1, -2))
        scroll.addView(box, FrameLayout.LayoutParams(-1, -2, Gravity.CENTER_HORIZONTAL))
        startHolder.addView(scroll, FrameLayout.LayoutParams(-1, -1))
    }

    private fun addDial() {
        act.ask("Add a site", listOf("Name (optional)" to "", "Web address" to "")) { v ->
            val url = v[1]
            if (url.isEmpty()) return@ask
            val full = if (url.startsWith("http")) url else "https://$url"
            val name = v[0].ifEmpty { U.host(full).ifEmpty { full } }
            val l = S.dials(); l.add(Dial(name, full)); S.saveDials(l); buildStart()
        }
    }

    fun onPause() { current?.webView?.onPause() }
    fun onResume() { current?.webView?.onResume() }

    fun clearBrowsingData(history: Boolean, cache: Boolean, cookies: Boolean) {
        if (history) { Hist.clear("browse"); Hist.clear("search"); tabs.forEach { it.webView?.clearHistory() } }
        if (cache) tabs.forEach { it.webView?.clearCache(true) }
        if (cookies) { CookieManager.getInstance().removeAllCookies(null); CookieManager.getInstance().flush() }
    }
}
