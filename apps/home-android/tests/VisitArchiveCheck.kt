package garden.crux.home

import java.nio.file.Files
import java.util.UUID
import org.json.JSONArray
import org.json.JSONObject

// Run on the host with Android Studio's layoutlib (Android org.json runtime).
fun main() {
    checkContacts()
    val root = Files.createTempDirectory("visit-history").toFile()
    val id = UUID.randomUUID().toString()
    fun request(op: String, key: String = id) = JSONObject().put("op", op).put("id", key)
    fun save(key: String = id) = request("save", key).put("name", "Our visit")
        .put("snapshot", JSONObject("""{"messages":[{"mine":true,"text":"hello"}]}"""))
    fun handle(data: JSONObject) = VisitArchive.handle(root, data)
    fun deny(data: JSONObject) = check(runCatching { handle(data) }.isFailure)
    try {
        val fixture = JSONObject(java.io.File("tools/home-runtime/portable-content.json").readText())
        val folder = root.resolve("saved-visits").also { check(it.mkdir()) }
        val fixtureGarden = fixture.getJSONObject("garden")
        val known = fixture.getJSONObject("record")
        val rootFile = folder.resolve(".garden.json")
        rootFile.writeText(fixtureGarden.toString())
        val knownId = known.getJSONObject("crux").getString("id")
        val imported = folder.resolve(knownId)
        imported.writeText(known.toString())
        val copy = handle(request("open", knownId)).second
        check(copy.length() == 4 && copy.getString("name") == "Seed exchange")
        check(copy.getJSONObject("snapshot").getJSONArray("messages").length() == 2)
        val foreign = JSONObject(known.toString())
        foreign.getJSONObject("dimension").put("sourceId", UUID.randomUUID().toString())
        imported.writeText(foreign.toString())
        deny(request("open", knownId))
        check(imported.readText() == foreign.toString())
        imported.writeText(known.toString())
        check(handle(request("delete", knownId)).first == 200)

        check(rootFile.delete())
        val entry = folder.resolve(id)
        val legacy = save().apply { remove("op"); put("saved", 1234) }
        val invalid = JSONObject(legacy.toString()).put("id", knownId)
        entry.writeText(invalid.toString())
        deny(request("list"))
        check(entry.readText() == invalid.toString() && !rootFile.exists())
        entry.writeText(legacy.toString())
        check(handle(request("open")).second.getLong("saved") == 1234L)
        val migrated = entry.readText()
        val record = JSONObject(migrated)
        val garden = JSONObject(rootFile.readText())
        check(garden.getString("id") != fixtureGarden.getString("id"))
        check(VisitGarden.archive(garden).value(record, id).getString("name") == "Our visit")
        check(record.getString("address") == "/garden/" + garden.getString("id") + "/crux/" + id)
        // Matching filenames in different pairings never share a placement.
        val other = root.resolve("paired-other")
        check(VisitArchive.handle(other, save().put("name", "Second")).first == 200)
        val second = other.resolve("saved-visits").resolve(id)
        val separate = second.readText()
        check(JSONObject(separate).getString("address") != record.getString("address"))
        second.writeText(migrated)
        entry.writeText(separate)
        deny(request("open"))
        check(runCatching { VisitArchive.handle(other, request("open")) }.isFailure)
        check(entry.readText() == separate && second.readText() == migrated)
        entry.writeText(migrated)
        check(handle(save()).first == 200 && entry.readText() == migrated)
        deny(save().put("name", "Another visit"))
        val items = handle(request("list")).second.getJSONArray("items")
        check(items.length() == 1 && !items.getJSONObject(0).has("snapshot"))
        val snapshot = handle(request("open")).second.getJSONObject("snapshot")
        check(snapshot.getJSONArray("messages").getJSONObject(0).getString("text") == "hello")
        deny(request("delete", "../$id"))
        check(handle(request("delete")).first == 200)
        deny(request("open"))
        deny(save().put("snapshot", JSONObject().put("creation", "a".repeat(65000))))
        deny(save().put("snapshot", JSONObject("""{"creation":{"kind":"script","title":"","body":""}}""")))
        val draft = JSONObject("""{"creation":{"kind":"file","title":"My draft","body":"Together"}}""")
        check(handle(save().put("snapshot", draft)).first == 200)
        val chat = UUID.randomUUID().toString()
        check(handle(save(chat)).first == 200)
        val choices = handle(request("drafts")).second.getJSONArray("items")
        check(choices.length() == 1 && choices.getJSONObject(0).getString("id") == id)
        check(!choices.getJSONObject(0).has("snapshot"))
        check(handle(request("delete", chat)).first == 200)
        check(handle(request("delete")).first == 200)
        repeat(50) { check(handle(save(UUID.randomUUID().toString())).first == 200) }
        check(handle(save()).first == 507)
    } finally { root.deleteRecursively() }
}

private fun checkContacts() {
    val row = JSONObject().put("id", "a".repeat(24)).put("address", "private-route").put("pin", "private-pin")
        .put("hosted", true).put("label", "Ash").put("ringing", false).put("suggestion", "wait")
    val index = VisitContactIndex()
    val (list, legacy) = index.decode(JSONArray().put(row).toString())
    check(legacy)
    val encoded = index.encode(list)
    fun entry(directory: String) = JSONObject(directory).getJSONArray("entries").getJSONObject(0)
    val record = entry(encoded).getJSONObject("record")
    val route = entry(encoded).getJSONObject("transport")
    check(!route.has("label") && !route.has("ringing"))
    check(record.getJSONObject("crux").getString("kind") == "visit-contact" && !record.toString().contains("private-pin") &&
        !record.toString().contains("private-route"))
    val reopened = VisitContactIndex()
    val (saved, old) = reopened.decode(encoded)
    val contact = saved.getJSONObject(0)
    check(!old && contact.getString("address") == "private-route" && contact.getString("pin") == "private-pin" &&
        contact.getString("id") == row.getString("id") && contact.getBoolean("hosted"))
    contact.put("label", "Bee").put("ringing", true)
    val renamed = entry(reopened.encode(saved)).getJSONObject("record")
    check(renamed.getJSONObject("value").getString("label") == "Bee" && renamed.getJSONObject("value").getBoolean("ringing"))
    check(renamed.getString("address") == record.getString("address") &&
        renamed.getJSONObject("dimension").getString("id") == record.getJSONObject("dimension").getString("id"))
    val empty = JSONObject(reopened.encode(JSONArray()))
    check(empty.getJSONArray("entries").length() == 0 &&
        empty.getJSONObject("garden").getString("id") == JSONObject(encoded).getJSONObject("garden").getString("id"))
    val bad = JSONObject(encoded)
    bad.getJSONArray("entries").getJSONObject(0).getJSONObject("record").put("address", "other")
    check(runCatching { reopened.decode(bad.toString()) }.isFailure)
}
