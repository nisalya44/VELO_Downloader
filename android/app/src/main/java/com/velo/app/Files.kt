package com.velo.app

import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.MediaScannerConnection
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.DocumentsContract
import android.provider.MediaStore
import android.webkit.MimeTypeMap
import androidx.core.content.FileProvider
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLDecoder

/** Plain HTTP downloads for direct files (pictures, audio files, direct videos, files from pages). */
object Direct {
    class Stopped : Exception()
    class Result(val name: String?, val mime: String?)

    private fun open(url: String, ua: String?, referer: String?, cookie: String?, from: Long): HttpURLConnection {
        var u = url
        for (i in 0 until 7) {
            val c = URL(u).openConnection() as HttpURLConnection
            c.instanceFollowRedirects = false
            c.connectTimeout = 20000
            c.readTimeout = 30000
            if (!ua.isNullOrEmpty()) c.setRequestProperty("User-Agent", ua)
            if (!referer.isNullOrEmpty()) c.setRequestProperty("Referer", referer)
            if (!cookie.isNullOrEmpty()) c.setRequestProperty("Cookie", cookie)
            c.setRequestProperty("Accept", "*/*")
            if (from > 0) c.setRequestProperty("Range", "bytes=$from-")
            val code = c.responseCode
            if (code in 300..399) {
                val loc = c.getHeaderField("Location") ?: return c
                u = URL(URL(u), loc).toString()
                c.disconnect()
                continue
            }
            return c
        }
        throw IOException("Too many redirects")
    }

    fun headSize(url: String, ua: String?, referer: String?, cookie: String?): Long {
        return try {
            val c = open(url, ua, referer, cookie, 0)
            c.requestMethod = "GET"
            val len = c.contentLengthLong
            c.disconnect()
            len
        } catch (e: Exception) { -1L }
    }

    fun fileNameFrom(disposition: String?, url: String): String? {
        if (disposition != null) {
            Regex("filename\\*=(?:UTF-8'')?([^;]+)", RegexOption.IGNORE_CASE).find(disposition)?.let {
                return try { URLDecoder.decode(it.groupValues[1].trim().trim('"'), "UTF-8") } catch (e: Exception) { it.groupValues[1] }
            }
            Regex("filename=\"?([^\";]+)\"?", RegexOption.IGNORE_CASE).find(disposition)?.let { return it.groupValues[1].trim() }
        }
        val path = try { URL(url).path } catch (e: Exception) { "" }
        val last = path.substringAfterLast('/')
        if (last.contains('.') && last.length < 120) return try { URLDecoder.decode(last, "UTF-8") } catch (e: Exception) { last }
        return null
    }

    fun download(item: DItem, out: File, stop: () -> Boolean, onProgress: (Long, Long, Long) -> Unit): Result {
        var existing = if (out.exists()) out.length() else 0L
        val c = open(item.mediaUrl, item.userAgent, item.pageUrl.ifEmpty { null }, item.cookies, existing)
        val code = c.responseCode
        if (code == 416 && existing > 0) { c.disconnect(); return Result(item.fileName, item.mime) }
        if (code !in 200..299) { c.disconnect(); throw IOException("The website answered with error $code.") }
        val partial = code == 206
        if (!partial) existing = 0L
        var total = c.contentLengthLong
        if (partial) {
            val cr = c.getHeaderField("Content-Range")
            val t = cr?.substringAfter('/')?.toLongOrNull()
            if (t != null) total = t
        } else if (total > 0) total = c.contentLengthLong
        val mime = c.contentType?.substringBefore(';')?.trim()
        val name = fileNameFrom(c.getHeaderField("Content-Disposition"), c.url.toString())
        var done = existing
        var lastT = System.currentTimeMillis(); var lastB = done
        c.inputStream.use { ins ->
            FileOutputStream(out, partial).use { fos ->
                val buf = ByteArray(64 * 1024)
                while (true) {
                    if (stop()) throw Stopped()
                    val n = ins.read(buf)
                    if (n < 0) break
                    fos.write(buf, 0, n)
                    done += n
                    val now = System.currentTimeMillis()
                    if (now - lastT >= 500) {
                        onProgress(done, total, (done - lastB) * 1000 / (now - lastT))
                        lastT = now; lastB = done
                    }
                }
            }
        }
        onProgress(done, if (total > 0) total else done, 0)
        c.disconnect()
        return Result(name, mime)
    }
}

