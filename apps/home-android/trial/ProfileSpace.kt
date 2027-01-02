package garden.crux.home

import java.util.UUID
import java.util.Base64
import java.io.InputStream
import java.io.ByteArrayOutputStream
import org.json.JSONArray
import org.json.JSONObject

/** A local cursor only. Never persist the invitation, selection or any draft here. */
internal enum class PhoneGuide(val title: String, val help: String) {
    ACCESS("Your access", "Home checks each action. The owner can change access in Devices. These tips work with AI off."),
    NOTE("A private note", "Write a name and a note, then choose Save. Cancel leaves your Library unchanged."),
    ATLAS("Find it again", "Atlas shows how this item connects to others. Choose Files to return."),
    AUDIENCE("Your audience", "Home checks conversation access separately. Opening a chat keeps your note private.");

    val paused get() = "later-" + name
    val optional get() = this == NOTE || this == ATLAS
    fun back(create: Boolean): PhoneGuide? = when (this) {
        ACCESS -> null
        NOTE -> ACCESS
        ATLAS -> if (create) NOTE else ACCESS
        AUDIENCE -> ATLAS
    }

    enum class Action { STAY, WRITE, MAP, HOME }
    fun advance(create: Boolean, skip: Boolean = false): Pair<String, Action> = when (this) {
        ACCESS -> (if (create) NOTE else ATLAS).name to Action.STAY
        NOTE -> ATLAS.name to if (create && !skip) Action.WRITE else Action.STAY
        ATLAS -> AUDIENCE.name to if (skip) Action.STAY else Action.MAP
        AUDIENCE -> DONE to Action.HOME
    }

    companion object {
        const val DONE = "done"
        fun current(value: String, create: Boolean) =
            entries.find { it.name == value }?.let { if (it == NOTE && !create) ATLAS else it }
        fun resume(value: String) = entries.find { it.paused == value } ?: ACCESS
        fun menu(value: String) = when {
            value == DONE -> "Replay guide"
            entries.any { it.paused == value } -> "Resume guide"
            else -> "Start guide"
        }
    }
}

/** Paired phones can update presentation only. The owner authorizes all actions. */
internal data class PhoneProfile(val id: String, val homeName: String, val light: String, val weather: String,
                                val shared: Boolean, val homeChat: Boolean, val ai: Boolean, val visits: Boolean,
                                val levels: List<Int> = List(5) { 100 },
                                val still: Boolean = false, val soft: Boolean = false,
                                val slowGyro: Boolean = false, val pearl: Boolean = false, val rareCalls: Boolean = false) {
    companion object {
        val channels = listOf("air","water","leaves","rain","wildlife")
        fun read(row: JSONObject?): PhoneProfile? {
            val id = (row?.opt("id") as? String)?.takeIf { it.isNotEmpty() } ?: return null
            val mood = row.optJSONObject("mood")
            val adult = row.opt("role") in setOf("admin", "member")
            return PhoneProfile(id, (row.opt("homeName") as? String)?.takeIf { it.isNotBlank() } ?: "Home",
                mood?.optString("light", "night") ?: "night", mood?.optString("weather", "clear") ?: "clear",
                row.opt("shared") == true, row.opt("homeChat") == true, row.opt("ai") == true,
                adult && row.opt("external") == true,
                channels.map { mood?.optInt(it, 100)?.coerceIn(0,100) ?: 100 },
                mood?.opt("still") == true, mood?.opt("soft") == true,
                mood?.opt("slowGyro") == true, mood?.opt("pearl") == true, mood?.opt("rareCalls") == true)
        }

        fun name(value: String) = value.trim().takeIf { it.length in 1..40 && it.none { c -> c.isISOControl() || c.category == CharCategory.FORMAT } }
            ?.let { JSONObject().put("op", "preferences").put("homeName", it) }

        fun mood(light: String? = null, weather: String? = null) = JSONObject().put("op", "preferences")
            .put("mood", JSONObject().put("light", light).put("weather", weather))
    }
}

internal class ChatChoice private constructor(val party: Party, val location: Location?) {
    enum class Party { AGENT, PERSON }
    enum class Location { LOCAL, REMOTE }

