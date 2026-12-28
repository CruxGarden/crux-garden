package garden.crux.home

import android.Manifest
import android.app.Activity
import android.app.AlertDialog
import android.app.Dialog
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.*
import android.widget.Toast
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

    private var selecting = false
    private var selected: Uri? = null
    private var review: AlertDialog? = null

    private companion object { const val PROFILE = 910 }

    fun chooseMeeting() {
        if (!active || page != null || selecting || review != null) return
        review = AlertDialog.Builder(owner).setTitle("Assisted visit")
            .setMessage("Only use a private family.json created for this device by someone you trust. " +
                "You can review the meeting service before making a connection.")
            .setNegativeButton("Cancel", null)
            .setPositiveButton("Choose file") { _, _ ->
                selecting = true
                silence()
                try {
                    owner.startActivityForResult(Intent(Intent.ACTION_GET_CONTENT)
                        .addCategory(Intent.CATEGORY_OPENABLE).setType("application/json")
                        .putExtra(Intent.EXTRA_LOCAL_ONLY, true), PROFILE)
                } catch (_: Exception) {
                    selecting = false
                    Toast.makeText(owner, "Couldn’t open the file picker.", Toast.LENGTH_LONG).show()
                    listen()
                }
            }.setOnDismissListener { review = null }.showStyled(style())
    }

    private fun readSetup(uri: Uri) {
        val run = pool
        run.execute {
            val meeting = runCatching {
                require(uri.scheme == "content" && !uri.authority.isNullOrEmpty() &&
                    uri.authority?.startsWith(owner.packageName) == false)
                readMeeting(checkNotNull(owner.contentResolver.openInputStream(uri)))
            }.getOrNull()
            handler.post {
                if (!active || run.isShutdown || owner.isFinishing || page != null) return@post
                if (meeting == null) {
                    Toast.makeText(owner, "Choose a private pair or group file for this device.", Toast.LENGTH_LONG).show()
                    listen()
                    return@post
                }
                val title = meeting.groupSeat?.let { "Join seat ${it + 1} of 3?" } ?: "Visit a paired device?"
                review = AlertDialog.Builder(owner).setTitle(title)
                    .setMessage("Use ${meeting.family} for one visit? The service sees network addresses " +
                        "and exchanges invitations. Media travels directly. This app won’t keep the file. " +
                        "Your camera and microphone stay off until you allow them.")
                    .setNegativeButton("Cancel", null)
                    .setPositiveButton("Continue") { _, _ -> open(meeting = meeting) }
                    .setOnDismissListener { review = null; if (active && page == null && run === pool) listen() }
                    .showStyled(style())
            }
        }
    }

    fun resume() {
        active = true
        val setup = selected
        selected = null
        if (setup != null) readSetup(setup)
        else if (page == null && !selecting) listen() else page?.resume()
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
                                    review?.dismiss()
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
        page?.pause()
        review?.dismiss()
        silence()
    }

    fun open(incoming: VisitAttempt? = null, meeting: VisitMeeting? = null) {
        if (page != null || !active) { incoming?.close(); return }
        silence()
        val screen = VisitPage(owner, contacts, incoming, meeting, style) {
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
    fun document(code: Int, uri: Uri?) {
        if (code == PROFILE && selecting) {
            selecting = false
            selected = uri
            // Activity results arrive just before onResume.
        } else page?.documents?.result(code, uri)
    }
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
    meeting: VisitMeeting?, private val style: () -> LightingStyle, private val finished: () -> Unit) {
    private val web = WebView(owner)
    private val dialog = Dialog(owner, android.R.style.Theme_Material_NoActionBar)
    private val exchange = VisitExchange(owner, contacts, incoming, meeting)
    val documents = VisitDocuments(owner) { web.evaluateJavascript("window.visitChoosingDocument=false", null) }
    private var port: WebMessagePort? = null
    private var closed = false
    private var review: AlertDialog? = null
    private var pending: PermissionRequest? = null
    private val waiting = ArrayDeque<String>()
    private val approval = VisitApproval()
    private var allowed = false
    private val timeout = Runnable { end() }
    private val ringing = incoming != null

    private companion object {
        const val ORIGIN = "https://visit.invalid"
        const val INDEX = "$ORIGIN/visit.html"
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
                        if (action == "stop") {
                            allowed = false
                            deny()
                        }
                        fun answer(status: Int, data: JSONObject) {
                            owner.runOnUiThread {
                                if (!closed && port === local) local.postMessage(WebMessage(JSONObject().put("id", id)
                                    .put("status", status).put("data", data).toString()))
                            }
                        }
                        if (action.startsWith("save-")) {
                            if (action == "save-open" && (!approval.foreground || pending != null))
                                answer(409, JSONObject())
                            else documents.post(body) { answer(if (it) 200 else 409, JSONObject()) }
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
            if (!canReview() || pending != null ||
                request.origin.toString().trimEnd('/') != ORIGIN ||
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
                    if (pending !== request) return@setPositiveButton
                    if (!canReview()) return@setPositiveButton deny()
                    if (owner.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED) {
                        approval.alreadyGranted()
                        advance()
                    } else {
                        try {
                            owner.requestPermissions(arrayOf(permission), approval.askAndroid())
                        } catch (_: RuntimeException) { deny() }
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
            if (closed || !approval.foreground || pending != null || web.url != INDEX || params.isCaptureEnabled ||
                params.mode != FileChooserParams.MODE_OPEN) return false
            return documents.select(callback)
        }
    }

    private fun deny() {
        val request = pending
        pending = null
        approval.cancel()
        waiting.clear()
        review?.dismiss()
        review = null
        request?.deny()
    }

    fun permission(code: Int, granted: Boolean) {
        if (approval.result(code, granted) && !granted) deny()
    }

    fun pause() {
        if (!approval.pause()) deny()
    }

    fun resume() {
        approval.resume()
        advance()
    }

    private fun canReview() = !closed && allowed && approval.foreground && !documents.choosing &&
        dialog.isShowing && web.url == INDEX && !owner.isFinishing && !owner.isDestroyed

    private fun advance() {
        val current = pending ?: return
        if (!approval.take()) return
        if (!canReview()) return deny()
        if (waiting.isNotEmpty()) {
            chrome.reviewNext(current)
        } else {
            pending = null
            current.grant(current.resources)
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

    fun end() {
        // Dismiss listeners run later on the main queue. Close the permission
        // gate now, before another callback can advance to the camera prompt.
        closed = true
        deny()
        dialog.dismiss()
    }
}
