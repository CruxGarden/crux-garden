package garden.crux.home

import java.nio.file.Files
import java.util.UUID
import org.json.JSONObject

// Run on the host with Android Studio's layoutlib (Android org.json runtime).
fun main() {
    val root = Files.createTempDirectory("visit-history").toFile()
    val id = UUID.randomUUID().toString()
    fun request(op: String, key: String = id) = JSONObject().put("op", op).put("id", key)
    fun save(key: String = id) = request("save", key).put("name", "Our visit")
        .put("snapshot", JSONObject("""{"messages":[{"mine":true,"text":"hello"}]}"""))
    fun handle(data: JSONObject) = VisitArchive.handle(root, data)
    fun deny(data: JSONObject) = check(runCatching { handle(data) }.isFailure)
    try {
        check(handle(save()).first == 200)
        check(handle(save()).first == 200)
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
