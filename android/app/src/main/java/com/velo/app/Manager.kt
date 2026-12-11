package com.velo.app

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import org.json.JSONArray
import java.io.File
import java.util.Calendar
import java.util.UUID
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Executors

object Notif {
    const val CH_PROGRESS = "velo_progress"
    const val CH_DONE = "velo_done"
    const val ID_PROGRESS = 1001

    fun init(c: Context) {
        if (Build.VERSION.SDK_INT >= 26) {
            val nm = c.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            nm.createNotificationChannel(NotificationChannel(CH_PROGRESS, "Download progress", NotificationManager.IMPORTANCE_LOW))
            nm.createNotificationChannel(NotificationChannel(CH_DONE, "Finished downloads", NotificationManager.IMPORTANCE_DEFAULT))
        }
    }

    private fun builder(c: Context, ch: String): Notification.Builder =
        if (Build.VERSION.SDK_INT >= 26) Notification.Builder(c, ch) else @Suppress("DEPRECATION") Notification.Builder(c)

    private fun openApp(c: Context): PendingIntent {
        val i = Intent(c, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        i.putExtra("screen", "downloads")
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or (if (Build.VERSION.SDK_INT >= 23) PendingIntent.FLAG_IMMUTABLE else 0)
        return PendingIntent.getActivity(c, 7, i, flags)
    }

    fun progress(c: Context, active: List<DItem>): Notification {
        val b = builder(c, CH_PROGRESS)
        b.setSmallIcon(R.drawable.ic_stat_velo)
        b.setContentTitle(if (active.size == 1) active[0].title.ifEmpty { "Downloading" } else "VELO is downloading ${active.size} items")
        val first = active.firstOrNull()
        b.setContentText(first?.step?.ifEmpty { "${first.progress}%" } ?: "Working")
        if (first != null) b.setProgress(100, first.progress.coerceIn(0, 100), first.progress <= 0)
        b.setOngoing(true)
        b.setOnlyAlertOnce(true)
        b.setContentIntent(openApp(c))
        return b.build()
    }

    fun update(c: Context, active: List<DItem>) {
        val nm = c.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.notify(ID_PROGRESS, progress(c, active))
    }

    fun finished(c: Context, item: DItem) {
        if (!S.notifications) return
        val b = builder(c, CH_DONE)
        b.setSmallIcon(R.drawable.ic_stat_velo)
        b.setContentTitle(if (item.state == DState.COMPLETED) "Download finished" else "Download failed")
        b.setContentText(item.fileName ?: item.title)
        b.setAutoCancel(true)
        b.setContentIntent(openApp(c))
        val nm = c.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.notify(item.id.hashCode(), b.build())
    }
}

/** Keeps downloads alive while VELO is in the background. */
class DownloadService : Service() {
    override fun onBind(i: Intent?): IBinder? = null
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val n = Notif.progress(this, DM.active().ifEmpty { listOf(DItem("x").also { it.title = "Starting" }) })
        try {
            if (Build.VERSION.SDK_INT >= 29) startForeground(Notif.ID_PROGRESS, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
            else startForeground(Notif.ID_PROGRESS, n)
        } catch (e: Exception) { stopSelf() }
        return START_NOT_STICKY
    }
}

/** The download queue: limits, pause/resume, schedule window, start-later times, saving finished files. */
object DM {
    private lateinit var app: Context
    val items = CopyOnWriteArrayList<DItem>()
    private val listeners = CopyOnWriteArrayList<() -> Unit>()
    private val pool = Executors.newCachedThreadPool()
    private val main = Handler(Looper.getMainLooper())
    private var serviceOn = false
    private lateinit var file: File

    fun init(c: Context) {
        app = c.applicationContext
        file = File(app.filesDir, "downloads.json")
        try {
            if (file.exists()) {
                val a = JSONArray(file.readText())
                for (n in 0 until a.length()) items.add(DItem.fromJson(a.getJSONObject(n)))
            }
        } catch (e: Exception) { }
        // Anything that was running when VELO closed is paused so you can resume it.
        items.forEach {
            if (it.state == DState.DOWNLOADING || it.state == DState.MERGING) { it.state = DState.PAUSED; it.speedBps = 0 }
        }
        save()
        main.postDelayed(object : Runnable { override fun run() { pump(); main.postDelayed(this, 15000) } }, 5000)
    }

    fun listen(l: () -> Unit) { listeners.add(l) }
    fun unlisten(l: () -> Unit) { listeners.remove(l) }
    private fun changed() { main.post { listeners.forEach { it() } } }

    @Synchronized fun save() {
        try {
            val a = JSONArray()
            items.forEach { a.put(it.toJson()) }
            file.writeText(a.toString())
        } catch (e: Exception) { }
    }

    fun active(): List<DItem> = items.filter { it.state == DState.DOWNLOADING || it.state == DState.MERGING }
    fun count(vararg s: DState): Int = items.count { it.state in s }

