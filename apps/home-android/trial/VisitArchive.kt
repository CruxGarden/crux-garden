package garden.crux.home

import java.io.File
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.util.concurrent.Executors
import org.json.JSONArray
import org.json.JSONObject

// Device-local counterparts of the portable private graph. Credentials,
// routes and pairing identifiers are never fields on a placement.
internal class VisitGarden private constructor(val id: String, private val title: String, private val kind: String) {
    companion object {
        val key = Regex("[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")
        fun uuid() = java.util.UUID.randomUUID().toString()
        fun archive(row: JSONObject? = null) = garden("Saved visits", "saved-visit", row)
        fun under(visit: String, kind: String) = VisitGarden(visit, "", kind)
        fun contacts(row: JSONObject? = null) = garden("Contacts", "visit-contact", row)
        private fun garden(title: String, kind: String, row: JSONObject?): VisitGarden {
            if (row == null) return VisitGarden(uuid(), title, kind)
            require(row.length() == 5 && row.opt("title") == title)
            return VisitGarden(nodeId(row, "garden"), title, kind)
        }
        private fun nodeId(row: JSONObject, kind: String): String {
            val id = row.get("id") as String
            require(key.matches(id) && row.opt("kind") == kind &&
                row.opt("visibility") == "private" && row.opt("discoverable") == false)
            return id
        }
        private fun node(id: String, kind: String) = JSONObject().put("id", id).put("kind", kind)
            .put("visibility", "private").put("discoverable", false)
    }

    fun root() = node(id, "garden").put("title", title)
    private fun address(child: String) = "/garden/$id/crux/$child"

    fun record(child: String, value: JSONObject, edge: String = uuid()): JSONObject {
        require(key.matches(child) && key.matches(edge) && child != id && edge != id && edge != child)
        val placement = JSONObject().put("id", edge).put("sourceId", id).put("targetId", child)
            .put("type", "garden").put("kind", "private-content")
        return JSONObject().put("crux", node(child, kind)).put("dimension", placement)
            .put("address", address(child)).put("value", value)
    }

    fun value(record: JSONObject, child: String): JSONObject {
        val crux = record.getJSONObject("crux")
        val edge = record.getJSONObject("dimension")
        val edgeId = edge.get("id") as String
        require(record.length() == 4 && record.opt("address") == address(child) &&
            crux.length() == 4 && nodeId(crux, kind) == child && child != id &&
            edge.length() == 5 && key.matches(edgeId) && edgeId != id && edgeId != child &&
            edge.opt("sourceId") == id && edge.opt("targetId") == child &&
            edge.opt("type") == "garden" && edge.opt("kind") == "private-content")
        return record.getJSONObject("value")
    }
}

// Only serialized inside the existing encrypted contact directory. The
// transport entry keeps its original key alias. A rename keeps both UUIDs.
internal class VisitContactIndex {
    private var garden = VisitGarden.contacts()
    private var slots = mapOf<String, Pair<String, String>>()

    fun decode(text: String): Pair<JSONArray, Boolean> {
        if (text.startsWith("[")) {
            val list = JSONArray(text)
            require(list.length() <= 16)
            for (i in 0 until list.length()) {
                val row = list.getJSONObject(i)
                require(row.length() == 7 && row.opt("suggestion") in listOf("wait", "call") &&
                    row.opt("id") is String && row.opt("address") is String && row.opt("pin") is String &&
                    row.opt("hosted") is Boolean && row.opt("label") is String && row.opt("ringing") is Boolean)
            }
            garden = VisitGarden.contacts()
            slots = emptyMap()
            return list to true
        }
        val directory = JSONObject(text)
        val root = VisitGarden.contacts(directory.getJSONObject("garden"))
        val entries = directory.getJSONArray("entries")
        require(directory.length() == 2 && entries.length() <= 16)
        val placements = mutableMapOf<String, Pair<String, String>>()
        val ids = mutableSetOf(root.id)
        val list = JSONArray()
        for (i in 0 until entries.length()) {
            val entry = entries.getJSONObject(i)
            val route = entry.getJSONObject("transport")
            val record = entry.getJSONObject("record")
            val child = record.getJSONObject("crux").get("id") as String
            val value = root.value(record, child)
            val edge = record.getJSONObject("dimension").get("id") as String
            require(entry.length() == 2 && route.length() == 4 && value.length() == 2 &&
                route.opt("pin") is String && route.opt("address") is String && route.opt("hosted") is Boolean &&
                ids.add(child) && ids.add(edge) && placements.put(route.get("id") as String, child to edge) == null)
            list.put(route.put("label", value.get("label") as String).put("ringing", value.get("ringing") as Boolean))
        }
        garden = root
        slots = placements
        return list to false
    }