    val title get() = when (party) {
        Party.AGENT -> when (location) {
            Location.LOCAL -> "Local agent"
            Location.REMOTE -> "Remote agent"
            null -> "Agent"
        }
        Party.PERSON -> if (location == Location.REMOTE) "Connected people" else "Local people"
    }

    companion object {
        // Resolve the ID only on the paired Home. No commands in an item chat.
        fun scopedAgent(op: String, id: String): JSONObject? =
            if (id.isNotEmpty() && op in setOf("list", "topic", "send"))
                JSONObject().put("op", op).put("scope", id)
            else null

        fun adding(context: String, draft: String): String? =
            (draft + (if (draft.isEmpty()) "" else "\n") + context)
                .takeIf { context.isNotEmpty() && it.length <= 2000 }

        val nearby = ChatChoice(Party.PERSON, Location.LOCAL)
        val connected = ChatChoice(Party.PERSON, Location.REMOTE)
        fun agent(cloud: Boolean?) = ChatChoice(Party.AGENT,
            cloud?.let { if (it) Location.REMOTE else Location.LOCAL })
    }
}

/** No sender, grant, or profile path can be supplied by a phone. */
internal class LocalAudience private constructor(private val ids: List<String>) {
    companion object {
        val home = LocalAudience(listOf("home"))

        fun recent(thread: JSONObject, people: Map<String, String>, me: String): LocalAudience? {
            val to = thread.opt("to")
            if (to == "home") return home
            val ids = when (to) {
                is String -> setOf(to)
                is JSONArray -> (0 until to.length()).map { to.getString(it) }.toSet()
                else -> return null
            }
            return selected(ids, people, me)?.takeIf { it.matches(thread) }
        }

        fun selected(ids: Set<String>, people: Map<String, String>, me: String): LocalAudience? {
            if (ids.isEmpty() || me in ids || "home" in ids || !people.keys.containsAll(ids)) return null
            return LocalAudience(ids.sorted())
        }
    }

    override fun equals(other: Any?) = other is LocalAudience && other.ids == ids
    override fun hashCode() = ids.hashCode()

    fun label(people: Map<String, String>) =
        if (this === home) "Everyone at Home" else ids.joinToString(", ") { people.getValue(it) }

    fun request(text: String? = null, attachment: UUID? = null): JSONObject {
        val packet = JSONObject().put("op", if (text == null) "read" else "send")
        if (ids.size == 1) packet.put("to", ids.single()) else packet.put("to", JSONArray(ids))
        if (text != null) {
            require((attachment != null || text.isNotBlank()) && text.length <= 2000)
            if (attachment != null) packet.put("attachment", attachment.toString())
            packet.put("text", text).put("requestId", UUID.randomUUID().toString())
        }
        return packet
    }

    fun matches(reply: JSONObject): Boolean {
        if (ids.size == 1) return reply.opt("to") == ids.single()
        val to = reply.optJSONArray("to") ?: return false
        return to.length() == ids.size && ids.indices.all { ids[it] == to.opt(it) }
    }
}

/** A draft is local. Reuse its first request ID on retry. Only the paired Home
 * sees the Atlas ID and only on the first send, never on an existing room. */
internal data class Conversation(val to: LocalAudience, val route: Route) {
    sealed interface Route {
        object Global : Route
        data class Draft(val requestId: UUID, val scope: String?) : Route
        data class Room(val id: String) : Route
    }
    companion object {
        fun list(scope: String?, page: Int = 0) = JSONObject().put("op", "list").put("scope", scope).apply {
            if (page > 0) put("page", page)
        }

        fun recent(to: LocalAudience, thread: JSONObject): Conversation? {
            if (!thread.has("room")) return Conversation(to, Route.Global)
            val id = thread.opt("room") as? String ?: return null
            return if (id.isEmpty()) null else Conversation(to, Route.Room(id))
        }

        fun start(to: LocalAudience, scope: String?) = Conversation(to, Route.Draft(UUID.randomUUID(), scope))
    }

    fun request(text: String? = null, attachment: UUID? = null): JSONObject = to.request(text, attachment).apply {
        when (route) {
            Route.Global -> Unit
            is Route.Draft -> {
                require(text != null)
                put("start", true).put("requestId", route.requestId.toString()).put("scope", route.scope)
            }
            is Route.Room -> put("room", route.id)
        }
    }

