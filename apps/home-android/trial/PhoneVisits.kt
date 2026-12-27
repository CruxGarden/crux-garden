package garden.crux.home

import android.Manifest
import android.app.Activity
import android.app.AlertDialog
import android.app.Dialog
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.*
import java.io.ByteArrayInputStream
import java.util.concurrent.Executors
import org.json.JSONObject

/** Each saved key is local to this installation. While the app is visible,
 * listen only for explicitly enabled, mutually authenticated contacts. */
internal class PhoneVisits(private val owner: Activity, private val style: () -> LightingStyle) {
    private val contacts = VisitContacts(owner)
    private val handler = Handler(Looper.getMainLooper())
    private val listeners = mutableSetOf<VisitAttempt>()
    private var pool = Executors.newCachedThreadPool()
    private var active = false
    private var page: VisitPage? = null

    fun resume() {
        active = true
        if (page == null) listen() else page?.resume()
    }

    private fun listen() {
        if (!active || page != null) return
        val run = pool
        run.execute {
            val enabled = runCatching { contacts.all().filter { it.ringing } }.getOrDefault(emptyList())
            for (contact in enabled) {
                if (run.isShutdown) break
                try {
                    run.execute task@ {
                        val attempt = runCatching { VisitAttempt(owner, contacts, true, contact) }.getOrNull()
                            ?: return@task
                        synchronized(listeners) {
                            if (run.isShutdown) return@task
                            listeners.add(attempt)
                        }
                        try {
                            attempt.listen()
                            attempt.accept(true)
                            handler.post {
                                synchronized(listeners) { listeners.remove(attempt) }
                                if (active && !run.isShutdown && page == null && !owner.isFinishing) {
                                    open(attempt)
                                } else attempt.close()
                            }
                        } catch (_: Exception) {
                            synchronized(listeners) { listeners.remove(attempt) }
                            attempt.close()
                        }
                    }
                } catch (_: java.util.concurrent.RejectedExecutionException) { break }
            }
        }
    }

    private fun silence() {
        pool.shutdownNow()
        synchronized(listeners) {
            listeners.forEach { it.interrupt() }
            listeners.clear()
        }
        pool = Executors.newCachedThreadPool()
    }

    fun pause() {
        active = false
        silence()
    }

    fun open(incoming: VisitAttempt? = null) {
        if (page != null || !active) { incoming?.close(); return }
        silence()
        val screen = VisitPage(owner, contacts, incoming, style) {
            page = null
            listen()
        }
        page = screen
        screen.open()
    }

    fun permission(code: Int, granted: Boolean) {
        page?.permission(code, granted)
        if (active) page?.resume()
    }
    fun document(code: Int, uri: Uri?) = page?.documents?.result(code, uri)
    fun stop() {
        if (page?.documents?.choosing != true) page?.end()
    }
    fun destroy() {
        pause()
        page?.end()
        pool.shutdownNow()
    }
}

