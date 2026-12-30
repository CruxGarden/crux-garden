package garden.crux.home

import android.app.Activity
import android.text.InputFilter
import android.widget.*
import org.json.JSONObject

internal class CompanionPanel(
    host: Activity, owner: HomeLink, style: LightingStyle, close: () -> Unit,
    private val wiki: Boolean, private val visit: (String) -> Unit
) : HouseholdPanel(host, owner, style, if (wiki) "Offline Wikipedia" else "Gyro", close) {
    override val hasDialog = false
    private val body = LinearLayout(host).apply { orientation = VERTICAL }
    private val scroll = ScrollView(host).apply { addView(body) }
    private var generation = 0
    private var history: JSONObject? = null
    private var topic: JSONObject? = null
    private var results: JSONObject? = null
    private var edition = ""
    private var draft = ""

    init {
        panel.addView(notice)
        panel.addView(scroll, LayoutParams(full, 0, 1f))
        if (!wiki) refresh.text = "History"
    }

    override fun clearData() {
        refresh.isEnabled = true
        generation++
        history = null
        topic = null
        results = null
        edition = ""
        draft = ""
        notice.text = ""
        body.removeAllViews()
    }

    override fun refreshData() {
        clearData()
        if (wiki) draw() else send("list")
    }

    private fun send(op: String, vararg args: Pair<String, Any>) {
        if (!active || !refresh.isEnabled) return
        val packet = JSONObject().put("op",op)
        if (op in listOf("plan","confirm","choose","send","saveReply")) packet.put("session",history?.getString("session"))
        args.forEach { packet.put(it.first,it.second) }
        val ticket = ++generation
        notice.text = "Working…"
        refresh.isEnabled = false
        body.removeAllViews()
        Thread {
            val result = runCatching { owner.call(if (wiki) "/api/offline" else "/api/gyro",packet) }
            host.runOnUiThread {
                if (!active || ticket != generation || host.isFinishing || host.isDestroyed) return@runOnUiThread
                val reply = result.getOrNull()
                if (reply == null) {
                    val status = (result.exceptionOrNull() as? HomeLink.Failure)?.status
                    if (status == 403 || status == 401) {
                        clearData()
                        notice.text = if (wiki) "Ask the owner to share Wikipedia in Devices on Home."
                            else "Ask the owner to share Gyro in Devices on Home."
                    } else notice.text = if (wiki) "Check your connection to Home."
                        else "Check History or Library before trying again."
                    draw()
                    return@runOnUiThread
                }
                if (reply.has("destination")) {
                    visit(reply.getString("destination"))
                    return@runOnUiThread
                }
                if (reply.has("topics")) history = reply
                reply.optJSONObject("topic")?.let { topic = it; draft = "" }
                if (reply.has("hits")) { results = reply; edition = reply.optString("edition") }
                if (reply.has("message")) draft = ""
                notice.text = reply.optString("error",reply.optString("message"))
                draw(reply)
            }
        }.start()
    }

    private fun line(text: String) = body.addView(label(text).apply {
        setPadding(dp(6),dp(8),dp(6),dp(8))
        setTextIsSelectable(true)
    })
    private fun button(text: String, action: () -> Unit) = body.addView(control(text,action))
    private fun field() = EditText(host).apply {
        isSaveEnabled = false
        setTextColor(style.ink)
        setHintTextColor(style.quiet)
        hint = if (wiki) "Search Wikipedia" else "Message or Library command"
        contentDescription = hint
        filters = arrayOf(InputFilter.LengthFilter(if (wiki) 160 else 2000))
        setText(draft)
        body.addView(this)
    }

    private fun draw(reply: JSONObject = JSONObject()) {
        refresh.isEnabled = true
        body.removeAllViews()
        scroll.scrollTo(0,0)
        if (wiki) {
            reply.optJSONObject("article")?.let { article ->
                val page = article.optInt("page", 1)
                val pages = article.optInt("pages", 1)
                fun turn(to: Int) = send("article", "token" to article.getString("token"), "page" to to)
                button("Back to results") { draw() }
                line(article.getString("title"))
                if (pages > 1) line("Page $page of $pages")
                if (page > 1) button("Previous page") { turn(page - 1) }
                line(article.getString("text"))
                if (page < pages) button("Next page") { turn(page + 1) }
                return
            }
            val query = field()
            fun search() {
                draft = query.text.toString().trim()
                if (draft.isNotEmpty()) send("search","text" to draft,"edition" to edition)
            }
            button("Search") { search() }
            results?.optJSONArray("editions")?.let { books ->
                for (i in 0 until books.length()) {
                    val book = books.getJSONObject(i)
                    if (book.getString("id") == edition) line(book.getString("title"))
                    else button(book.getString("title")) { edition = book.getString("id"); search() }
                }
            }
            results?.optJSONArray("hits")?.let { hits ->
                if (hits.length() == 0) line("No articles found.")
                for (i in 0 until hits.length()) {
                    val hit = hits.getJSONObject(i)
                    button(hit.getString("title")) { send("article","token" to hit.getString("token")) }
                    line(hit.getString("detail"))
                }
            }
            return
        }
        val status = history ?: return
        if (reply.has("createdId")) {
            button("Open in Atlas") { visit(reply.getString("createdId")) }
        }
        button("New chat") { topic = null; draft = ""; notice.text = ""; draw() }
        topic?.let { chat ->
            line(chat.getString("name"))
            val turns = chat.getJSONArray("turns")
            for (i in 0 until turns.length()) {
                line(if (i % 2 == 0) "You" else "Gyro")
                line(turns.getString(i))
            }
        }
        reply.optJSONObject("review")?.let {
            line(it.getString("summary"))
            button("Confirm change") { send("confirm","token" to it.getString("token")) }
            button("Cancel") { draw() }
            return
        }
        reply.optJSONObject("choice")?.let { choice ->
            val items = choice.getJSONArray("options")
            for (i in 0 until items.length()) {
                val item = items.getJSONObject(i)
                button(item.getString("title")+" · "+item.optString("folder")) {
                    send("choose","token" to choice.getString("token"),"index" to i)
                }
            }
            button("Cancel") { draw() }
            return
        }
        if (status.has("session")) {
            val provider = status.getString("provider")
            line(provider + " · " + status.getString("model"))
            val input = field()
            val save = topic?.let { chat ->
                control("Save reply as note") {
                    send("saveReply", "topicId" to chat.getString("id"), "revision" to chat.getString("revision"))
                }.also {
                    body.addView(it, body.indexOfChild(input))
                    it.isEnabled = input.text.isEmpty()
                }
            }
            val cloud = status.optBoolean("cloud")
            val share = CheckBox(host).apply {
                isSaveEnabled = false
                text = "Send message and recent conversation to $provider. Charges may apply."
                setTextColor(style.ink)
            }
            if (cloud) body.addView(share)
            input.addTextChangedListener(object : android.text.TextWatcher {
                override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
                override fun afterTextChanged(s: android.text.Editable?) {
                    share.isChecked = false
                    save?.isEnabled = s.isNullOrEmpty()
                }
                override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {}
            })
            button("Send") {
                draft = input.text.toString().trim()
                if (cloud && !share.isChecked) notice.text = "Review cloud sharing first."
                else if (draft.isNotEmpty()) send("send","text" to draft,"share" to share.isChecked,
                    "topicId" to (topic?.getString("id") ?: ""),"revision" to (topic?.getString("revision") ?: ""))
            }
            button("Files & navigation") {
                draft = input.text.toString().trim()
                if (draft.isNotEmpty()) send("plan","text" to draft)
            }
            line("Try “Open Library” or “Create a note called Picnic: Bring apples.” You’ll review changes first.")
        } else line("Choose a model on Home to start chatting.")
        if (topic == null) {
            val entries = status.getJSONArray("topics")
            for (i in 0 until entries.length()) {
                val chat = entries.getJSONObject(i)
                button(chat.getString("name")) {
                    send("topic","topicId" to chat.getString("id"),"revision" to chat.getString("revision"))
                }
            }
        }
    }
}
