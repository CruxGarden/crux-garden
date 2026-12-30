package garden.crux.home

import android.content.ContentResolver
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import org.json.JSONArray
import org.json.JSONObject

/** Keep the destination from the instant the picker was opened. Never persist access. */
internal class PhoneImport(val home: HomeLink, val folder: String, val title: String, val revision: String) {
    companion object {
        const val REQUEST = 913
        const val LIMIT = 4L * 1024 * 1024 * 1024
        fun picker() = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "*/*"
            putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
        }
        fun selection(result: Intent?): List<Uri> {
            val clips = result?.clipData ?: return listOfNotNull(result?.data)
            if (clips.itemCount > 500) return emptyList()
            return List(clips.itemCount) { clips.getItemAt(it).uri ?: return emptyList() }
        }
    }

    private data class Document(val uri: Uri, val name: String, val size: Long)

    /** A provider may be remote. Only read selected streams, on the exchange thread. */
    fun send(resolver: ContentResolver, selected: List<Uri>): String {
        val files = JSONArray()
        val names = mutableSetOf<String>()
        var total = 0L
        val documents = selected.map { uri ->
            require(uri.scheme == ContentResolver.SCHEME_CONTENT)
            val fields = arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE)
            val doc = resolver.query(uri, fields, null, null, null)!!.use {
                require(it.moveToFirst())
                val idx = it.getColumnIndexOrThrow(OpenableColumns.SIZE)
                if (it.isNull(idx)) return "Save the file to your phone first so its size is available."
                Document(uri, it.getString(it.getColumnIndexOrThrow(OpenableColumns.DISPLAY_NAME)), it.getLong(idx))
            }
            if (doc.name.isBlank() || doc.name.startsWith('.') || !names.add(doc.name.lowercase()) ||
                doc.name.any { it in "/\\:" || it.isISOControl() }) return "Choose files with unique, visible names."
            if (doc.size !in 0..(LIMIT - total)) return "Choose up to 4 GB of files with known sizes."
            total += doc.size
            files.put(JSONObject().put("path", doc.name).put("size", doc.size))
            doc
        }
        val header = (JSONObject().put("id", folder).put("revision", revision)
            .put("files", files).toString() + "\n").toByteArray()
        if (header.size > 65536) return "Select fewer files."
        val connection = home.open("/api/drop")
        try {
            connection.requestMethod = "POST"
            connection.doOutput = true
            connection.readTimeout = 900000
            connection.setRequestProperty("Content-Type", "application/octet-stream")
            connection.setFixedLengthStreamingMode(total + header.size)
            connection.outputStream.buffered(65536).use { output ->
                output.write(header)
                val buffer = ByteArray(65536)
                for (doc in documents) resolver.openInputStream(doc.uri)!!.use { source ->
                    var left = doc.size
                    while (left > 0) {
                        val n = source.read(buffer, 0, minOf(buffer.size.toLong(), left).toInt())
                        check(n > 0)
                        output.write(buffer, 0, n)
                        left -= n
                    }
                    check(source.read() == -1)
                }
            }
            return when (connection.responseCode) {
                201 -> "Imported into " + title
                403 -> "Ask the owner to enable imports in Devices on Home."
                409 -> "The folder changed. Check it before trying again."
                413 -> "Select fewer files, up to 4 GB."
                507 -> "Home needs more space."
                else -> "Check the file names and folder before trying again."
            }
        } finally {
            connection.disconnect()
        }
    }
}