object ImageTools {
    /** Converts or shrinks a downloaded picture when asked. Returns the new file (or the same file if it cannot be changed). */
    fun convert(src: File, mode: String): File {
        if (mode == "i-0") return src
        val bmp = try { BitmapFactory.decodeFile(src.absolutePath) } catch (e: Throwable) { null } ?: return src
        var b = bmp
        if (mode == "i-s1280" || mode == "i-s640") {
            val w = if (mode == "i-s1280") 1280 else 640
            if (b.width > w) b = Bitmap.createScaledBitmap(b, w, (b.height * (w.toFloat() / b.width)).toInt().coerceAtLeast(1), true)
        }
        val png = mode == "i-png"
        val outFile = File(src.parentFile, src.nameWithoutExtension + if (png) ".png" else ".jpg")
        val target = if (outFile.absolutePath == src.absolutePath) File(src.parentFile, src.nameWithoutExtension + "_v" + (if (png) ".png" else ".jpg")) else outFile
        FileOutputStream(target).use { b.compress(if (png) Bitmap.CompressFormat.PNG else Bitmap.CompressFormat.JPEG, 92, it) }
        if (target.absolutePath != src.absolutePath) src.delete()
        return target
    }
}

/** Saves finished files into the phone's Downloads (or the folder the person chose) and opens them later. */
object Storage {
    fun safe(name: String): String = name.replace(Regex("[\\\\/:*?\"<>|\\u0000-\\u001F]"), "_").trim().trim('.').ifEmpty { "file" }

