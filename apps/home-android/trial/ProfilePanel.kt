package garden.crux.home

import android.app.Activity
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
    private val poll = Runnable { observeChat() }
    private var generation = 0
    private var page: JSONObject? = null
    private var pageIndex = 0
    private val selected = mutableSetOf<String>()
    private var audience: Conversation? = null
    private val drafts = mutableMapOf<Conversation, String>()
    private var messages = JSONArray()
    private var editing = ""
    private var title = ""
    private var draft = ""

    init {
        if (!shared) panel.addView(LinearLayout(host).apply {
            addView(control("Agent", agent), weight())
            addView(control(ChatChoice.connected.title, connected), weight())
        })
        panel.addView(notice)
        panel.addView(scroll, LayoutParams(full, 0, 1f))
    }

    override fun clearData() {
        drafts.clear()
        resetPage()
    }

    private fun resetPage() {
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

    private fun visibleChat(): ConversationRead? {
        if (!active || shared || audience?.route is Conversation.Route.Draft || !refresh.isEnabled || !hasWindowFocus() || !isShown ||
            host.isFinishing || host.isDestroyed) return null
        val me = page?.optJSONObject("me")?.opt("id") as? String ?: return null
        return ConversationRead(me, audience, generation, scope, pageIndex)
    }

    private fun watchChat() {
        removeCallbacks(poll)
        if (visibleChat() != null) postDelayed(poll, 5_000)
    }

    private fun denied() {
        clearData()
        notice.text = if (shared) "Ask Home for Shared access." else "Ask Home for local chat access."
    }

    private fun observeChat() {
        val read = visibleChat() ?: return
        Thread {
            val result = runCatching { owner.call("/api/people", read.packet()) }
            host.runOnUiThread {
                if (visibleChat() != read) return@runOnUiThread
                val status = (result.exceptionOrNull() as? HomeLink.Failure)?.status
                if (status == 401 || status == 403) return@runOnUiThread denied()
                try {
                    val reply = result.getOrNull() ?: return@runOnUiThread
                    if (reply.has("error")) return@runOnUiThread
                    if (!read.accepts(reply)) return@runOnUiThread denied()
                    if (read.target != null) {
                        updateTranscript(reply.getJSONArray("messages"))
                    } else if (page.toString() != reply.toString()) {
                        val y = scroll.scrollY
                        page = reply
                        draw()
                        scroll.post { if (visibleChat() == read) scroll.scrollTo(0, y) }
                    }
                } catch (_: org.json.JSONException) {
                    denied()
                } finally {
                    watchChat()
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
                addView(label(message.getString("text")).apply { setTextIsSelectable(true) })
            })
        }
        messages = next
        val ticket = generation
        scroll.post {
            if (active && ticket == generation) scroll.scrollTo(0, if (pinned) body.height else maxOf(0, y - offset))
        }
    }

    override fun refreshData() {
        val target = audience
        if (target == null) list(page?.optJSONObject("folder")?.getString("id"))
        else if (target.route !is Conversation.Route.Draft) submit(target.request(), target)
    }

    private fun list(id: String? = null, index: Int = pageIndex) =
        submit(Conversation.list(scope, index).put("id", id))

    private fun submit(packet: JSONObject, target: Conversation? = null,
                       remaining: List<JSONObject> = emptyList()) {
        if (!active || !refresh.isEnabled) return
        val ticket = ++generation
        removeCallbacks(poll)
        refresh.isEnabled = false
        body.removeAllViews()
        notice.text = "Working…"
        Thread {
            val result = runCatching { owner.call(if (shared) "/api/shared" else "/api/people", packet) }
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
                try { draw(); watchChat() } catch (_: org.json.JSONException) {
                    clearData()
                    notice.text = "Check Home and refresh."
                }
            }
        }.start()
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

    private fun draw() {
        body.removeAllViews()
        scroll.scrollTo(0, 0)
        val current = page ?: return
        refresh.visibility = if (editing.isEmpty() && audience?.route !is Conversation.Route.Draft) View.VISIBLE else View.INVISIBLE
        if (shared) folder(current) else chat(current)
    }

    private fun sender(message: JSONObject) =
        (if (message.optBoolean("agent")) "Agent · " else "") + message.getString("name")

    private fun agentAction(chat: Conversation, names: String) {
        if (chat.route is Conversation.Route.Draft || messages.length() == 0) return
        val ticket = generation
        val action = control("Ask agents") {}.apply { visibility = View.GONE }
        body.addView(action)
        Thread {
            val choices = runCatching {
                val list = owner.call("/api/people", JSONObject().put("op", "agents")).getJSONArray("agents")
                List(list.length()) {
                    val item = list.getJSONObject(it)
                    AgentChoice(item.getString("id"), item.getString("name"), item.getBoolean("remote"))
                }
            }.getOrNull() ?: return@Thread
            host.runOnUiThread {
                if (choices.isEmpty() || !active || ticket != generation || audience != chat || action.parent !== body)
                    return@runOnUiThread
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
        line(me.getString("name"))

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
        context?.let { line(it, 14) }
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
            button("Everyone at Home") { open(Conversation.start(LocalAudience.home, scope)) }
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
        button("Conversations") { list() }
        val names = target.to.label(people)
        transcript.removeAllViews()
        body.addView(transcript)
        val initial = messages
        messages = JSONArray()
        updateTranscript(initial)
        agentAction(target, names)
        line(me.getString("name") + " → " + names)
        val input = field("Message", draft, 2000) { draft = it }
        if (scope == null && target.route !is Conversation.Route.Room && context != null) {
            button("Add context") {
                val next = ChatChoice.adding(context, draft)
                if (next == null) notice.text = "Message is too long."
                else { input.setText(next); input.setSelection(next.length) }
            }
        }
        button("Send") { if (draft.isNotBlank()) submit(target.request(draft), target) }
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