    fun encode(rows: JSONArray): String {
        require(rows.length() <= 16)
        val entries = JSONArray()
        val placements = mutableMapOf<String, Pair<String, String>>()
        for (i in 0 until rows.length()) {
            val row = rows.getJSONObject(i)
            val id = row.get("id") as String
            val slot = slots[id] ?: (VisitGarden.uuid() to VisitGarden.uuid())
            require(placements.put(id, slot) == null)
            val route = JSONObject().put("id", id).put("address", row.get("address") as String)
                .put("pin", row.get("pin") as String).put("hosted", row.get("hosted") as Boolean)
            val value = JSONObject().put("label", row.get("label") as String).put("ringing", row.get("ringing") as Boolean)
            entries.put(JSONObject().put("record", garden.record(slot.first, value, slot.second)).put("transport", route))
        }
        slots = placements
        return JSONObject().put("garden", garden.root()).put("entries", entries).toString()
    }
}

/** Snapshots are private to this installation. No network action or peer
 * frame dispatches here. Only the isolated VisitPage can request a copy. */
internal object VisitArchive {
    private val worker = Executors.newSingleThreadExecutor()
    private val key = VisitGarden.key

    fun post(folder: File, request: JSONObject, answer: (Int, JSONObject) -> Unit) {
        worker.execute {
            val result = runCatching { handle(folder, request) }.getOrElse { 409 to JSONObject() }
            answer(result.first, result.second)
        }
    }

    // The reviewed payload still fits 64 KB. The private envelope can carry
    // 200 messages, 200 participants, their placements and 200 sender Gates.
    private const val MAX_RECORD = 384 * 1024
    private val alias = Regex("[a-zA-Z0-9][a-zA-Z0-9 _-]{0,23}")
    private fun valid(value: JSONObject): Boolean {
        if (value.length() != 1) return false
        val lines = value.optJSONArray("messages")
        if (lines != null) return lines.length() in 1..200 && (0 until lines.length()).all {
            val line = lines.getJSONObject(it)
            val name = line.opt("alias")
            val time = line.opt("at")
            line.length() == 2 + listOfNotNull(name, time).size && line.opt("mine") is Boolean &&
                (line.get("text") as String).length in 1..2000 &&
                (name == null || name is String && name == name.trim() && alias.matches(name)) &&
                (time == null || (time is Long || time is Int) && (time as Number).toLong() in 0..8640000000000000L)
        }
        val draft = value.getJSONObject("creation")
        if ((draft.get("title") as String).length > 120 || (draft.get("body") as String).length > 12000)
            return false
        return when (draft.get("kind")) {
            "music" -> draft.length() == 4 && draft.get("voice") in listOf("soft", "pluck", "bell")
            "app", "art", "file", "quiz", "website" -> draft.length() == 3
            else -> false
        }
    }