    fun mimeFor(name: String): String {
        val ext = name.substringAfterLast('.', "").lowercase()
        return MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext) ?: when (ext) {
            "srt" -> "application/x-subrip"; "m4a" -> "audio/mp4"; "mkv" -> "video/x-matroska"; else -> "application/octet-stream"
        }
    }

    fun publish(ctx: Context, f: File, nameIn: String, mime: String, site: String): String {
        val name = safe(nameIn)
        val sub = if (S.subfolders && site.isNotEmpty()) safe(site) else null
        if (S.treeUri.isNotEmpty()) return publishTree(ctx, f, name, mime, sub)
        if (Build.VERSION.SDK_INT >= 29) return publishStore(ctx, f, name, mime, sub)
        return publishLegacy(ctx, f, name, mime, sub)
    }

    private fun publishStore(ctx: Context, f: File, name: String, mime: String, sub: String?): String {
        val values = ContentValues()
        values.put(MediaStore.MediaColumns.DISPLAY_NAME, name)
        values.put(MediaStore.MediaColumns.MIME_TYPE, mime)
        values.put(MediaStore.MediaColumns.RELATIVE_PATH, "Download/VELO" + if (sub != null) "/$sub" else "")
        values.put(MediaStore.MediaColumns.IS_PENDING, 1)
        val uri = ctx.contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values) ?: throw IOException("Could not create the file in Downloads.")
        ctx.contentResolver.openOutputStream(uri)?.use { o -> f.inputStream().use { it.copyTo(o) } } ?: throw IOException("Could not write the file.")
        val done = ContentValues()
        done.put(MediaStore.MediaColumns.IS_PENDING, 0)
        ctx.contentResolver.update(uri, done, null, null)
        return uri.toString()
    }

    private fun publishLegacy(ctx: Context, f: File, name: String, mime: String, sub: String?): String {
        var dir = File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "VELO")
        if (sub != null) dir = File(dir, sub)
        dir.mkdirs()
        var dest = File(dir, name)
        var n = 1
        while (dest.exists()) { dest = File(dir, name.substringBeforeLast('.') + " ($n)." + name.substringAfterLast('.', "bin")); n++ }
        f.copyTo(dest)
        MediaScannerConnection.scanFile(ctx, arrayOf(dest.absolutePath), arrayOf(mime), null)
        return FileProvider.getUriForFile(ctx, ctx.packageName + ".files", dest).toString()
    }

    private fun publishTree(ctx: Context, f: File, name: String, mime: String, sub: String?): String {
        val r = ctx.contentResolver
        val tree = Uri.parse(S.treeUri)
        var parent = DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree))
        if (sub != null) parent = findOrCreateDir(ctx, tree, parent, sub)
        val doc = DocumentsContract.createDocument(r, parent, mime, name) ?: throw IOException("Could not create the file in the chosen folder.")
        r.openOutputStream(doc)?.use { o -> f.inputStream().use { it.copyTo(o) } } ?: throw IOException("Could not write the file.")
        return doc.toString()
    }

    private fun findOrCreateDir(ctx: Context, tree: Uri, parent: Uri, name: String): Uri {
        val r = ctx.contentResolver
        val children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, DocumentsContract.getDocumentId(parent))
        r.query(children, arrayOf(DocumentsContract.Document.COLUMN_DOCUMENT_ID, DocumentsContract.Document.COLUMN_DISPLAY_NAME, DocumentsContract.Document.COLUMN_MIME_TYPE), null, null, null)?.use { c ->
            while (c.moveToNext()) {
                if (c.getString(1) == name && c.getString(2) == DocumentsContract.Document.MIME_TYPE_DIR) return DocumentsContract.buildDocumentUriUsingTree(tree, c.getString(0))
            }
        }
        return DocumentsContract.createDocument(r, parent, DocumentsContract.Document.MIME_TYPE_DIR, name) ?: parent
    }

    fun openFile(ctx: Context, item: DItem) {
        val u = item.openUri ?: return
        try {
            val i = Intent(Intent.ACTION_VIEW)
            i.setDataAndType(Uri.parse(u), item.mime ?: mimeFor(item.fileName ?: ""))
            i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
            ctx.startActivity(i)
        } catch (e: Exception) { U.toast(ctx, "No app on this phone can open this file.") }
    }

    fun showFolder(ctx: Context) {
        try {
            val i = Intent(android.app.DownloadManager.ACTION_VIEW_DOWNLOADS)
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            ctx.startActivity(i)
        } catch (e: Exception) { U.toast(ctx, "Open your Files app and look in the Download folder.") }
    }

    /** Copies the bundled guide PDF into Downloads. Returns true when saved. */
    fun saveGuide(ctx: Context): Boolean {
        return try {
            val tmp = File(ctx.cacheDir, "VELO-Feature-Guide.pdf")
            ctx.assets.open("VELO-Feature-Guide.pdf").use { i -> tmp.outputStream().use { i.copyTo(it) } }
            val saved = if (Build.VERSION.SDK_INT >= 29) publishStoreAt(ctx, tmp) else publishLegacy(ctx, tmp, "VELO-Feature-Guide.pdf", "application/pdf", null)
            saved.isNotEmpty()
        } catch (e: Exception) { false }
    }

    private fun publishStoreAt(ctx: Context, f: File): String {
        val values = ContentValues()
        values.put(MediaStore.MediaColumns.DISPLAY_NAME, "VELO-Feature-Guide.pdf")
        values.put(MediaStore.MediaColumns.MIME_TYPE, "application/pdf")
        values.put(MediaStore.MediaColumns.RELATIVE_PATH, "Download")
        values.put(MediaStore.MediaColumns.IS_PENDING, 1)
        val uri = ctx.contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values) ?: return ""
        ctx.contentResolver.openOutputStream(uri)?.use { o -> f.inputStream().use { it.copyTo(o) } }
        val done = ContentValues(); done.put(MediaStore.MediaColumns.IS_PENDING, 0)
        ctx.contentResolver.update(uri, done, null, null)
        return uri.toString()
    }
}
