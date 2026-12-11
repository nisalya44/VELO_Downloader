package com.velo.app

import android.app.Activity
import android.app.AlertDialog
import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.ColorDrawable
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.text.InputType
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import java.text.DateFormat
import java.util.Date
import java.util.Locale

/** VELO colours. Dark is the default, Light is a setting. */
object P {
    val dark get() = S.dark
    val bg get() = if (dark) 0xFF0C0B1A.toInt() else 0xFFF6F5FD.toInt()
    val surface get() = if (dark) 0xFF16152B.toInt() else 0xFFFFFFFF.toInt()
    val surface2 get() = if (dark) 0xFF1E1D3C.toInt() else 0xFFEDEBFA.toInt()
    val border get() = if (dark) 0xFF2A2850.toInt() else 0xFFD9D5F5.toInt()
    val text get() = if (dark) 0xFFEDEBFA.toInt() else 0xFF1B1933.toInt()
    val muted get() = if (dark) 0xFFA1A1B5.toInt() else 0xFF5F5C7A.toInt()
    val accent = 0xFF7B68EE.toInt()
    val accent2 = 0xFF22D3EE.toInt()
    val success = 0xFF34D399.toInt()
    val warn = 0xFFFBBF24.toInt()
    val danger = 0xFFF87171.toInt()
    val onAccent = 0xFFFFFFFF.toInt()
}

object R2 { // icons
    val back = R.drawable.ic_back; val forward = R.drawable.ic_forward; val reload = R.drawable.ic_reload
    val close = R.drawable.ic_close; val home = R.drawable.ic_home; val more = R.drawable.ic_more
    val download = R.drawable.ic_download; val history = R.drawable.ic_history; val settings = R.drawable.ic_settings
    val search = R.drawable.ic_search; val add = R.drawable.ic_add; val delete = R.drawable.ic_delete
    val pause = R.drawable.ic_pause; val play = R.drawable.ic_play; val folder = R.drawable.ic_folder
    val info = R.drawable.ic_info; val check = R.drawable.ic_check; val music = R.drawable.ic_music
    val image = R.drawable.ic_image; val video = R.drawable.ic_video; val tabs = R.drawable.ic_tabs
    val person = R.drawable.ic_person; val shield = R.drawable.ic_shield; val schedule = R.drawable.ic_schedule
    val open = R.drawable.ic_open; val link = R.drawable.ic_link; val book = R.drawable.ic_book; val wrench = R.drawable.ic_wrench
}

object U {
    lateinit var app: Context
    var density = 1f
    var scaled = 1f
    fun init(c: Context) { app = c.applicationContext; update(c) }
    fun update(c: Context) { density = c.resources.displayMetrics.density; scaled = c.resources.displayMetrics.scaledDensity }
    fun dp(v: Int): Int = (v * density + 0.5f).toInt()
    fun screenWidthDp(c: Context): Int = (c.resources.displayMetrics.widthPixels / c.resources.displayMetrics.density).toInt()
    fun toast(c: Context, msg: String) { Toast.makeText(c, msg, Toast.LENGTH_SHORT).show() }

    fun fmtBytes(b: Long): String {
        if (b <= 0) return ""
        val u = arrayOf("B", "KB", "MB", "GB", "TB")
        var v = b.toDouble(); var i = 0
        while (v >= 1024 && i < u.size - 1) { v /= 1024; i++ }
        return if (i == 0) "${v.toInt()} B" else String.format(Locale.US, if (v >= 100) "%.0f %s" else "%.1f %s", v, u[i])
    }
    fun fmtDur(sec: Double): String {
        if (sec <= 0) return "Length unknown"
        val t = sec.toLong(); val h = t / 3600; val m = (t % 3600) / 60; val s = t % 60
        return if (h > 0) String.format(Locale.US, "%d:%02d:%02d", h, m, s) else String.format(Locale.US, "%d:%02d", m, s)
    }
    fun fmtWhen(t: Long): String = DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT).format(Date(t))
    fun fmtMinutes(m: Int): String = String.format(Locale.US, "%02d:%02d", m / 60, m % 60)
    fun host(url: String): String = try { java.net.URI(url).host?.removePrefix("www.") ?: "" } catch (e: Exception) { "" }
}

fun rounded(fill: Int, radiusDp: Int, stroke: Int = 0, strokeDp: Int = 1): GradientDrawable {
    val g = GradientDrawable()
    g.setColor(fill)
    g.cornerRadius = U.dp(radiusDp).toFloat()
    if (stroke != 0) g.setStroke(U.dp(strokeDp), stroke)
    return g
}