    fun newItem(): DItem = DItem(UUID.randomUUID().toString())

    fun add(list: List<DItem>) {
        list.forEach { items.add(0, it); Hist.add("activity", "Added to downloads: ${it.title}", it.pageUrl.ifEmpty { it.mediaUrl }) }
        save(); changed(); pump()
    }

    fun scheduleAllows(now: Long = System.currentTimeMillis()): Boolean {
        if (!S.scheduleOn) return true
        val c = Calendar.getInstance(); c.timeInMillis = now
        val m = c.get(Calendar.HOUR_OF_DAY) * 60 + c.get(Calendar.MINUTE)
        val a = S.scheduleStart; val b = S.scheduleEnd
        return if (a == b) true else if (a < b) m in a until b else (m >= a || m < b)
    }

    private fun eligible(it: DItem, now: Long) = it.state == DState.QUEUED && (it.startAt == 0L || it.startAt <= now)

    @Synchronized fun pump() {
        val now = System.currentTimeMillis()
        val allowed = scheduleAllows(now)
        if (!allowed) {
            items.forEach {
                if (it.state == DState.DOWNLOADING || it.state == DState.MERGING) { it.stopReason = 3; Engine.stop(it.id); it.state = DState.WAITING_SCHEDULE }
                else if (it.state == DState.QUEUED && eligible(it, now)) it.state = DState.WAITING_SCHEDULE
            }
        } else {
            items.forEach { if (it.state == DState.WAITING_SCHEDULE) { it.state = DState.QUEUED; it.stopReason = 0 } }
            var running = active().size
            for (it in items.reversed()) {
                if (running >= S.simultaneous) break
                if (eligible(it, now)) { start(it); running++ }
            }
        }
        refreshService()
        changed()
    }

    private fun start(it: DItem) {
        it.state = DState.DOWNLOADING; it.stopReason = 0; it.error = null; it.speedBps = 0
        if (it.step.isEmpty()) it.step = "Starting"
        pool.execute { run(it) }
    }

    private fun refreshService() {
        val act = active()
        if (act.isEmpty()) {
            if (serviceOn) { app.stopService(Intent(app, DownloadService::class.java)); serviceOn = false }
            (app.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).cancel(Notif.ID_PROGRESS)
        } else if (!serviceOn) {
            try {
                val i = Intent(app, DownloadService::class.java)
                if (Build.VERSION.SDK_INT >= 26) app.startForegroundService(i) else app.startService(i)
                serviceOn = true
            } catch (e: Exception) { /* app in background: downloads keep going while the process lives */ }
        } else {
            try { Notif.update(app, act) } catch (e: Exception) { }
        }
    }

    private var lastUi = 0L
    private fun tick(force: Boolean = false) {
        val now = System.currentTimeMillis()
        if (!force && now - lastUi < 400) return
        lastUi = now
        changed()
        refreshService()
    }

    private fun run(item: DItem) {
        val base = app.getExternalFilesDir(null) ?: app.filesDir
        val tmp = File(base, "dl/${item.id}")
        tmp.mkdirs()
        try {
            if (item.useEngine) {
                Engine.download(item, tmp) { pct, step ->
                    if (pct >= 0) item.progress = pct
                    if (step.isNotEmpty()) { item.step = step; if (step.startsWith("Merging")) item.state = DState.MERGING }
                    else if (item.state == DState.MERGING && pct in 0..99) item.state = DState.DOWNLOADING
                    if (step.isEmpty() && pct >= 0) item.step = "Downloading"
                    tick()
                }
            } else {
                val out = File(tmp, "payload.part")
                val r = Direct.download(item, out, { item.stopReason != 0 }) { done, total, speed ->
                    item.doneBytes = done; item.totalBytes = total; item.speedBps = speed
                    item.progress = if (total > 0) (done * 100 / total).toInt() else 0
                    item.step = "Downloading"
                    tick()
                }
                var name = r.name ?: item.fileName ?: (Storage.safe(item.title) + extFor(r.mime ?: item.mime, item.kind))
                if (!name.contains('.')) name += extFor(r.mime ?: item.mime, item.kind)
                var f = File(tmp, Storage.safe(name))
                out.renameTo(f)
                if (item.kind == "image" && item.optionId.startsWith("i-")) f = ImageTools.convert(f, item.optionId)
            }
            if (item.stopReason != 0) throw Direct.Stopped()
            item.state = DState.MERGING; item.step = "Saving"; tick(true)
            val files = (tmp.listFiles() ?: emptyArray()).filter { it.isFile && !it.name.endsWith(".part") && !it.name.endsWith(".ytdl") && !it.name.endsWith(".temp") }
            if (files.isEmpty()) throw IllegalStateException("The download finished but no file was produced.")
            var mainFile: File? = null
            var mainUri: String? = null
            for (f in files.sortedBy { it.extension == "srt" }) {
                val mime = Storage.mimeFor(f.name)
                val uri = Storage.publish(app, f, f.name, mime, item.site)
                if (mainFile == null) { mainFile = f; mainUri = uri; item.mime = mime }
            }
            item.fileName = mainFile?.name
            item.openUri = mainUri
            item.progress = 100; item.step = "Completed"; item.state = DState.COMPLETED; item.speedBps = 0
            tmp.deleteRecursively()
            Hist.add("download", item.fileName ?: item.title, item.pageUrl.ifEmpty { item.mediaUrl })
            Notif.finished(app, item)
        } catch (e: Direct.Stopped) {
            applyStop(item, tmp)
        } catch (e: Throwable) {
            if (item.stopReason != 0) applyStop(item, tmp)
            else {
                item.state = DState.FAILED; item.error = e.message?.lineSequence()?.firstOrNull { it.isNotBlank() }?.take(240) ?: "The download failed."
                item.speedBps = 0
                Notif.finished(app, item)
            }
        }
        save(); changed()
        main.post { pump() }
    }