    fun resolved(reply: JSONObject, sent: Boolean = false): Conversation? {
        if (!to.matches(reply) || reply.optJSONArray("messages") == null) return null
        val chat = recent(to, reply) ?: return null
        return when (route) {
            is Route.Draft -> chat.takeIf { sent && it.route is Route.Room }
            else -> chat.takeIf { it == this }
        }
    }

    fun roomTitle(thread: JSONObject?) = thread?.opt("scopeTitle") as? String
}

internal data class ChatMedia(val mime: String, val bytes: Int) {
    companion object {
        const val LIMIT = 16 * 1024 * 1024
        const val CHUNK = 48 * 1024
        val formats = mapOf("image/jpeg" to "jpg", "image/png" to "png", "audio/mpeg" to "mp3",
            "audio/wav" to "wav", "audio/mp4" to "m4a", "audio/webm" to "webm",
            "video/webm" to "webm", "video/mp4" to "mp4", "video/quicktime" to "mov")

        fun from(row: JSONObject) = row.optJSONObject("attachment")?.let {
            ChatMedia(it.optString("mime"), it.optInt("bytes"))
        }?.takeIf { it.valid }
    }

    val valid get() = bytes in 1..LIMIT && mime in formats
    val title get() = when (mime.substringBefore('/')) {
        "image" -> "Photo"
        "audio" -> "Audio"
        else -> "Video"
    }

    fun download(message: String, call: (JSONObject) -> JSONObject): ByteArray {
        require(valid)
        val result = ByteArray(bytes)
        var offset = 0
        while (offset < bytes) {
            val reply = call(JSONObject().put("op", "download").put("message", message).put("offset", offset))
            val count = minOf(CHUNK, bytes - offset)
            require(!reply.has("error") && reply.opt("offset") == offset + count)
            val encoded = reply.getString("data")
            require(encoded.length == 4 * ((count + 2) / 3))
            val data = Base64.getDecoder().decode(encoded)
            require(data.size == count && Base64.getEncoder().encodeToString(data) == encoded)
            data.copyInto(result, offset)
            offset += count
        }
        return result
    }
}

/** On a temporary failure retain only the destination and caption for
 * explicit Refresh. A retry cannot reopen a document or send anything. */
internal data class PendingAttachment(val me: String, val chat: Conversation, val caption: String, val index: Int) {
    fun retry(status: Int?, failure: Throwable): PendingAttachment? = takeIf {
        if (status != null) status in 500..599 || status == 408 || status == 429
        else failure is java.io.IOException
    }
}

/** A bounded copy of one selected document. No source path, URI or name is sent. */
internal class ChatUpload private constructor(val media: ChatMedia, private val data: ByteArray) {
    companion object {
        fun read(mime: String, input: InputStream, current: () -> Boolean = { true }): ChatUpload = input.use {
            require(mime in ChatMedia.formats)
            val copy = ByteArrayOutputStream()
            val buffer = ByteArray(ChatMedia.CHUNK)
            while (true) {
                check(current())
                val n = it.read(buffer)
                if (n < 0) break
                require(n > 0 && n <= ChatMedia.LIMIT - copy.size())
                copy.write(buffer, 0, n)
            }
            val media = ChatMedia(mime, copy.size())
            require(media.valid)
            ChatUpload(media, copy.toByteArray())
        }
    }

    private val id = UUID.randomUUID()
    private val requestId = UUID.randomUUID()
    private var offset = 0

    fun upload(call: (JSONObject) -> JSONObject) {
        while (offset < data.size) {
            val end = minOf(offset + ChatMedia.CHUNK, data.size)
            val packet = JSONObject().put("op", "upload").put("upload", id.toString())
                .put("mime", media.mime).put("bytes", data.size).put("offset", offset)
                .put("data", Base64.getEncoder().encodeToString(data.copyOfRange(offset, end)))
            val receipt = call(packet)
            require(!receipt.has("error") && receipt.opt("offset") == end)
            offset = end
        }
    }

    fun send(chat: Conversation, caption: String) = chat.request(caption, id).apply {
        if (chat.route !is Conversation.Route.Draft) put("requestId", requestId.toString())
    }
}