private class VisitPage(private val owner: Activity, contacts: VisitContacts, incoming: VisitAttempt?,
    private val style: () -> LightingStyle, private val finished: () -> Unit) {
    private val web = WebView(owner)
    private val dialog = Dialog(owner, android.R.style.Theme_Material_NoActionBar)
    private val exchange = VisitExchange(owner, contacts, incoming)
    val documents = VisitDocuments(owner) { web.evaluateJavascript("window.visitChoosingDocument=false", null) }
    private var port: WebMessagePort? = null
    private var closed = false
    private var review: AlertDialog? = null
    private var pending: PermissionRequest? = null
    private val waiting = ArrayDeque<String>()
    private var approved = false
    private var allowed = false
    private var requestId = 0
    private val timeout = Runnable { end() }
    private val ringing = incoming != null

    private companion object {
        const val ORIGIN = "https://visit.invalid"
        const val INDEX = "$ORIGIN/visit.html"
        const val MIC = 911
        const val CAMERA = 912
        const val CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
            "font-src 'self'; img-src 'self' data: blob:; media-src blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
        val assets = mapOf("visit.html" to "text/html", "visit.css" to "text/css",
            "visit.js" to "application/javascript", "bridge.js" to "application/javascript",
            "face.ttf" to "font/woff2", "title.ttf" to "font/woff2")
    }

    private val client = object : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = true
        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse {
            val file = request.url.lastPathSegment
            val type = assets[file]
            if (type == null || file == null || request.method != "GET" || request.url.toString() != "$ORIGIN/$file" ||
                request.isForMainFrame != (file == "visit.html"))
                return WebResourceResponse("text/plain", "utf-8", 403, "Forbidden", emptyMap(), ByteArrayInputStream(byteArrayOf()))
            return WebResourceResponse(type, if (type.startsWith("font/")) null else "utf-8", 200, "OK",
                mapOf("Content-Security-Policy" to CSP, "Cache-Control" to "no-store"), owner.assets.open(file))
        }

        override fun onPageFinished(view: WebView, url: String) {
            if (closed || url != INDEX || view.url != INDEX || port != null) return
            val (local, remote) = view.createWebMessageChannel()
            port = local
            local.setWebMessageCallback(object : WebMessagePort.WebMessageCallback() {
                override fun onMessage(source: WebMessagePort, message: WebMessage) {
                    if (closed || web.url != INDEX) return
                    try {
                        val text = checkNotNull(message.data)
                        require(text.length < 72000)
                        val request = JSONObject(text)
                        val id = request.getLong("id")
                        val body = request.getJSONObject("body")
                        val action = body.getString("action")
                        if (action == "direct-wait" || action == "stop") web.removeCallbacks(timeout)
                        fun answer(status: Int, data: JSONObject) {
                            owner.runOnUiThread {
                                if (!closed && port === local) local.postMessage(WebMessage(JSONObject().put("id", id)
                                    .put("status", status).put("data", data).toString()))
                            }
                        }
                        if (action.startsWith("save-")) {
                            documents.post(body) { answer(if (it) 200 else 409, JSONObject()) }
                        } else exchange.post(body, ::answer)
                    } catch (_: Exception) { end() }
                }
            })
            view.postWebMessage(WebMessage("visit", arrayOf(remote)), Uri.parse(ORIGIN))
        }
    }

    private val chrome = object : WebChromeClient() {
        override fun onReceivedTitle(view: WebView, title: String?) {
            allowed = title == "TV call" || title == "Call connected"
            if (!allowed) deny()
            if (title == "Visit ended") web.post { end() }
        }
        override fun onPermissionRequest(request: PermissionRequest) {
            val supported = listOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE, PermissionRequest.RESOURCE_VIDEO_CAPTURE)
            if (closed || pending != null || !allowed || documents.choosing || !dialog.isShowing ||
                request.origin.toString().trimEnd('/') != ORIGIN || web.url != INDEX ||
                request.resources.isEmpty() || !request.resources.all { it in supported }) {
                request.deny()
                return
            }
            pending = request
            waiting.addAll(supported.filter { it in request.resources })
            reviewNext(request)
        }
        fun reviewNext(request: PermissionRequest) {
            val resource = waiting.removeFirst()
            val microphone = resource == PermissionRequest.RESOURCE_AUDIO_CAPTURE
            val name = if (microphone) "microphone" else "camera"
            val permission = if (microphone) Manifest.permission.RECORD_AUDIO else Manifest.permission.CAMERA
            review = AlertDialog.Builder(owner).setTitle("Share your $name for this call?")
                .setPositiveButton("Allow") { _, _ ->
                    if (pending === request) {
                        if (owner.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED) {
                            approved = true
                            resume()
                        } else {
                            requestId = if (microphone) MIC else CAMERA
                            owner.requestPermissions(arrayOf(permission), requestId)
                        }
                    }
                }.setNegativeButton("Keep off") { _, _ -> deny() }
                .setOnCancelListener { deny() }.showStyled(style())
        }
        override fun onPermissionRequestCanceled(request: PermissionRequest) {
            if (pending === request) {
                pending = null
                deny()
            }
        }
        override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
            if (closed || pending != null || web.url != INDEX || params.isCaptureEnabled ||
                params.mode != FileChooserParams.MODE_OPEN) return false
            return documents.select(callback)
        }
    }

    private fun deny() {
        val request = pending
        pending = null
        approved = false
        requestId = 0
        waiting.clear()
        review?.dismiss()
        review = null
        request?.deny()
    }

    fun permission(code: Int, granted: Boolean) {
        if (pending == null || requestId != code) return
        requestId = 0
        if (!granted) deny() else approved = true
    }

    fun resume() {
        val current = pending ?: return
        if (approved && allowed && !closed && !documents.choosing && dialog.isShowing) {
            approved = false
            if (waiting.isNotEmpty()) {
                chrome.reviewNext(current)
            } else {
                pending = null
                current.grant(current.resources)
            }
        }
    }

    fun open() {
        web.settings.apply {
            javaScriptEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            domStorageEnabled = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            mediaPlaybackRequiresUserGesture = false
            cacheMode = WebSettings.LOAD_NO_CACHE
        }
        web.webViewClient = client
        web.webChromeClient = chrome
        dialog.setContentView(web)
        val window = checkNotNull(dialog.window)
        window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        window.setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
        dialog.setOnDismissListener {
            closed = true
            web.removeCallbacks(timeout)
            deny()
            documents.close()
            port?.close()
            exchange.close()
            web.stopLoading()
            (web.parent as? ViewGroup)?.removeView(web)
            web.destroy()
            finished()
        }
        dialog.show()
        web.loadUrl(INDEX)
        if (ringing) web.postDelayed(timeout, 55000)
    }

    fun end() = dialog.dismiss()
}