fun rippled(content: android.graphics.drawable.Drawable?, color: Int = 0x33FFFFFF): RippleDrawable =
    RippleDrawable(ColorStateList.valueOf(color), content, null)

fun Context.tv(text: CharSequence, size: Float = 14f, color: Int = P.text, bold: Boolean = false): TextView {
    val t = TextView(this)
    t.text = text
    t.setTextSize(TypedValue.COMPLEX_UNIT_SP, size)
    t.setTextColor(color)
    if (bold) t.setTypeface(t.typeface, Typeface.BOLD)
    t.includeFontPadding = false
    return t
}

fun Context.icon(res: Int, tint: Int = P.text, sizeDp: Int = 22, padDp: Int = 10, onClick: (() -> Unit)? = null): ImageView {
    val v = ImageView(this)
    v.setImageResource(res)
    v.imageTintList = ColorStateList.valueOf(tint)
    val full = U.dp(sizeDp + padDp * 2)
    v.layoutParams = LinearLayout.LayoutParams(full, full)
    v.setPadding(U.dp(padDp), U.dp(padDp), U.dp(padDp), U.dp(padDp))
    v.scaleType = ImageView.ScaleType.FIT_CENTER
    if (onClick != null) {
        v.background = rippled(null, 0x33888888)
        v.isClickable = true
        v.setOnClickListener { onClick() }
    }
    return v
}

/** Filled (primary) or outlined button. */
fun Context.btn(text: String, primary: Boolean = true, onClick: () -> Unit): TextView {
    val t = tv(text, 14f, if (primary) P.onAccent else P.text, true)
    t.gravity = Gravity.CENTER
    t.setPadding(U.dp(16), U.dp(11), U.dp(16), U.dp(11))
    t.minHeight = U.dp(44)
    val base = if (primary) rounded(P.accent, 12) else rounded(P.surface2, 12, P.border)
    t.background = rippled(base)
    t.isClickable = true
    t.setOnClickListener { onClick() }
    return t
}

fun Context.chip(text: String, selected: Boolean, onClick: () -> Unit): TextView {
    val t = tv(text, 13f, if (selected) P.onAccent else P.text, selected)
    t.gravity = Gravity.CENTER
    t.setPadding(U.dp(14), U.dp(8), U.dp(14), U.dp(8))
    t.background = rippled(if (selected) rounded(P.accent, 18) else rounded(P.surface2, 18, P.border))
    t.isClickable = true
    t.setOnClickListener { onClick() }
    return t
}

fun Context.card(pad: Int = 14): LinearLayout {
    val l = LinearLayout(this)
    l.orientation = LinearLayout.VERTICAL
    l.setPadding(U.dp(pad), U.dp(pad), U.dp(pad), U.dp(pad))
    l.background = rounded(P.surface, 16, P.border)
    return l
}

fun lpm(w: Int = ViewGroup.LayoutParams.MATCH_PARENT, h: Int = ViewGroup.LayoutParams.WRAP_CONTENT, top: Int = 0, bottom: Int = 0, start: Int = 0, end: Int = 0, weight: Float = 0f): LinearLayout.LayoutParams {
    val p = LinearLayout.LayoutParams(w, h, weight)
    p.setMargins(U.dp(start), U.dp(top), U.dp(end), U.dp(bottom))
    return p
}

fun Context.spacer(heightDp: Int): View { val v = View(this); v.layoutParams = lpm(h = U.dp(heightDp)); return v }

fun Context.divider(): View {
    val v = View(this)
    v.setBackgroundColor(P.border)
    v.layoutParams = lpm(h = 1)
    return v
}

/** Caps the content width on tablets so lines stay readable on every screen. */
class MaxWidth(c: Context, private val maxDp: Int = 640) : FrameLayout(c) {
    override fun onMeasure(w: Int, h: Int) {
        val size = MeasureSpec.getSize(w)
        val cap = U.dp(maxDp)
        var ws = w
        if (size > cap) ws = MeasureSpec.makeMeasureSpec(cap, MeasureSpec.EXACTLY)
        super.onMeasure(ws, h)
    }
}