    // A speaker is local to this reviewed visit. Never look up an identity
    // from contacts, the active pairing or another saved conversation.
    private fun graph(visit: String, snapshot: JSONObject): JSONObject {
        val draft = snapshot.optJSONObject("creation")
        if (draft != null) return JSONObject().put("creation",
            VisitGarden.under(visit, "visit-creation").record(VisitGarden.uuid(), draft))
        val people = VisitGarden.under(visit, "visit-participant")
        val messages = VisitGarden.under(visit, "visit-message")
        val participants = JSONArray()
        val entries = JSONArray()
        val senders = JSONArray()
        val speakers = mutableMapOf<Pair<Boolean, String?>, String>()
        val lines = snapshot.getJSONArray("messages")
        for (i in 0 until lines.length()) {
            val line = lines.getJSONObject(i)
            val mine = line.getBoolean("mine")
            val name = line.opt("alias") as String?
            val speaker = speakers.getOrPut(mine to name) {
                val id = VisitGarden.uuid()
                participants.put(people.record(id, JSONObject().put("mine", mine).put("alias", name)))
                id
            }
            val id = VisitGarden.uuid()
            entries.put(messages.record(id, JSONObject().put("text", line.getString("text")).put("at", line.opt("at"))))
            senders.put(JSONObject().put("id", VisitGarden.uuid()).put("sourceId", id)
                .put("targetId", speaker).put("type", "gate").put("kind", "sender"))
        }
        return JSONObject().put("participants", participants).put("messages", entries).put("senders", senders)
    }

    private fun project(visit: String, graph: JSONObject, ids: MutableSet<String>): JSONObject {
        fun child(record: JSONObject, kind: String): Pair<String, JSONObject> {
            val id = record.getJSONObject("crux").get("id") as String
            val value = VisitGarden.under(visit, kind).value(record, id)
            require(ids.add(id) && ids.add(record.getJSONObject("dimension").getString("id")))
            return id to value
        }
        graph.optJSONObject("creation")?.let {
            require(graph.length() == 1)
            return JSONObject().put("creation", child(it, "visit-creation").second)
        }
        val participants = graph.getJSONArray("participants")
        val messages = graph.getJSONArray("messages")
        val senders = graph.getJSONArray("senders")
        require(graph.length() == 3 && messages.length() in 1..200 && senders.length() == messages.length() &&
            participants.length() in 1..messages.length())
        val speakers = mutableMapOf<String, JSONObject>()
        for (i in 0 until participants.length()) {
            val (id, speaker) = child(participants.getJSONObject(i), "visit-participant")
            require(speaker.length() == (if (speaker.has("alias")) 2 else 1) && speaker.get("mine") is Boolean)
            speakers[id] = speaker
        }
        val sources = mutableMapOf<String, String>()
        for (i in 0 until senders.length()) {
            val edge = senders.getJSONObject(i)
            val id = edge.get("id") as String
            val source = edge.get("sourceId") as String
            val target = edge.get("targetId") as String
            require(edge.length() == 5 && edge.opt("type") == "gate" && edge.opt("kind") == "sender" &&
                key.matches(id) && ids.add(id) && target in speakers && sources.put(source, target) == null)
        }
        require(sources.values.toSet() == speakers.keys)
        val lines = JSONArray()
        for (i in 0 until messages.length()) {
            val (id, value) = child(messages.getJSONObject(i), "visit-message")
            val speaker = speakers.getValue(sources.getValue(id))
            require(value.length() == (if (value.has("at")) 2 else 1))
            lines.put(JSONObject().put("mine", speaker.get("mine")).put("text", value.get("text"))
                .put("alias", speaker.opt("alias")).put("at", value.opt("at")))
        }
        return JSONObject().put("messages", lines)
    }

    // JSON member order can change on projection, including after migration.
    private fun same(left: JSONObject, right: JSONObject): Boolean {
        fun equal(a: JSONObject, b: JSONObject) =
            a.length() == b.length() && a.keys().asSequence().all { a.get(it.toString()) == b.opt(it.toString()) }
        val a = left.optJSONArray("messages")
        val b = right.optJSONArray("messages")
        if (a == null || b == null) return a == b && equal(left.getJSONObject("creation"), right.getJSONObject("creation"))
        return a.length() == b.length() && (0 until a.length()).all { equal(a.getJSONObject(it), b.getJSONObject(it)) }
    }

