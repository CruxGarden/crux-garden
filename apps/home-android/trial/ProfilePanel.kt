package garden.crux.home

import android.app.Activity
import android.content.Intent
import android.graphics.BitmapFactory
import android.net.Uri
import java.io.File
import android.text.InputFilter
import android.view.View
import android.widget.*
import org.json.JSONArray
import org.json.JSONObject

/** Independent grants. Switching audiences discards drafts and late replies. */
internal class ProfilePanel(
    host: Activity, owner: HomeLink, style: LightingStyle, close: () -> Unit,
    private val shared: Boolean, private val focusTitle: String?, private val scope: String?,
    agent: () -> Unit, connected: () -> Unit
) : HouseholdPanel(host, owner, style, if (shared) "Shared" else if (scope != null) "Conversations" else ChatChoice.nearby.title, close) {
    override val hasDialog = false
    private val body = LinearLayout(host).apply { orientation = VERTICAL }
    private val scroll = ScrollView(host).apply { addView(body) }
    private val transcript = LinearLayout(host).apply { orientation = VERTICAL }
    private val poll = Runnable { observeProfile() }
    @Volatile private var generation = 0
    private var page: JSONObject? = null
    private var pageIndex = 0
    private val selected = mutableSetOf<String>()
    private var audience: Conversation? = null
    private val drafts = mutableMapOf<Conversation, String>()
    private var messages = JSONArray()
    private var editing = ""
    private var title = ""
    private var draft = ""
    private var attachment: ChatUpload? = null
    private var clip: File? = null
    private var player: VideoView? = null
    private var picking: PendingAttachment? = null
    private var retryPick: PendingAttachment? = null
    private var selectedFile: Uri? = null

    companion object { const val PICK_FILE = 914 }

    private fun icon(name: String, glyph: String, action: () -> Unit) =
        control(name, action).apply { asToolbarIcon(name, glyph) }

    private fun LinearLayout.toolbarButton(view: View) {
        addView(view, LayoutParams(dp(48), dp(48)).apply { marginEnd = dp(6) })
    }

    private val identity = label("", 16).apply {
        maxLines = 2
        ellipsize = android.text.TextUtils.TruncateAt.END
    }
    private val back = icon("Conversations", "‹") { list() }.apply { visibility = View.GONE }

    init {
        if (!shared) panel.addView(LinearLayout(host).apply {
            gravity = android.view.Gravity.CENTER_VERTICAL
            toolbarButton(back)
            addView(identity, weight())
            if (owner.profile?.ai != false) toolbarButton(icon("Agent", "✦", agent))
            if (owner.profile?.visits ?: (owner.profileName == null)) addView(icon(ChatChoice.connected.title, "☏", connected), dp(48), dp(48))
        })
        panel.addView(notice)
        panel.addView(scroll, LayoutParams(full, 0, 1f))
    }

    override fun clearData() {
        bindLocation()
        drafts.clear()
        resetPage()
    }

    private fun resetPage() {
        releasePreview()
        retryPick = null
        attachment = null
        identity.text = ""
        back.visibility = View.GONE
        removeCallbacks(poll)
        transcript.removeAllViews()
        generation++
        page = null
        pageIndex = 0
        audience = null
        messages = JSONArray()
        selected.clear()
        editing = ""
        title = ""
        draft = ""
        notice.text = ""
        refresh.isEnabled = true
        refresh.visibility = View.VISIBLE
        body.removeAllViews()
    }

    private fun visibleProfile(): ProfilePoll? {
        if (!active || !refresh.isEnabled || !hasWindowFocus() || !isShown ||
            host.isFinishing || host.isDestroyed) return null
        if (shared) {
            val folder = page?.optJSONObject("folder")?.opt("id") as? String ?: return null
            return ProfilePoll(null, null, generation, folder = folder)
        }
        val me = page?.optJSONObject("me")?.opt("id") as? String ?: return null
        return ProfilePoll(me, audience, generation, scope, pageIndex)
    }

    private fun watchProfile() {
        removeCallbacks(poll)
        if (visibleProfile() != null) postDelayed(poll, 5_000)
    }

    private fun denied() {
        picking = null
        selectedFile = null
        clearData()
        notice.text = if (shared) "Ask Home for Shared access." else "Ask Home for local chat access."
    }

    private fun bindSharedLocation(reply: JSONObject?) {
        if (!shared) return
        val folder = page?.optJSONObject("folder")?.opt("id") as? String
        bindLocation(sharedPanelReply(reply, folder, editing, owner.edit))
    }

    private fun observeProfile() {
        val read = visibleProfile() ?: return
        Thread {
            val result = runCatching { owner.call(read.path, read.packet()) }
            host.runOnUiThread {
                if (visibleProfile() != read) return@runOnUiThread
                val status = (result.exceptionOrNull() as? HomeLink.Failure)?.status
                try {
                    when (read.action(status, result.getOrNull())) {
                        ProfilePoll.Action.CLEAR -> return@runOnUiThread denied()
                        ProfilePoll.Action.KEEP -> {
                            // Keep the editor, never the previous grant's location.
                            bindSharedLocation(result.getOrNull())
                            return@runOnUiThread
                        }
                        ProfilePoll.Action.UPDATE -> Unit
                    }
                    val reply = result.getOrThrow()
                    if (read.target != null) {
                        updateTranscript(reply.getJSONArray("messages"))
                    } else if (page.toString() != reply.toString()) {
                        val y = scroll.scrollY
                        page = reply
                        draw()
                        scroll.post { if (visibleProfile() == read) scroll.scrollTo(0, y) }
                    }
                } catch (_: org.json.JSONException) {
                    denied()
                } finally {
                    watchProfile()
                }
            }
        }.start()
    }

    // Keep the same editor, selection and keyboard. The owner returns the
    // latest 200 immutable messages. Only remove old rows and append new ones.
    private fun updateTranscript(next: JSONArray) {
        val previous = messages
        val pinned = !scroll.canScrollVertically(1)
        val y = scroll.scrollY
        val (removed, kept) = MessageWindow.between(previous, next)
        if (kept == next.length() && removed == 0) return
        val offset = (0 until removed).sumOf { transcript.getChildAt(it).height }
        if (removed > 0) transcript.removeViews(0, removed)
        for (i in kept until next.length()) {
            val message = next.getJSONObject(i)
            transcript.addView(LinearLayout(host).apply {
                orientation = VERTICAL
                setPadding(dp(6), dp(6), dp(6), dp(6))
                addView(label(sender(message), 14))
                val caption = message.getString("text")
                if (caption.isNotBlank()) addView(label(caption).apply { setTextIsSelectable(true) })
                ChatMedia.from(message)?.let { media ->
                    addView(control(media.title) { download(message.getString("id"), media) })
                }
            })
        }
        messages = next
        val ticket = generation
        scroll.post {
            if (active && ticket == generation) scroll.scrollTo(0, if (pinned) body.height else maxOf(0, y - offset))
        }
    }

    override fun refreshData() {
        retryPick?.let {
            picking = it
            return refreshOnFocus()
        }
        val target = audience
        if (target == null) list(page?.optJSONObject("folder")?.getString("id"))
        else if (target.route !is Conversation.Route.Draft) submit(target.request(), target)
    }

    private fun list(id: String? = null, index: Int = pageIndex) =
        submit(Conversation.list(scope, index).put("id", id))

    private fun submit(packet: JSONObject, target: Conversation? = null,
                       remaining: List<JSONObject> = emptyList(), file: ChatUpload? = null) {
        if (!active || !refresh.isEnabled) return
        val ticket = ++generation
        removeCallbacks(poll)
        refresh.isEnabled = false
        body.removeAllViews()
        back.isEnabled = false
        notice.text = "Working…"
        Thread {
            val result = runCatching {
                file?.upload { part -> transfer(ticket, part) }
                if (shared) owner.call("/api/shared", packet) else transfer(ticket, packet)
            }
            host.runOnUiThread {
                if (!active || ticket != generation || host.isFinishing || host.isDestroyed) return@runOnUiThread
                val reply = result.getOrNull()
                val status = (result.exceptionOrNull() as? HomeLink.Failure)?.status
                refresh.isEnabled = true
                if (status == 403 || status == 401) {
                    return@runOnUiThread denied()
                }
                notice.text = when {
                    reply == null -> "Check Home. Refresh before trying again."
                    reply.has("error") -> reply.optString("error")
                    target != null -> {
                        val sent = packet.optString("op") == "send"
                        val resolved = target.resolved(reply, sent)
                        if (resolved == null) "Check the conversation and try again."
                        else {
                            if (audience != target) draft = drafts[resolved].orEmpty()
                            audience = resolved
                            messages = reply.getJSONArray("messages")
                            if (sent) {
                                attachment = null
                                drafts.remove(target)
                                draft = ""
                            }
                            ""
                        }
                    }
                    else -> {
                        audience?.let { if (draft.isEmpty()) drafts.remove(it) else drafts[it] = draft }
                        resetPage()
                        page = reply
                        pageIndex = packet.optInt("page", 0)
                        if (packet.optString("op") == "open") {
                            editing = "save"
                            title = reply.optJSONObject("note")?.optString("title").orEmpty()
                            draft = reply.optJSONObject("note")?.optString("text").orEmpty()
                        }
                        ""
                    }
                }
                if (remaining.isNotEmpty() && notice.text.isEmpty() && target != null && audience == target) {
                    submit(remaining.first(), target, remaining.drop(1))
                    return@runOnUiThread
                }
                try { draw(reply); watchProfile() } catch (_: org.json.JSONException) {
                    clearData()
                    notice.text = "Check Home and refresh."
                }
            }
        }.start()
    }

    private fun transfer(ticket: Int, packet: JSONObject): JSONObject {
        check(generation == ticket)
        return owner.call("/api/people", packet)
    }

    private fun chooseFile(chat: Conversation, me: String) {
        if (!active || picking != null || audience != chat) return
        picking = PendingAttachment(me, chat, draft, pageIndex)
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).apply {
            type = "*/*"
            putExtra(Intent.EXTRA_MIME_TYPES, (ChatMedia.formats.keys + listOf("audio/x-wav", "audio/vnd.wave", "audio/x-m4a")).toTypedArray())
        }
        try {
            host.startActivityForResult(intent, PICK_FILE)
        } catch (_: android.content.ActivityNotFoundException) {
            picking = null
            notice.text = "File picker unavailable."
        }
    }

    fun picked(uri: Uri?) {
        if (picking == null) return
        selectedFile = uri
        if (active) refreshOnFocus()
    }

    // The system picker pauses the activity. Retain only the unsent caption
    // and destination, then revalidate both grants before restoring any view.
    override fun refreshOnFocus() {
        val pick = picking ?: return refreshData()
        val uri = selectedFile
        picking = null
        selectedFile = null
        resetPage()
        val ticket = generation
        refresh.isEnabled = false
        notice.text = "Working…"
        Thread {
            // Document providers can block. Restore the conversation only
            // after the local read, with fresh grant and audience checks.
            val file = if (uri == null || ticket != generation) null else runCatching {
                require(uri.scheme == "content" && uri.authority?.startsWith(host.packageName) == false)
                val resolver = host.contentResolver
                val mime = when (val type = resolver.getType(uri)) {
                    "audio/x-wav", "audio/vnd.wave" -> "audio/wav"
                    "audio/x-m4a" -> "audio/mp4"
                    else -> checkNotNull(type)
                }
                ChatUpload.read(mime, checkNotNull(resolver.openInputStream(uri))) { ticket == generation }
            }.getOrNull()
            val restored = runCatching {
                val listing = transfer(ticket, Conversation.list(scope, pick.index))
                check(listing.getJSONObject("me").getString("id") == pick.me)
                val people = listing.getJSONArray("people")
                val directory = (0 until people.length()).associate {
                    val row = people.getJSONObject(it)
                    row.getString("id") to row.getString("name")
                }
                check(LocalAudience.recent(pick.chat.to.request(), directory, pick.me) == pick.chat.to)
                val lines = if (pick.chat.route is Conversation.Route.Draft) JSONArray() else {
                    val result = transfer(ticket, pick.chat.request())
                    check(pick.chat.resolved(result) == pick.chat)
                    result.getJSONArray("messages")
                }
                listing to lines
            }
            host.runOnUiThread {
                if (ticket != generation || !active) return@runOnUiThread
                val state = restored.getOrElse { failure ->
                    retryPick = pick.retry((failure as? HomeLink.Failure)?.status, failure)
                        ?: return@runOnUiThread denied()
                    refresh.isEnabled = true
                    notice.text = "Check Home. Refresh to recover the draft, then choose the file again."
                    return@runOnUiThread
                }
                page = state.first
                messages = state.second
                pageIndex = pick.index
                audience = pick.chat
                draft = pick.caption
                attachment = file
                notice.text = if (uri != null && file == null)
                    "Choose a supported photo, audio or video file up to 16 MiB." else ""
                refresh.isEnabled = true
                draw()
                watchProfile()
            }
        }.start()
    }

    private fun releasePreview() {
        player?.stopPlayback()
        player = null
        clip?.delete()
        clip = null
    }

    private fun download(id: String, media: ChatMedia) {
        if (!active || !refresh.isEnabled) return
        val ticket = ++generation
        removeCallbacks(poll)
        refresh.isEnabled = false
        body.removeAllViews()
        notice.text = "Opening " + media.title + "…"
        Thread {
            val result = runCatching { media.download(id) { transfer(ticket, it) } }
            host.runOnUiThread {
                if (ticket != generation || !active) return@runOnUiThread
                val status = (result.exceptionOrNull() as? HomeLink.Failure)?.status
                if (status == 401 || status == 403) return@runOnUiThread denied()
                refresh.isEnabled = true
                notice.text = ""
                try {
                    showMedia(media, result.getOrThrow())
                } catch (_: Exception) {
                    releasePreview()
                    notice.text = "Couldn’t open this file. Check Home and try again."
                    draw()
                }
                watchProfile()
            }
        }.start()
    }

    private fun showMedia(media: ChatMedia, data: ByteArray) {
        refresh.visibility = View.INVISIBLE
        back.visibility = View.GONE
        body.addView(icon("Back", "‹") { releasePreview(); draw() }, dp(48), dp(48))
        if (media.mime.startsWith("image/")) {
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeByteArray(data, 0, data.size, bounds)
            require(bounds.outMimeType == media.mime && bounds.outWidth > 0 && bounds.outHeight > 0)
            val options = BitmapFactory.Options().apply {
                inSampleSize = 1
                while (maxOf(bounds.outWidth, bounds.outHeight) / inSampleSize > 2048) inSampleSize *= 2
            }
            val image = checkNotNull(BitmapFactory.decodeByteArray(data, 0, data.size, options))
            body.addView(ImageView(host).apply {
                contentDescription = media.title
                adjustViewBounds = true
                setImageBitmap(image)
            }, full, wrap)
        } else {
            val file = File.createTempFile("message-", "." + ChatMedia.formats.getValue(media.mime), host.cacheDir)
            clip = file
            file.writeBytes(data)
            val video = VideoView(host)
            player = video
            body.addView(video, full, dp(if (media.mime.startsWith("video/")) 250 else 1))
            val play = control("Play") {}
            play.isEnabled = false
            body.addView(play, full, wrap)
            video.setOnPreparedListener { if (video === player) play.isEnabled = true }
            video.setOnCompletionListener { play.text = "Play"; play.contentDescription = play.text }
            video.setOnErrorListener { _, _, _ ->
                if (video === player) {
                    notice.text = "This file cannot be played on this phone."
                    play.isEnabled = false
                }
                true
            }
            play.setOnClickListener {
                if (video.isPlaying) { video.pause(); play.text = "Play" }
                else { video.start(); play.text = "Pause" }
                play.contentDescription = play.text
            }
            video.setVideoPath(file.absolutePath)
        }
        scroll.scrollTo(0, 0)
    }

    private fun line(value: String, size: Int = 16) {
        body.addView(label(value, size).apply {
            setTextIsSelectable(true)
            setPadding(dp(6), dp(6), dp(6), dp(6))
        })
    }
    private fun button(text: String, click: () -> Unit) = body.addView(control(text, click), full, wrap)
    private fun field(name: String, value: String, limit: Int, update: (String) -> Unit) =
        EditText(host).apply {
            isSaveEnabled = false
            hint = name
            contentDescription = name
            setTextColor(style.ink)
            setHintTextColor(style.quiet)
            filters = arrayOf(InputFilter.LengthFilter(limit))
            setText(value)
            minLines = if (limit == 80) 1 else 3
            addTextChangedListener(object : android.text.TextWatcher {
                override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
                override fun afterTextChanged(s: android.text.Editable?) { update(s.toString()) }
                override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {}
            })
            body.addView(this)
        }

    private fun draw(reply: JSONObject? = null) {
        bindSharedLocation(reply)
        body.removeAllViews()
        scroll.scrollTo(0, 0)
        val current = page ?: return
        refresh.visibility = if (editing.isEmpty() && audience?.route !is Conversation.Route.Draft) View.VISIBLE else View.INVISIBLE
        back.isEnabled = true
        if (shared) folder(current) else chat(current)
    }

    private fun sender(message: JSONObject) =
        (if (message.optBoolean("agent")) "Agent · " else "") + message.getString("name")

    private fun agentAction(chat: Conversation, names: String, row: LinearLayout) {
        if (owner.profile?.ai == false || chat.route is Conversation.Route.Draft ||
            (0 until messages.length()).none { messages.getJSONObject(it).getString("text").isNotBlank() }) return
        val ticket = generation
        val action = icon("Ask agents", "@") {}.apply { visibility = View.GONE }
        row.addView(action, dp(48), dp(48))
        Thread {
            val result = runCatching {
                val list = owner.call("/api/people", JSONObject().put("op", "agents")).getJSONArray("agents")
                List(list.length()) {
                    val item = list.getJSONObject(it)
                    AgentChoice(item.getString("id"), item.getString("name"), item.getBoolean("remote"))
                }
            }
            host.runOnUiThread {
                if (!active || ticket != generation || audience != chat || row.parent !== body) return@runOnUiThread
                val status = (result.exceptionOrNull() as? HomeLink.Failure)?.status
                if (status == 401 || status == 403) return@runOnUiThread denied()
                val choices = result.getOrNull() ?: return@runOnUiThread
                if (choices.isEmpty()) return@runOnUiThread
                action.setOnClickListener { chooseAgents(chat, names, choices) }
                action.visibility = View.VISIBLE
            }
        }.start()
    }

    private fun chooseAgents(chat: Conversation, names: String, agents: List<AgentChoice>) {
        val selected = mutableSetOf<String>()
        val recipients = mutableSetOf<String>()
        refresh.visibility = View.INVISIBLE
        body.removeAllViews()
        notice.text = ""
        scroll.scrollTo(0, 0)
        fun option(title: String, id: String, ids: MutableSet<String>) {
            body.addView(CheckBox(host).apply {
                isSaveEnabled = false
                text = title
                setTextColor(style.ink)
                minHeight = dp(48)
                setOnCheckedChangeListener { _, checked -> if (checked) ids.add(id) else ids.remove(id) }
            })
        }
        button("Cancel") { draw() }
        line("Messages", 19)
        for (index in 0 until messages.length()) {
            val row = messages.getJSONObject(index)
            if (row.getString("text").isNotBlank())
                option(sender(row) + "\n" + row.getString("text"), row.getString("id"), selected)
        }
        line("Agents", 19)
        for (agent in agents) option(agent.label, agent.id, recipients)
        button("Review") {
            val selection = AgentSelection(messages, selected, agents.filter { it.id in recipients })
            if (!selection.ready) {
                notice.text = if (selection.prompt.length > 2000) "Select up to 2,000 characters."
                    else "Choose messages and agents."
                return@button
            }
            notice.text = ""
            body.removeAllViews()
            scroll.scrollTo(0, 0)
            button("Cancel") { draw() }
            line("Replies to $names", 19)
            for (agent in selection.agents) line(agent.label)
            if (selection.agents.any { it.remote }) line("Provider charges may apply.")
            line(selection.prompt)
            val packets = selection.requests(chat)
            button("Send") {
                if (audience == chat && packets.isNotEmpty()) submit(packets.first(), chat, packets.drop(1))
            }
        }
    }

    private fun chat(current: JSONObject) {
        val me = current.getJSONObject("me")
        val rows = current.getJSONArray("people")
        val people = (0 until rows.length()).associate { i ->
            val person = rows.getJSONObject(i)
            person.getString("id") to person.getString("name")
        }
        val target = audience
        val meId = me.getString("id")
        val threads = current.optJSONArray("threads") ?: JSONArray()
        val recent = (0 until threads.length()).mapNotNull { i ->
            val thread = threads.getJSONObject(i)
            val to = LocalAudience.recent(thread, people, meId) ?: return@mapNotNull null
            Conversation.recent(to, thread)?.takeIf { scope == null || it.route is Conversation.Route.Room }?.let { it to thread }
        }.toMap()
        val context = if (scope == null && target?.route is Conversation.Route.Room)
            target.roomTitle(recent[target]) ?: recent[target]?.opt("subject") as? String
                ?: messages.optJSONObject(0)?.optString("text")
        else focusTitle
        back.visibility = if (target == null) View.GONE else View.VISIBLE
        identity.text = if (target == null) listOfNotNull(me.getString("name"), context).joinToString(" · ")
            else context ?: me.getString("name")
        if (target == null) {
            selected.retainAll(people.keys)
            fun open(chat: Conversation) {
                if (chat.route !is Conversation.Route.Draft) return submit(chat.request(), chat)
                generation++
                removeCallbacks(poll)
                notice.text = ""
                audience = chat
                draft = drafts[chat].orEmpty()
                messages = JSONArray()
                draw()
                watchProfile()
            }
            if (pageIndex > 0 || current.optBoolean("more")) {
                body.addView(LinearLayout(host).apply {
                    gravity = android.view.Gravity.CENTER_VERTICAL
                    addView(label("Recent", 19), weight())
                    if (pageIndex > 0) addView(control("Newer conversations") { list(index = pageIndex - 1) }
                        .apply { asToolbarIcon("Newer conversations", "‹") }, dp(48), dp(48))
                    if (current.optBoolean("more")) addView(control("Older conversations") { list(index = pageIndex + 1) }
                        .apply { asToolbarIcon("Older conversations", "›") }, dp(48), dp(48))
                }, full, wrap)
            } else if (recent.isNotEmpty() || drafts.isNotEmpty()) line("Recent", 19)
            for (chat in drafts.keys - recent.keys) {
                button("Draft · " + chat.to.label(people) + " · " + drafts[chat].orEmpty().take(72)) { open(chat) }
            }
            for ((to, thread) in recent) {
                val unread = thread.optInt("unread")
                val name = thread.getString("name") + (to.roomTitle(thread)?.let { " · $it" } ?: "")
                val preview = drafts[to]?.let { "Draft · $it" } ?: thread.getString("text")
                val subject = (thread.opt("subject") as? String)?.takeIf { it != preview }
                val label = if (unread > 0) "$name · $unread unread" else name
                button(if (subject == null) label else "$label · $subject") { open(to) }
                body.addView(label(preview, 14).apply {
                    maxLines = 1
                    ellipsize = android.text.TextUtils.TruncateAt.END
                })
            }
            line("New chat", 19)
            if (owner.profile?.homeChat != false) button("Everyone at Home") { open(Conversation.start(LocalAudience.home, scope)) }
            val open = control("New chat") {
                LocalAudience.selected(selected, people, meId)?.let { open(Conversation.start(it, scope)) }
            }.apply { isEnabled = selected.isNotEmpty() }
            for ((id, name) in people) if (id != meId) {
                body.addView(CheckBox(host).apply {
                    isSaveEnabled = false
                    text = name
                    minHeight = dp(48)
                    setTextColor(style.ink)
                    isChecked = id in selected
                    setOnCheckedChangeListener { _, checked ->
                        if (checked) selected.add(id) else selected.remove(id)
                        open.isEnabled = selected.isNotEmpty()
                    }
                })
            }
            if (people.size > 1) body.addView(open, full, wrap)
            return
        }
        val names = target.to.label(people)
        transcript.removeAllViews()
        body.addView(transcript)
        val initial = messages
        messages = JSONArray()
        updateTranscript(initial)
        val audienceRow = LinearLayout(host).apply {
            gravity = android.view.Gravity.CENTER_VERTICAL
            addView(label(me.getString("name") + " → " + names), weight())
        }
        body.addView(audienceRow, full, wrap)
        agentAction(target, names, audienceRow)
        val file = attachment
        val send = control("Send") {
            if (file != null) submit(file.send(target, draft), target, file = file)
            else if (draft.isNotBlank()) submit(target.request(draft), target)
        }.apply {
            isActivated = true
            isEnabled = file != null || draft.isNotBlank()
        }
        val input = field("Message", draft, 2000) {
            draft = it
            send.isEnabled = file != null || it.isNotBlank()
        }.apply { minLines = 2 }
        body.addView(LinearLayout(host).apply {
            gravity = android.view.Gravity.CENTER_VERTICAL
            if (file == null) {
                toolbarButton(icon("Attach file", "+") { chooseFile(target, meId) })
            } else {
                addView(control("Remove " + file.media.title) {
                    attachment = null
                    draw()
                }.apply {
                    contentDescription = text
                    text = file.media.title + " ×"
                }, LayoutParams(wrap, dp(48)).apply { marginEnd = dp(6) })
            }
            if (scope == null && target.route !is Conversation.Route.Room && context != null) {
                toolbarButton(icon("Add context", "◎") {
                    val next = ChatChoice.adding(context, draft)
                    if (next == null) notice.text = "Message is too long."
                    else { input.setText(next); input.setSelection(next.length) }
                })
            }
            addView(send, LayoutParams(0, wrap, 1f))
        }, full, wrap)
        scroll.post { if (active && audience === target) scroll.fullScroll(View.FOCUS_DOWN) }
    }

    private fun folder(current: JSONObject) {
        val folder = current.getJSONObject("folder")
        owner.profileName?.let { line(it) }
        line("Everyone at Home", 14)
        line(folder.getString("title"), 19)
        if (!owner.edit && editing == "save") {
            line(title, 18)
            line(current.getJSONObject("note").getString("by"), 14)
            line(draft)
            button("Back") { list(folder.getString("id")) }
            return
        }
        if (editing.isNotEmpty()) {
            field("Title", title, 80) { title = it }
            if (editing != "folder") field("Note", draft, 16000) { draft = it }
            if (editing == "save") line(current.getJSONObject("note").getString("by"), 14)
            button("Save") {
                val packet = sharedWrite(current, editing, title, draft)
                if (packet == null) notice.text = "Enter a title." else submit(packet)
            }
            button("Cancel") { list(folder.getString("id")) }
            return
        }
        if (!folder.isNull("parent")) button("Up") { list(folder.getString("parent")) }
        if (owner.edit) {
            button("New folder") { editing = "folder"; draw() }
            button("New note") { editing = "note"; draw() }
        }
        val rows = current.getJSONArray("rows")
        for (i in 0 until rows.length()) {
            val row = rows.getJSONObject(i)
            val id = row.getString("id")
            val name = row.getString("title")
            when (row.getString("kind")) {
                "folder" -> button(name) { list(id) }
                "note" -> button(name) { submit(JSONObject().put("op", "open").put("id", id)) }
                "file" -> line(name)
            }
            line(row.getString("by"), 14)
        }
    }
}
