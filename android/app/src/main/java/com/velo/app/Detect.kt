package com.velo.app

import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

class Found(val url: String, val kind: String, val source: String) {
    var title = ""
    var sizeBytes = -1L
    var width = 0
    var height = 0
    var durationSec = 0.0
    var isAd = false
    var drm = false
    var poster: String? = null
    var viaEngine = false       // streams (HLS/DASH) and sound-from-video go through the engine
    var soundFromVideo = false
    var selected = false
}

class ScanResult(
    val videos: List<Found>, val audios: List<Found>, val images: List<Found>,
    val embedded: List<String>, val blobOnly: Boolean, val pageTitle: String
)

object Detect {
    private val VIDEO = setOf("mp4", "webm", "mkv", "mov", "m4v", "avi", "flv", "3gp")
    private val AUDIO = setOf("mp3", "m4a", "aac", "ogg", "oga", "opus", "flac", "wav", "weba")
    private val AD_TOKENS = listOf("doubleclick", "googlesyndication", "adservice", "adserver", "/ads/", "/ad/", "imasdk", "vast", "advert", "adsystem", "adnxs", "taboola", "outbrain", "popads", "exoclick")
    private val SITES = listOf("youtube.com", "youtu.be", "vimeo.com", "dailymotion.com", "facebook.com", "instagram.com", "tiktok.com", "twitter.com", "x.com", "reddit.com", "twitch.tv", "soundcloud.com", "bilibili.com")

    fun isAd(url: String): Boolean { val u = url.lowercase(); return AD_TOKENS.any { u.contains(it) } }
    fun isEngineSite(url: String): Boolean { val h = U.host(url); return SITES.any { h == it || h.endsWith(".$it") } }

    fun nameOf(url: String): String {
        val p = url.substringBefore('#').substringBefore('?').trimEnd('/')
        val n = p.substringAfterLast('/')
        return try { java.net.URLDecoder.decode(n, "UTF-8") } catch (e: Exception) { n }.ifEmpty { U.host(url) }
    }

    /** Called for every request a page makes. Remembers direct media and streaming playlists. */
    fun sniff(map: MutableMap<String, Found>, url: String) {
        if (!url.startsWith("http")) return
        val clean = url.substringBefore('#')
        val ext = clean.substringBefore('?').substringAfterLast('.', "").lowercase()
        val f: Found = when {
            ext == "m3u8" -> Found(clean, "video", "HLS stream").also { it.viaEngine = true }
            ext == "mpd" -> Found(clean, "video", "MPEG-DASH stream").also { it.viaEngine = true }
            ext in VIDEO -> Found(clean, "video", "Network request")
            ext in AUDIO -> Found(clean, "audio", "Network request")
            else -> return
        }
        synchronized(map) {
            if (map.containsKey(clean) || map.size > 200) return
            f.title = nameOf(clean); f.isAd = isAd(clean)
            map[clean] = f
        }
    }

    const val SCRIPT = """(function(){
var out={videos:[],audios:[],images:[],frames:[],title:document.title||''};
function abs(u){try{return new URL(u,document.baseURI).href}catch(e){return ''}}
function best(srcset){if(!srcset)return '';var b='',w=-1;srcset.split(',').forEach(function(p){var a=p.trim().split(/\s+/);var n=parseFloat(a[1])||1;if(a[0]&&n>=w){w=n;b=a[0]}});return b}
document.querySelectorAll('video').forEach(function(v){
 var s=[];if(v.currentSrc)s.push(v.currentSrc);if(v.src)s.push(v.src);
 v.querySelectorAll('source').forEach(function(x){if(x.src)s.push(x.src)});
 var seen={};
 if(s.length==0){out.videos.push({url:'',poster:abs(v.poster||''),w:v.videoWidth||0,h:v.videoHeight||0,dur:v.duration||0,drm:!!v.mediaKeys,title:v.title||''})}
 s.forEach(function(u){if(seen[u])return;seen[u]=1;out.videos.push({url:abs(u),poster:abs(v.poster||''),w:v.videoWidth||0,h:v.videoHeight||0,dur:v.duration||0,drm:!!v.mediaKeys,title:v.title||v.getAttribute('aria-label')||''})});
});
document.querySelectorAll('audio').forEach(function(a){
 var s=[];if(a.currentSrc)s.push(a.currentSrc);if(a.src)s.push(a.src);
 a.querySelectorAll('source').forEach(function(x){if(x.src)s.push(x.src)});
 s.forEach(function(u){out.audios.push({url:abs(u),dur:a.duration||0,title:a.title||''})});
});
var imgSeen={};
function addImg(u,w,h,alt){u=abs(u);if(!u||imgSeen[u]||u.indexOf('data:')==0)return;imgSeen[u]=1;out.images.push({url:u,w:w||0,h:h||0,alt:alt||''})}
document.querySelectorAll('img').forEach(function(i){var u=best(i.getAttribute('srcset'))||i.currentSrc||i.src;addImg(u,i.naturalWidth,i.naturalHeight,i.alt)});
document.querySelectorAll('picture source[srcset]').forEach(function(s){addImg(best(s.getAttribute('srcset')),0,0,'')});
document.querySelectorAll('a[href]').forEach(function(a){if(/\.(jpe?g|png|gif|webp|avif|bmp)(\?|#|${'$'})/i.test(a.href))addImg(a.href,0,0,a.title||'')});
document.querySelectorAll('meta[property="og:image"]').forEach(function(m){addImg(m.content,0,0,'')});
document.querySelectorAll('iframe[src]').forEach(function(f){out.frames.push(abs(f.src))});
return JSON.stringify(out);
})()"""