    private fun applyStop(item: DItem, tmp: File) {
        item.speedBps = 0
        when (item.stopReason) {
            1 -> item.state = DState.PAUSED
            2 -> { item.state = DState.CANCELLED; tmp.deleteRecursively() }
            3 -> item.state = DState.WAITING_SCHEDULE
            else -> item.state = DState.PAUSED
        }
    }

    private fun extFor(mime: String?, kind: String): String {
        val m = (mime ?: "").lowercase()
        return when {
            m.contains("jpeg") -> ".jpg"; m.contains("png") -> ".png"; m.contains("webp") -> ".webp"; m.contains("gif") -> ".gif"
            m.contains("mp4") -> if (kind == "audio") ".m4a" else ".mp4"; m.contains("webm") -> ".webm"; m.contains("mpeg") -> ".mp3"
            m.contains("ogg") -> ".ogg"; m.contains("pdf") -> ".pdf"
            kind == "image" -> ".jpg"; kind == "audio" -> ".mp3"; kind == "video" -> ".mp4"; else -> ".bin"
        }
    }

    // ---- actions ----
    fun pause(it: DItem) {
        if (it.state == DState.DOWNLOADING || it.state == DState.MERGING) { it.stopReason = 1; Engine.stop(it.id) }
        else if (it.state == DState.QUEUED || it.state == DState.WAITING_SCHEDULE) it.state = DState.PAUSED
        save(); changed()
    }
    fun resume(it: DItem) {
        if (it.state == DState.PAUSED || it.state == DState.FAILED || it.state == DState.CANCELLED) { it.state = DState.QUEUED; it.error = null; it.stopReason = 0; if (it.startAt < System.currentTimeMillis()) it.startAt = 0 }
        save(); pump()
    }
    fun cancel(it: DItem) {
        if (it.state == DState.DOWNLOADING || it.state == DState.MERGING) { it.stopReason = 2; Engine.stop(it.id) }
        else { it.state = DState.CANCELLED; cleanup(it) }
        save(); changed()
    }
    fun remove(it: DItem) {
        if (it.state == DState.DOWNLOADING || it.state == DState.MERGING) { it.stopReason = 2; Engine.stop(it.id) }
        items.remove(it); cleanup(it); save(); changed(); pump()
    }
    private fun cleanup(it: DItem) { try { File(app.getExternalFilesDir(null) ?: app.filesDir, "dl/${it.id}").deleteRecursively() } catch (e: Exception) { } }

    fun setStart(it: DItem, at: Long) { it.startAt = at; if (it.state == DState.PAUSED && at > 0) it.state = DState.QUEUED; save(); pump() }
    fun startNow(it: DItem) { it.startAt = 0; if (it.state == DState.PAUSED || it.state == DState.FAILED || it.state == DState.CANCELLED) { it.state = DState.QUEUED; it.stopReason = 0 }; save(); pump() }
    fun removeStartTime(it: DItem) { it.startAt = 0; if (it.state == DState.QUEUED) it.state = DState.PAUSED; save(); changed() }

    fun pauseAll(): Int { val l = items.filter { it.state in listOf(DState.DOWNLOADING, DState.MERGING, DState.QUEUED, DState.WAITING_SCHEDULE) }; l.forEach { pause(it) }; return l.size }
    fun resumeAll(): Int { val l = items.filter { it.state == DState.PAUSED }; l.forEach { it.state = DState.QUEUED; it.stopReason = 0 }; save(); pump(); return l.size }
    fun retryAll(): Int { val l = items.filter { it.state == DState.FAILED || it.state == DState.CANCELLED }; l.forEach { it.state = DState.QUEUED; it.error = null; it.stopReason = 0 }; save(); pump(); return l.size }
    fun deleteUnfinished(): Int { val l = items.filter { it.state != DState.COMPLETED }; l.forEach { remove(it) }; return l.size }
    fun deleteAll(): Int { val l = items.toList(); l.forEach { remove(it) }; return l.size }
}
