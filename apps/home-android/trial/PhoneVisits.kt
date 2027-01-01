package garden.crux.home

import android.Manifest
import android.app.Activity
import android.app.AlertDialog
import android.app.Dialog
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.SystemClock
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
internal class PhoneVisits(private val owner: Activity, val scope: String?, private val style: () -> LightingStyle) {
    private val contacts = VisitContacts(owner, scope)
    private val handler = Handler(Looper.getMainLooper())
    private val listeners = mutableSetOf<VisitAttempt>()
    private var pool = Executors.newCachedThreadPool()
    private var listening = false
    private var active = false
    private var page: VisitPage? = null

    private var selecting = false
    private var selected: Uri? = null
    private var addingPass: VisitMeeting? = null
    private var permissionWait: AssistedWait? = null
    private var wait: AssistedWait? = null
    private var review: AlertDialog? = null

    private companion object {
        const val PROFILE = 910
        const val ALERTS = 911
        const val REVIEW_MS = 35000L
    }

    val assistedLabel get() = if (wait != null) "Stop waiting for a visit" else "Assisted visit"
    private fun message(text: String) = Toast.makeText(owner, text, Toast.LENGTH_LONG).show()

    private fun dialog(builder: AlertDialog.Builder, onClose: () -> Unit = {}) {
        review = builder.setOnDismissListener { dismissed ->
            if (review === dismissed) {
                review = null
                onClose()
                if (active && page == null && wait == null && !selecting && permissionWait == null) listen()
            }
        }.showStyled(style())
    }

    fun chooseMeeting() {
        if (!active || page != null || selecting || review != null || permissionWait != null) return
        if (wait != null) {
            wait?.cancel()
            return
        }
        silence()
        dialog(AlertDialog.Builder(owner).setTitle("Assisted visit")
            .setMessage("Only use a private family.json created for this device by someone you trust. " +
                "You can review the meeting service before making a connection.")
            .setNegativeButton("Cancel", null)
            .setPositiveButton("Choose file") { _, _ -> pick(null) })
    }

    private fun pick(meeting: VisitMeeting?) {
        selecting = true
        addingPass = meeting
        try {
            owner.startActivityForResult(Intent(Intent.ACTION_GET_CONTENT)
                .addCategory(Intent.CATEGORY_OPENABLE).setType("application/json")
                .putExtra(Intent.EXTRA_LOCAL_ONLY, true), PROFILE)
        } catch (_: Exception) {
            selecting = false
            addingPass = null
            message("Couldn’t open the file picker.")
        }
    }

    private fun readSetup(uri: Uri) {
        val run = pool
        val profile = addingPass
        addingPass = null
        run.execute {
            val meeting = runCatching {
                require(uri.scheme == "content" && !uri.authority.isNullOrEmpty() &&
                    uri.authority?.startsWith(owner.packageName) == false)
                val stream = checkNotNull(owner.contentResolver.openInputStream(uri))
                if (profile == null) readMeeting(stream) else profile.apply { attach(readPass(stream)) }
            }.getOrNull()
            handler.post {
                if (!active || run.isShutdown || owner.isFinishing || page != null) return@post
                if (meeting == null) {
                    message(if (profile == null) "Choose a private pair or group file for this device."
                        else "Choose a separate, unexpired family relay pass for this device.")
                    listen()
                } else confirm(meeting)
            }
        }
    }

    private fun confirm(meeting: VisitMeeting) {
        val title = meeting.groupSeat?.let { "Join seat ${it + 1} of 3?" } ?: "Visit a paired device?"
        val relay = meeting.relay?.let { "Relay available with approval at ${it.address}. " }.orEmpty()
        val builder = AlertDialog.Builder(owner).setTitle(title)
            .setMessage("Use ${meeting.family} for one visit? The service sees network addresses " +
                "and exchanges invitations. $relay" +
                "Your files won’t be kept. Camera and microphone stay off until you allow them.")
            .setNegativeButton("Cancel", null)
            .setPositiveButton("Continue") { _, _ -> open(meeting = meeting) }
        if (meeting.groupSeat == null || meeting.relay == null)
            builder.setNeutralButton("More") { _, _ -> options(meeting) }
        dialog(builder)
    }

