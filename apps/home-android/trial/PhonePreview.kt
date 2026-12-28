package garden.crux.home

import android.app.Activity
import android.app.AlertDialog
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.ScrollView
import android.widget.TextView
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.util.Base64
import org.json.JSONObject

/** Dedicated, bounded, memory-only reader. A preview contains text or one
 * still image, never a URL to load, an actionable document or a media stream. */
internal sealed class PreviewData {
    class Text(val value: String, val truncated: Boolean) : PreviewData()
    class Image(val bitmap: Bitmap) : PreviewData()

    companion object {
        const val LIMIT = 2 * 1024 * 1024

        fun read(input: InputStream): JSONObject = input.use {
            val bytes = ByteArrayOutputStream()
            val part = ByteArray(16384)
            while (true) {
                val count = it.read(part)
                if (count < 0) break
                require(count > 0 && bytes.size() + count <= LIMIT)
                bytes.write(part, 0, count)
            }
            JSONObject(bytes.toByteArray().decodeToString(throwOnInvalidSequence = true))
        }

        fun decode(value: JSONObject): PreviewData? {
            if (value.length() == 0) return null
            if (value.has("text")) {
                require(value.length() == 2)
                val text = value.get("text") as String
                require(text.length <= 4096)
                return Text(text, value.get("truncated") as Boolean)
            }
            require(value.length() == 3)
            val width = value.get("pixelWidth") as Int
            val height = value.get("pixelHeight") as Int
            require(width in 1..4096 && height in 1..4096 && width * height <= 4194304)
            val data = value.get("image") as String
            val type = when (data.substringBefore(',')) {
                "data:image/png;base64" -> "image/png"
                "data:image/jpeg;base64" -> "image/jpeg"
                else -> error("Unsupported image")
            }
            val raw = Base64.getDecoder().decode(data.substringAfter(','))
            require(raw.size <= 128 * 1024)
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeByteArray(raw, 0, raw.size, bounds)
            require(bounds.outWidth == width && bounds.outHeight == height && bounds.outMimeType == type)
            return Image(checkNotNull(BitmapFactory.decodeByteArray(raw, 0, raw.size)))
        }
    }
}

/** Recheck the specific capability every ten seconds. Stop displaying after
 * fifteen seconds without confirmation, even when the network is stalled. */
internal class PhonePreview(private val owner: Activity, private val style: LightingStyle,
    private val link: HomeLink, private val item: GardenItem, private val revision: String,
    private val current: () -> Boolean) {
    private val handler = Handler(Looper.getMainLooper())
    private val content = FrameLayout(owner)
    private val pad = (20 * owner.resources.displayMetrics.density).toInt()
    private val dialog = AlertDialog.Builder(owner).setTitle(item.title)
        .setView(content).setNegativeButton("Close", null).create()
    private var deadline = 0L
    private var closed = false
    private val expiry = Runnable { fail("Couldn’t confirm preview access.") }
    private val recheck = Runnable { load(true) }

    private fun text(message: String) = TextView(owner).apply {
        setTextColor(style.ink)
        textSize = 18f
        setPadding(pad, pad, pad, pad)
        text = message
    }

    fun open() {
        if (!current()) return
        dialog.window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        content.addView(text("Opening preview…"))
        dialog.setOnDismissListener { close() }
        dialog.show()
        style.decorate(dialog)
        load(false)
    }

    fun close() {
        if (closed) return
        closed = true
        handler.removeCallbacks(expiry)
        handler.removeCallbacks(recheck)
        content.removeAllViews()
        if (dialog.isShowing) dialog.dismiss()
    }

    private fun fail(reason: String) {
        if (closed) return
        if (!current() || !dialog.isShowing) return close()
        handler.removeCallbacks(expiry)
        handler.removeCallbacks(recheck)
        deadline = 0L
        content.removeAllViews()
        content.addView(text(reason))
    }

    private fun load(checkOnly: Boolean) {
        fun visible() = !closed && dialog.isShowing && current()
        if (!visible()) return close()
        val start = SystemClock.elapsedRealtime()
        deadline = if (checkOnly) minOf(deadline, start + 5000L) else start + 15000L
        handler.removeCallbacks(expiry)
        handler.postDelayed(expiry, (deadline - start).coerceAtLeast(0))
        Thread {
            val result = runCatching {
                val data = link.preview(item.id, revision, checkOnly)
                if (checkOnly) null else PreviewData.decode(data)
            }
            handler.post {
                if (!visible()) return@post close()
                if (deadline == 0L) return@post
                if (SystemClock.elapsedRealtime() >= deadline) return@post expiry.run()
                if (result.isFailure) return@post fail(when ((result.exceptionOrNull() as? HomeLink.Failure)?.status) {
                    403 -> "On Home, open Devices → Share previews → Allow previews."
                    404, 409 -> "File changed. Refresh Files to preview it again."
                    else -> "Couldn’t open the preview. Check your connection to Home."
                })
                if (!checkOnly) {
                    content.removeAllViews()
                    when (val data = result.getOrNull()) {
                        is PreviewData.Text -> content.addView(ScrollView(owner).apply {
                            val value = if (data.truncated) "Excerpt\n\n${data.value}" else data.value
                            addView(text(value))
                        })
                        is PreviewData.Image -> content.addView(ImageView(owner).apply {
                            contentDescription = item.title
                            adjustViewBounds = true
                            scaleType = ImageView.ScaleType.FIT_CENTER
                            setImageBitmap(data.bitmap)
                        })
                        null -> return@post fail("No preview for this file. Open it on Home.")
                    }
                }
                handler.removeCallbacks(expiry)
                deadline = start + 15000L
                val elapsed = SystemClock.elapsedRealtime() - start
                handler.postDelayed(expiry, (15000L - elapsed).coerceAtLeast(0))
                handler.postDelayed(recheck, (10000L - elapsed).coerceAtLeast(0))
            }
        }.start()
    }
}