    fun parse(raw: String?, net: Map<String, Found>): ScanResult {
        val videos = LinkedHashMap<String, Found>()
        val audios = LinkedHashMap<String, Found>()
        val images = ArrayList<Found>()
        val embedded = ArrayList<String>()
        var blobOnly = false
        var title = ""
        try {
            if (raw != null && raw != "null") {
                val s = JSONTokener(raw).nextValue() as? String
                if (s != null) {
                    val j = JSONObject(s)
                    title = j.optString("title")
                    val v = j.optJSONArray("videos") ?: JSONArray()
                    for (n in 0 until v.length()) {
                        val o = v.getJSONObject(n)
                        val u = o.optString("url")
                        if (u.isEmpty() || u.startsWith("blob:")) { blobOnly = true; continue }
                        val key = u.substringBefore('#')
                        val f = Found(key, "video", "HTML5 video")
                        f.title = o.optString("title").ifEmpty { nameOf(key) }
                        f.width = o.optInt("w"); f.height = o.optInt("h"); f.durationSec = o.optDouble("dur", 0.0).let { if (it.isNaN() || it.isInfinite()) 0.0 else it }
                        f.drm = o.optBoolean("drm"); f.poster = o.optString("poster").ifEmpty { null }
                        f.isAd = isAd(key)
                        if (key.substringBefore('?').endsWith(".m3u8") || key.substringBefore('?').endsWith(".mpd")) f.viaEngine = true
                        videos[key] = f
                    }
                    val a = j.optJSONArray("audios") ?: JSONArray()
                    for (n in 0 until a.length()) {
                        val o = a.getJSONObject(n)
                        val u = o.optString("url")
                        if (u.isEmpty() || u.startsWith("blob:")) continue
                        val key = u.substringBefore('#')
                        val f = Found(key, "audio", "HTML5 audio")
                        f.title = o.optString("title").ifEmpty { nameOf(key) }
                        f.durationSec = o.optDouble("dur", 0.0).let { if (it.isNaN() || it.isInfinite()) 0.0 else it }
                        f.isAd = isAd(key)
                        audios[key] = f
                    }
                    val im = j.optJSONArray("images") ?: JSONArray()
                    for (n in 0 until im.length()) {
                        val o = im.getJSONObject(n)
                        val u = o.optString("url")
                        if (!u.startsWith("http")) continue
                        val f = Found(u, "image", "Page picture")
                        f.title = o.optString("alt").ifEmpty { nameOf(u) }
                        f.width = o.optInt("w"); f.height = o.optInt("h")
                        f.isAd = isAd(u)
                        images.add(f)
                    }
                    val fr = j.optJSONArray("frames") ?: JSONArray()
                    for (n in 0 until fr.length()) { val u = fr.optString(n); if (isEngineSite(u)) embedded.add(u) }
                }
            }
        } catch (e: Exception) { }
        synchronized(net) {
            net.values.forEach { f ->
                if (f.kind == "video" && !videos.containsKey(f.url)) videos[f.url] = f
                if (f.kind == "audio" && !audios.containsKey(f.url)) audios[f.url] = f
            }
        }
        // "Sound from video": every plain video can also be saved as audio only.
        val sound = ArrayList<Found>()
        videos.values.filter { !it.drm && !it.isAd }.forEach {
            val s = Found(it.url, "audio", "Sound from video")
            s.title = it.title; s.viaEngine = true; s.soundFromVideo = true; s.poster = it.poster; s.durationSec = it.durationSec
            sound.add(s)
        }
        val allAudio = ArrayList<Found>(audios.values); allAudio.addAll(sound)
        return ScanResult(videos.values.toList(), allAudio, images, embedded, blobOnly, title)
    }
}