    private fun options(meeting: VisitMeeting) {
        val items = mutableListOf<Pair<String, () -> Unit>>()
        if (meeting.relay == null) items.add("Add a private relay pass…" to { pick(meeting) })
        if (meeting.groupSeat == null) {
            items.add("Wait while browsing · 5 min" to { routes(meeting, false) })
            items.add("Wait in other apps · 2 min" to { routes(meeting, true) })
        }
        dialog(AlertDialog.Builder(owner).setTitle("One visit")
            .setItems(items.map { it.first }.toTypedArray()) { _, i -> items[i].second() }
            .setNegativeButton("Cancel", null))
    }

    private fun routes(meeting: VisitMeeting, background: Boolean) {
        val choices = MeetingRoute.entries.filter { it == MeetingRoute.DIRECT ||
            (it == MeetingRoute.LOOKUP && meeting.discovery != null) ||
            (it == MeetingRoute.RELAY && meeting.relay != null) }
        dialog(AlertDialog.Builder(owner).setTitle("Match the caller’s route")
            .setItems(choices.map { meeting.label(it) }.toTypedArray()) { _, index ->
                val request = AssistedWait(meeting, choices[index], background)
                val note = if (background) "Android will display a notification while waiting for up to two minutes."
                    else "You can keep browsing Home for five minutes. Leaving the app stops the wait."
                dialog(AlertDialog.Builder(owner).setTitle("Wait for one visit?")
                    .setMessage("${meeting.family} will see your network address and timing. $note " +
                        "You choose whether to join via ${request.label}. No camera or microphone access.")
                    .setNegativeButton("Cancel", null).setPositiveButton("Wait") { _, _ ->
                        if (background && Build.VERSION.SDK_INT >= 33 &&
                            owner.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                            permissionWait = request
                            try {
                                owner.requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), ALERTS)
                            } catch (_: RuntimeException) {
                                permissionWait = null
                                message("Notifications unavailable. Try Wait while browsing.")
                            }
                        } else request.begin()
                    })
            }.setNegativeButton("Cancel", null))
    }

    private fun VisitMeeting.label(route: MeetingRoute) = when (route) {
        MeetingRoute.DIRECT -> "Direct"
        MeetingRoute.LOOKUP -> "Address lookup · $discovery"
        MeetingRoute.RELAY -> "Family relay · ${relay?.address}"
    }

    /** The UI, service and timeout callbacks are serialized on the main thread.
     * The worker owns the HTTP request and can deliver only one verified result. */
    private inner class AssistedWait(val meeting: VisitMeeting, val route: MeetingRoute,
        val background: Boolean) : VisitAlertService.Session {
        override val ticket = java.util.UUID.randomUUID().toString()
        val label = meeting.label(route)
        private val limit = if (background) 120000L else 300000L
        private var http: MeetingHttp? = null
        private var incoming = false
        private var until = 0L
        private val expire = Runnable { cancel() }
        private fun deadline(duration: Long) {
            until = SystemClock.elapsedRealtime() + duration
            handler.removeCallbacks(expire)
            handler.postDelayed(expire, duration)
        }
        private fun valid() = wait === this && !owner.isFinishing && !owner.isDestroyed &&
            SystemClock.elapsedRealtime() < until && (route != MeetingRoute.RELAY || meeting.relay?.valid() == true)

        fun begin() {
            if (!active || page != null || wait != null || selecting) return
            wait = this
            silence()
            deadline(limit)
            if (!background) started()
            else try {
                VisitAlertService.begin(owner, this)
            } catch (_: RuntimeException) {
                message("Enable notifications or choose Wait while browsing.")
                cancel()
            }
        }

        override fun started() {
            if (!valid()) return cancel()
            if (http != null) return
            if (active) message("Waiting for a visit. Use Stop waiting in the menu to cancel.")
            val connection = MeetingHttp(limit)
            http = connection
            pool.execute {
                val ok = runCatching { connection.listening(meeting, route) }.isSuccess
                handler.post {
                    if (!valid()) return@post cancel()
                    if (!ok) {
                        if (active) message("Couldn’t verify a visit. Try again.")
                        cancel()
                        return@post
                    }
                    incoming = true
                    deadline(REVIEW_MS)
                    if (active) showIncoming()
                    else if (background) runCatching { VisitAlertService.notifyIncoming(this) }
                        .onFailure { cancel() }
                    else cancel()
                }
            }
        }

        fun showIncoming() {
            if (!valid()) return cancel()
            if (!incoming || review != null || !active) return
            dialog(AlertDialog.Builder(owner).setTitle("Incoming visit")
                .setMessage("Your paired device is calling through ${meeting.family}.\n$label\n" +
                    "Camera and microphone stay off until you choose to share.")
                .setNegativeButton("Decline", null)
                .setPositiveButton("Join") { _, _ ->
                    val accepted = active && valid()
                    clear()
                    if (accepted) open(meeting = meeting, answer = route)
                }) { cancel() }
        }

        private fun clear() {
            wait = null
            handler.removeCallbacks(expire)
            http?.close()
            if (background) VisitAlertService.end(this)
            silence()
        }

        override fun cancel() {
            if (wait !== this) return
            clear()
            if (review != null) review?.dismiss()
            else listen()
        }
    }

    fun resume() {
        if (active) return
        active = true
        wait?.let { return it.showIncoming() }
        val requested = permissionWait
        if (requested != null && owner.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) {
            permissionWait = null
            return requested.begin()
        }
        val setup = selected
        selected = null
        if (setup != null) readSetup(setup)
        else if (page == null && !selecting && review == null && permissionWait == null) listen() else page?.resume()
    }

    private fun listen() {
        if (listening || !active || page != null || review != null || wait != null || permissionWait != null || selecting) return
        listening = true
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
        listening = false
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
        if (wait?.background == true) return
        wait?.cancel()
        silence()
    }

    fun open(incoming: VisitAttempt? = null, meeting: VisitMeeting? = null, answer: MeetingRoute? = null) {
        if (page != null || !active) { incoming?.close(); return }
        wait?.cancel()
        silence()
        val screen = VisitPage(owner, contacts, incoming, meeting, answer, style) {
            page = null
            listen()
        }
        page = screen
        screen.open()
    }

    fun permission(code: Int, granted: Boolean) {
        if (code == ALERTS) {
            val request = permissionWait ?: return
            if (!granted || active) permissionWait = null
            if (!granted) {
                message("Notifications are off. You can still wait while browsing.")
                listen()
            } else if (active) request.begin()
            return
        }
        page?.permission(code, granted)
        if (active) page?.resume()
    }
    fun document(code: Int, uri: Uri?) {
        if (code == PROFILE && selecting) {
            selecting = false
            selected = uri
            if (uri == null) addingPass = null
            // Activity results arrive just before onResume.
        } else page?.documents?.result(code, uri)
    }
    fun stop() {
        if (page?.documents?.choosing != true) page?.end()
    }
    fun destroy() {
        pause()
        wait?.cancel()
        permissionWait = null
        page?.end()
        pool.shutdownNow()
    }
}

