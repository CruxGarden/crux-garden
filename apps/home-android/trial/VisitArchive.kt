package garden.crux.home

import java.io.File
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.util.concurrent.Executors
import org.json.JSONArray
import org.json.JSONObject

/** Snapshots are private to this installation. No network action or peer
 * frame dispatches here. Only the isolated VisitPage can request a copy. */
internal object VisitArchive {
    private val worker = Executors.newSingleThreadExecutor()
    private val key = Regex("[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")

    fun post(folder: File, request: JSONObject, answer: (Int, JSONObject) -> Unit) {
        worker.execute {
            val result = runCatching { handle(folder, request) }.getOrElse { 409 to JSONObject() }
            answer(result.first, result.second)
        }
    }

    private fun valid(value: JSONObject): Boolean {
        if (value.length() != 1) return false
        val lines = value.optJSONArray("messages")
        if (lines != null) return lines.length() in 1..200 && (0 until lines.length()).all {
            val line = lines.getJSONObject(it)
            line.length() == 2 && line.opt("mine") is Boolean &&
                (line.get("text") as String).length in 1..2000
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

    internal fun handle(folder: File, request: JSONObject): Pair<Int, JSONObject> {
        val archive = File(folder, "saved-visits")
        check(archive.isDirectory || archive.mkdirs())
        val op = request.getString("op")
        fun files() = checkNotNull(archive.listFiles()).filter { key.matches(it.name) }
        fun read(file: File): JSONObject {
            require(file.length() in 1..64000L)
            return JSONObject(file.readText()).also { require(it.getString("id") == file.name) }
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
                    require(saved.getString("name") == name && saved.getJSONObject("snapshot").toString() == snapshot.toString())
                    return 200 to JSONObject()
                }
                val data = JSONObject().put("id", id).put("name", name)
                    .put("saved", System.currentTimeMillis()).put("snapshot", snapshot).toString().toByteArray()
                require(data.size <= 64000)
                if (files().size >= 50) return 507 to JSONObject()
                val pending = File(archive, ".pending")
                try {
                    pending.outputStream().use { it.write(data); it.fd.sync() }
                    Files.move(pending.toPath(), target.toPath(), StandardCopyOption.ATOMIC_MOVE)
                } finally { pending.delete() }
            }
            else -> error("Invalid operation")
        }
        return 200 to JSONObject()
    }
}