/** A scrolling page: returns (outer view, inner column to add things to). */
fun Context.page(padDp: Int = 16): Pair<View, LinearLayout> {
    val scroll = ScrollView(this)
    scroll.isFillViewport = true
    scroll.setBackgroundColor(P.bg)
    val holder = FrameLayout(this)
    val box = MaxWidth(this, 680)
    val col = LinearLayout(this)
    col.orientation = LinearLayout.VERTICAL
    col.setPadding(U.dp(padDp), U.dp(padDp), U.dp(padDp), U.dp(padDp + 8))
    box.addView(col, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
    holder.addView(box, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER_HORIZONTAL))
    scroll.addView(holder, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
    return Pair(scroll, col)
}

fun Context.pageHeader(title: String, subtitle: String): LinearLayout {
    val c = LinearLayout(this)
    c.orientation = LinearLayout.VERTICAL
    c.setPadding(0, U.dp(4), 0, U.dp(14))
    c.addView(tv(title, 24f, P.text, true))
    c.addView(tv(subtitle, 13f, P.muted).also { it.layoutParams = lpm(top = 4) })
    return c
}

fun Context.input(hint: String, value: String = "", uri: Boolean = false): EditText {
    val e = EditText(this)
    e.setText(value)
    e.hint = hint
    e.setHintTextColor(P.muted)
    e.setTextColor(P.text)
    e.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
    e.isSingleLine = true
    e.inputType = if (uri) InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI else InputType.TYPE_CLASS_TEXT
    e.setPadding(U.dp(14), U.dp(10), U.dp(14), U.dp(10))
    e.background = rounded(P.surface2, 12, P.border)
    return e
}

/** Simple choice dialog. */
fun Activity.choose(title: String, options: List<String>, current: Int, onPick: (Int) -> Unit) {
    val b = AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
    b.setTitle(title)
    b.setSingleChoiceItems(options.toTypedArray(), current) { d, which -> onPick(which); d.dismiss() }
    b.setNegativeButton("Cancel", null)
    b.show()
}

fun Activity.confirm(msg: String, yes: String = "Delete", onYes: () -> Unit) {
    AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
        .setMessage(msg)
        .setPositiveButton(yes) { _, _ -> onYes() }
        .setNegativeButton("Cancel", null)
        .show()
}

fun Activity.ask(title: String, fields: List<Pair<String, String>>, ok: String = "Save", onOk: (List<String>) -> Unit) {
    val col = LinearLayout(this)
    col.orientation = LinearLayout.VERTICAL
    col.setPadding(U.dp(20), U.dp(8), U.dp(20), 0)
    val edits = fields.map { f -> input(f.first, f.second, uri = f.first.contains("ddress")).also { col.addView(it, lpm(top = 8)) } }
    AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
        .setTitle(title).setView(col)
        .setPositiveButton(ok) { _, _ -> onOk(edits.map { it.text.toString().trim() }) }
        .setNegativeButton("Cancel", null)
        .show()
}

/** Pick a date, then a time. */
fun Activity.pickDateTime(onPicked: (Long) -> Unit) {
    val now = java.util.Calendar.getInstance()
    android.app.DatePickerDialog(this, { _, y, m, d ->
        android.app.TimePickerDialog(this, { _, hh, mm ->
            val c = java.util.Calendar.getInstance()
            c.set(y, m, d, hh, mm, 0)
            onPicked(c.timeInMillis)
        }, now.get(java.util.Calendar.HOUR_OF_DAY), now.get(java.util.Calendar.MINUTE), true).show()
    }, now.get(java.util.Calendar.YEAR), now.get(java.util.Calendar.MONTH), now.get(java.util.Calendar.DAY_OF_MONTH)).show()
}

fun Activity.pickTime(initial: Int, onPicked: (Int) -> Unit) {
    android.app.TimePickerDialog(this, { _, hh, mm -> onPicked(hh * 60 + mm) }, initial / 60, initial % 60, true).show()
}

fun View.clipRounded(radiusDp: Int) {
    outlineProvider = object : android.view.ViewOutlineProvider() {
        override fun getOutline(view: View, outline: android.graphics.Outline) { outline.setRoundRect(0, 0, view.width, view.height, U.dp(radiusDp).toFloat()) }
    }
    clipToOutline = true
}

fun colorOf(seed: String): Int {
    val hues = intArrayOf(0xFF7B68EE.toInt(), 0xFF22D3EE.toInt(), 0xFFF472B6.toInt(), 0xFF34D399.toInt(), 0xFFFBBF24.toInt(), 0xFF60A5FA.toInt())
    return hues[Math.abs(seed.hashCode()) % hues.size]
}

fun transparent() = ColorDrawable(Color.TRANSPARENT)