private class VisitPage(private val owner: Activity, contacts: VisitContacts, incoming: VisitAttempt?,
    private val meeting: VisitMeeting?, answer: MeetingRoute?, private val style: () -> LightingStyle, private val finished: () -> Unit) {
    private val web = WebView(owner)
    private val dialog = Dialog(owner, android.R.style.Theme_Material_NoActionBar)
    private val exchange = VisitExchange(owner, contacts, incoming, meeting, answer)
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
                        if (action == "visit-archive") {
                            if (!approval.foreground || pending != null || documents.choosing || !dialog.isShowing)
                                answer(409, JSONObject())
                            else VisitArchive.post(contacts.archive, body, ::answer)
                        } else if (action.startsWith("save-")) {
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
        override fun onJsPrompt(view: WebView, url: String, message: String, defaultValue: String?,
            result: JsPromptResult): Boolean {
            val address = meeting?.relay?.address
            fun valid() = address != null && address == defaultValue && message == "TV family relay" &&
                url == INDEX && web.url == INDEX && view === web && !closed && dialog.isShowing &&
                approval.foreground && pending == null && !documents.choosing && !owner.isFinishing && !owner.isDestroyed
            if (!valid() || review?.isShowing == true) {
                result.cancel()
                return true
            }
            var handled = false
            review = AlertDialog.Builder(owner).setTitle("Allow this relay once?")
                .setMessage("$address forwards encrypted data for this visit. It can see network addresses and timing.")
                .setPositiveButton("Allow once") { _, _ ->
                    if (valid()) runCatching { exchange.grant(checkNotNull(address)) }.onSuccess {
                        handled = true
                        result.confirm(it)
                    }
                }
                .setNegativeButton("Cancel", null)
                .setOnDismissListener { if (!handled) result.cancel() }.showStyled(style())
            return true
        }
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
