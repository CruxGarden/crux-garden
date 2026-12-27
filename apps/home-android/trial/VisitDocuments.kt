package garden.crux.home

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.webkit.ValueCallback
import java.io.OutputStream
import java.util.Base64
import java.util.concurrent.Executors
import org.json.JSONObject

/** Grant one document at a time. Never retain provider access or put a
 * path into the renderer. Writes are acknowledged one 32 KiB chunk at a time. */
internal class VisitDocuments(private val owner: Activity, private val pickerClosed: () -> Unit) {
    private val io = Executors.newSingleThreadExecutor()
    private var picker: ValueCallback<Array<Uri>>? = null
    private var save: ((Boolean) -> Unit)? = null
    private var out: OutputStream? = null
    private var remaining = 0L
    var choosing = false
        private set
    companion object {
        const val READ = 908
        const val WRITE = 909
    }

    private fun launch(intent: Intent, code: Int) {
        choosing = true
        try {
            owner.startActivityForResult(intent.addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"), code)
        } catch (_: Exception) {
            result(code, null)
        }
    }

    fun select(callback: ValueCallback<Array<Uri>>): Boolean {
        if (choosing) return false
        picker = callback
        launch(Intent(Intent.ACTION_OPEN_DOCUMENT), READ)
        return true
    }

    fun result(code: Int, result: Uri?) {
        val uri = result?.takeIf { it.scheme == "content" && !it.authority.isNullOrEmpty() &&
            it.authority?.startsWith(owner.packageName) == false }
        if (code == READ) {
            val callback = picker ?: return
            picker = null
            choosing = false
            pickerClosed()
            callback.onReceiveValue(uri?.let { arrayOf(it) })
        } else if (code == WRITE) {
            val done = save ?: return
            save = null
            choosing = false
            io.execute {
                out = uri?.let { runCatching { owner.contentResolver.openOutputStream(it, "wt") }.getOrNull() }
                done(out != null)
            }
        }
    }

    fun post(body: JSONObject, done: (Boolean) -> Unit) {
        val action = body.getString("action")
        if (action == "save-open") {
            val size = body.getLong("size")
            require(size >= 0 && !choosing && out == null)
            val name = body.getString("name").replace(Regex("[^a-zA-Z0-9_. -]"), "_")
                .take(128).trim(' ', '.').ifEmpty { "Shared file" }
            save = done
            remaining = size
            launch(Intent(Intent.ACTION_CREATE_DOCUMENT).putExtra(Intent.EXTRA_TITLE, name), WRITE)
        } else {
            io.execute {
                try {
                    val stream = checkNotNull(out)
                    when (action) {
                        "save-chunk" -> {
                            val chunk = Base64.getDecoder().decode(body.getString("chunk"))
                            require(chunk.size in 1..32768 && chunk.size <= remaining)
                            stream.write(chunk)
                            remaining -= chunk.size
                        }
                        "save-end" -> {
                            check(remaining == 0L)
                            stream.close()
                            out = null
                        }
                        else -> error("Canceled")
                    }
                    done(true)
                } catch (_: Exception) {
                    runCatching { out?.close() }
                    out = null
                    done(false)
                }
            }
        }
    }

    fun close() {
        picker?.onReceiveValue(null)
        picker = null
        save = null
        io.execute { runCatching { out?.close() } }
        io.shutdown()
    }
}