    private fun write(file: File, record: JSONObject) {
        val bytes = record.toString().toByteArray()
        require(bytes.size <= MAX_RECORD)
        val pending = File(file.parentFile, ".pending")
        try {
            pending.outputStream().use { it.write(bytes); it.fd.sync() }
            Files.move(pending.toPath(), file.toPath(), StandardCopyOption.ATOMIC_MOVE)
        } finally { pending.delete() }
    }

    @Synchronized
    internal fun handle(folder: File, request: JSONObject): Pair<Int, JSONObject> {
        val archive = File(folder, "saved-visits")
        check(archive.isDirectory || archive.mkdirs())
        val op = request.getString("op")
        fun files() = checkNotNull(archive.listFiles()).filter { key.matches(it.name) }
        val root = File(archive, ".garden.json")
        val garden by lazy {
            if (root.exists()) {
                require(root.length() in 1..1024L)
                VisitGarden.archive(JSONObject(root.readText()))
            } else VisitGarden.archive().also { write(root, it.root()) }
        }
        fun read(file: File): JSONObject {
            require(file.length() in 1..MAX_RECORD.toLong())
            val record = JSONObject(file.readText())
            val legacy = record.has("id")
            val value = if (legacy) {
                require(file.length() <= 64000 && record.remove("id") == file.name)
                record
            } else {
                // A missing or foreign root is not permission to reparent a record.
                require(root.exists())
                garden.value(record, file.name)
            }
            val name = value.get("name") as String
            val saved = value.get("saved")
            require(value.length() == 3 && name.isNotBlank() && name.length <= 80 &&
                (saved is Long || saved is Int) && (saved as Number).toLong() >= 0)
            val stored = value.getJSONObject("snapshot")
            val migrate = stored.length() == 1 && (stored.has("messages") || stored.optJSONObject("creation")?.has("kind") == true)
            val snapshot = if (migrate) {
                require(file.length() <= 65536)
                stored
            } else {
                require(!legacy)
                project(file.name, stored, mutableSetOf(file.name, garden.id, record.getJSONObject("dimension").getString("id")))
            }
            require(valid(snapshot))
            val item = value.put("id", file.name).put("snapshot", snapshot)
            require(item.toString().toByteArray().size <= 64000)
            if (migrate) {
                val edge = if (legacy) VisitGarden.uuid() else record.getJSONObject("dimension").getString("id")
                val upgraded = JSONObject().put("name", name).put("saved", saved).put("snapshot", graph(file.name, snapshot))
                write(file, garden.record(file.name, upgraded, edge))
            }
            return item
        }
        if (op == "list" || op == "drafts") {
            val entries = JSONArray()
            for (file in files()) {
                val item = read(file)
                val snapshot = item.remove("snapshot") as JSONObject
                if (op == "list" || snapshot.has("creation")) entries.put(item)
            }
            return 200 to JSONObject().put("items", entries)
        }
        val id = request.getString("id")
        require(key.matches(id))
        val target = File(archive, id)
        when (op) {
            "open" -> return 200 to read(target)
            "delete" -> check(target.delete())
            "save" -> {
                val name = request.get("name") as String
                require(name.isNotBlank() && name.length <= 80)
                val snapshot = request.getJSONObject("snapshot")
                require(valid(snapshot))
                // A lost reply may retry exactly the reviewed copy, never overwrite it.
                if (target.exists()) {
                    val saved = read(target)
                    require(saved.getString("name") == name && same(saved.getJSONObject("snapshot"), snapshot))
                    return 200 to JSONObject()
                }
                val value = JSONObject().put("id", id).put("name", name)
                    .put("saved", System.currentTimeMillis()).put("snapshot", snapshot)
                require(value.toString().toByteArray().size <= 64000)
                if (files().size >= 50) return 507 to JSONObject()
                value.remove("id")
                value.put("snapshot", graph(id, snapshot))
                write(target, garden.record(id, value))
            }
            else -> error("Invalid operation")
        }
        return 200 to JSONObject()
    }
}