internal data class AgentChoice(val id: String, val name: String, val remote: Boolean) {
    val label get() = name + if (remote) " · Remote" else " · Local"
}

/** Freeze the displayed order before asking anyone. No agent answer can become
 * an input to another agent unless the user selects it in a later review. */
internal class AgentSelection(lines: JSONArray, selected: Set<String>, val agents: List<AgentChoice>) {
    private val chosen = (0 until lines.length()).map { lines.getJSONObject(it) }
        .filter { it.getString("id") in selected }
    val prompt = chosen.joinToString("\n\n") { it.getString("text") }
    val ready = agents.isNotEmpty() && chosen.isNotEmpty() && chosen.size == selected.size &&
        chosen.none { it.getString("text").isBlank() } && prompt.length <= 2000

    fun requests(chat: Conversation): List<JSONObject> {
        if (!ready || chat.route is Conversation.Route.Draft) return emptyList()
        return agents.map { agent ->
            chat.request().put("op", "ask").put("agent", agent.id)
                .put("messageIds", JSONArray(chosen.map { it.getString("id") }))
                .put("confirm", true).put("requestId", UUID.randomUUID().toString())
        }
    }
}

/** New drafts and Shared editors only check access. Never read another
 * conversation, change a read position, or replace an unsaved note. */
internal data class ProfilePoll(val me: String?, val target: Conversation?, val generation: Int,
                                val scope: String? = null, val page: Int = 0, val folder: String? = null) {
    enum class Action { CLEAR, KEEP, UPDATE }

    val path get() = if (folder == null) "/api/people" else "/api/shared"
    private val draft get() = target?.route is Conversation.Route.Draft

    fun packet() = when {
        folder != null -> JSONObject().put("op", "list").put("id", folder)
        target == null || draft -> Conversation.list(scope, page)
        else -> target.request()
    }

    fun action(status: Int?, reply: JSONObject?): Action = when {
        status == 401 || status == 403 -> Action.CLEAR
        reply == null || reply.has("error") -> Action.KEEP
        folder != null -> if (reply.optJSONObject("folder")?.opt("id") == folder) Action.KEEP else Action.CLEAR
        target != null && !draft -> if (target.resolved(reply) == null) Action.CLEAR else Action.UPDATE
        me == null || reply.optJSONObject("me")?.opt("id") != me || reply.optJSONArray("people") == null -> Action.CLEAR
        draft -> Action.KEEP
        else -> Action.UPDATE
    }
}

/** Reuse only a contiguous suffix of the current immutable message window. */
internal data class MessageWindow(val removed: Int, val kept: Int) {
    companion object {
        fun between(previous: JSONArray, next: JSONArray): MessageWindow {
            val first = next.optJSONObject(0)?.optString("id")
            val start = (0 until previous.length()).firstOrNull {
                previous.getJSONObject(it).getString("id") == first
            } ?: return MessageWindow(previous.length(), 0)
            val kept = previous.length() - start
            if (kept > next.length() || (0 until kept).any {
                previous.getJSONObject(start + it).getString("id") != next.getJSONObject(it).getString("id")
            }) return MessageWindow(previous.length(), 0)
            return MessageWindow(start, kept)
        }
    }
}

// A poll can refresh the authenticated panel header without replacing the
// editor. Never leave an unsaved edit to open a different panel.
internal fun sharedPanelReply(reply: JSONObject?, folder: String?, editing: String, writable: Boolean): JSONObject? =
    reply?.takeIf {
        (editing.isEmpty() || !writable && editing == "save") &&
            !folder.isNullOrEmpty() && it.optJSONObject("folder")?.opt("id") == folder &&
            !it.has("error") && it.opt("revision") is String && it.optJSONArray("rows") != null
    }

internal fun sharedWrite(page: JSONObject, op: String, title: String, text: String): JSONObject? {
    if (op !in setOf("note", "folder", "save") || title.isBlank() || title.length > 80 || text.length > 16000)
        return null
    val target = page.optJSONObject(if (op == "save") "note" else "folder") ?: return null
    val packet = JSONObject().put("op", op).put("id", target.getString("id"))
        .put("revision", page.getString("revision")).put("title", title)
    if (op != "folder") packet.put("text", text)
    return packet
}
