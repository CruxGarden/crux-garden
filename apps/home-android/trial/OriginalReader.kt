package garden.crux.home

import android.app.Activity
import android.app.AlertDialog
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.pdf.PdfRenderer
import android.media.MediaDataSource
import android.media.MediaPlayer
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.ParcelFileDescriptor
import android.system.Os
import android.view.*
import android.widget.*
import java.io.DataInputStream
import java.io.IOException
import java.io.InputStream
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import javax.net.ssl.HttpsURLConnection

// The decoder has no credentials or network URL. A seek fetches a bounded
// window over the same pinned connection policy as the paired file browser.
private class OriginalSource(private val length: Long,
    private val read: (Long, Int) -> ByteArray) : MediaDataSource() {
    @Volatile private var closed = false
    private var block = ByteArray(0)
    private var start = 0L

    override fun getSize() = length
    override fun close() { closed = true }

    @Synchronized override fun readAt(position: Long, buffer: ByteArray, offset: Int, size: Int): Int {
        if (closed || position < 0) throw IOException()
        if (size == 0) return 0
        if (position >= length) return -1
        if (position < start || position - start >= block.size) {
            val count = minOf(512L * 1024, length - position).toInt()
            block = try { read(position, count) } catch (_: Exception) { throw IOException() }
            if (closed || block.size != count) throw IOException()
            start = position
        }
        val from = (position - start).toInt()
        val count = minOf(size, block.size - from)
        block.copyInto(buffer, offset, from, from + count)
        return count
    }
}

internal class OriginalReader(private val owner: Activity, private val style: LightingStyle,
    private val home: HomeLink, item: GardenItem, private val revision: String,
    private val positions: PlaybackPositions, private val current: () -> Boolean) {
    private val id = item.id
    private val path = "/api/original?id=" + Uri.encode(item.id) + "&revision=" + Uri.encode(revision)
    private val ui = Handler(Looper.getMainLooper())
    private val worker = Executors.newSingleThreadExecutor()
    private val connections = ConcurrentHashMap.newKeySet<HttpsURLConnection>()
    @Volatile private var stopped = false
    private var player: MediaPlayer? = null
    private var canRemember = false
    private var source: OriginalSource? = null
    private var pdf: PdfRenderer? = null // worker only
    private val content = LinearLayout(owner).apply { orientation = LinearLayout.VERTICAL }
    private val height = (owner.resources.displayMetrics.heightPixels * 0.46f).toInt()
    private val dialog = AlertDialog.Builder(owner).setTitle(item.title)
        .setView(content).setNegativeButton("Close", null).create()
    private val unavailable = "Can’t open this file. Try refreshing the Library."
    private val expired = "Couldn’t confirm access. Open the file again to retry."

    companion object {
        fun supports(title: String) = title.substringAfterLast('.', "").lowercase() in setOf(
            "jpg","jpeg","png","webp","pdf","docx","pptx","xlsx","ods","odp","odt",
            "mp3","aac","m4a","wav","flac","opus","ogg","oga","mp4","mov","webm","mkv")
    }

    private fun label(message: String) = TextView(owner).apply {
        text = message
        textSize = 18f
        setTextColor(style.ink)
        setPadding(32, 24, 32, 24)
    }

    private fun button(title: String, action: () -> Unit) = Button(owner).apply {
        text = title
        setTextColor(style.ink)
        setOnClickListener { action() }
    }

    private fun show(view: View, h: Int = -2) {
        content.removeAllViews()
        content.addView(view, -1, h)
    }

    private fun stop(failed: Boolean = false) {
        if (stopped) return
        stopped = true
        if (failed) positions.clear()
        else if (canRemember) player?.let { av ->
            runCatching { positions.close(id, revision, av.currentPosition, av.duration) }
        }
        ui.removeCallbacksAndMessages(null)
        source?.close()
        Thread { connections.forEach { it.disconnect() } }.start()
        player?.release()
        player = null
        worker.execute { pdf?.close(); pdf = null }
        worker.shutdown()
        content.removeAllViews()
    }

    fun close() {
        stop()
        if (dialog.isShowing) dialog.dismiss()
    }

    private fun fail(message: String) {
        if (stopped) return
        stop(failed = true)
        show(label(message))
    }

    private fun post(block: () -> Unit) {
        ui.post {
            if (!stopped) {
                if (!current() || !dialog.isShowing) close()
                else try { block() } catch (_: Exception) { fail(unavailable) }
            }
        }
    }

    private fun <T> request(describe: Boolean = false, head: Boolean = false,
        range: String? = null, read: (HttpsURLConnection) -> T): T {
        val conn = home.open(if (describe) "$path&describe=1" else path, head)
        connections.add(conn)
        try {
            if (stopped) throw IOException()
            conn.requestMethod = if (head) "HEAD" else "GET"
            conn.setRequestProperty("Accept-Encoding", "identity")
            if (range != null) conn.setRequestProperty("Range", "bytes=$range")
            val expected = when { head -> 204; range != null -> 206; else -> 200 }
            if (conn.responseCode != expected) throw HomeLink.Failure(conn.responseCode)
            return read(conn)
        } finally {
            connections.remove(conn)
            conn.disconnect()
        }
    }

    private val timeout = Runnable { fail(expired) }
    private fun checkAccess() {
        if (stopped) return
        ui.postDelayed(timeout, 5500)
        Thread {
            val ok = runCatching { request(head = true) { } }.isSuccess
            post {
                ui.removeCallbacks(timeout)
                if (ok) ui.postDelayed(::checkAccess, 8000) else fail(expired)
            }
        }.start()
    }

    fun open() {
        if (!current()) return close()
        dialog.window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        dialog.setOnDismissListener { close() }
        show(label("Opening…"))
        dialog.show()
        style.decorate(dialog)
        worker.execute {
            try {
                val info = request(describe = true) { PreviewData.read(it.inputStream) }
                val kind = info.getString("kind")
                val size = info.optLong("size")
                post { ui.postDelayed(::checkAccess, 8000) }
                when (kind) {
                    "document" -> {
                        val text = info.getString("text")
                        post { show(ScrollView(owner).apply { addView(label(text)) }, height) }
                    }
                    "audio", "video" -> {
                        require(size > 0)
                        post { play(size, kind == "video") }
                    }
                    "image", "pdf" -> {
                        require(size in 1..(if (kind == "image") 32L else 64L) * 1024 * 1024)
                        request { conn ->
                            require(conn.contentLengthLong == size)
                            conn.inputStream.use { input ->
                                if (kind == "image") {
                                    val bitmap = requireNotNull(BitmapFactory.decodeStream(input))
                                    post { show(picture(bitmap), height) }
                                } else {
                                    pdf = openPdf(input, size)
                                    page(0)
                                }
                            }
                        }
                    }
                    else -> throw IOException()
                }
            } catch (e: Exception) {
                post { fail(if ((e as? HomeLink.Failure)?.status == 403)
                    "On Home, open Devices → Share originals → Allow originals." else unavailable) }
            }
        }
    }

    private fun picture(bitmap: Bitmap) = ImageView(owner).apply {
        setImageBitmap(bitmap)
        scaleType = ImageView.ScaleType.FIT_CENTER
    }

    // PdfRenderer needs a seekable descriptor. Keep the copy anonymous and
    // let the kernel reclaim it on close or process death.
    private fun openPdf(input: InputStream, size: Long): PdfRenderer {
        val fd = Os.memfd_create("document", 0)
        try {
            ParcelFileDescriptor.AutoCloseOutputStream(ParcelFileDescriptor.dup(fd)).use {
                require(input.copyTo(it) == size)
            }
            val descriptor = ParcelFileDescriptor.dup(fd)
            return try { PdfRenderer(descriptor) } catch (e: Exception) { descriptor.close(); throw e }
        } finally { Os.close(fd) }
    }

    private fun page(index: Int) {
        if (stopped) return
        try {
            val doc = requireNotNull(pdf)
            val total = doc.pageCount
            val bitmap = doc.openPage(index).use { p ->
                val ratio = 2048.0 / maxOf(p.width, p.height, 1)
                Bitmap.createBitmap((ratio * p.width).toInt().coerceAtLeast(1),
                    (ratio * p.height).toInt().coerceAtLeast(1), Bitmap.Config.ARGB_8888).also {
                    it.eraseColor(Color.WHITE)
                    p.render(it, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                }
            }
            post {
                show(picture(bitmap), height)
                content.addView(LinearLayout(owner).apply {
                    fun go(target: Int) {
                        show(label("Loading page…"))
                        worker.execute { page(target) }
                    }
                    addView(button("Previous") { go(index - 1) }.apply { isEnabled = index > 0 })
                    addView(label("" + (index + 1) + " / " + total))
                    addView(button("Next") { go(index + 1) }.apply { isEnabled = index + 1 < total })
                })
            }
        } catch (_: Exception) { post { fail(unavailable) } }
    }

    private fun play(length: Long, video: Boolean) {
        val media = OriginalSource(length) { start, count ->
            val range = "" + start + "-" + (start + count - 1)
            request(range = range) {
                require(it.contentLengthLong == count.toLong() &&
                    it.getHeaderField("Content-Range") == "bytes $range/$length")
                DataInputStream(it.inputStream).use { stream -> ByteArray(count).also { stream.readFully(it) } }
            }
        }
        source = media
        val av = MediaPlayer()
        player = av
        val toggle = button("Play") {
            if (av.isPlaying) av.pause() else {
                canRemember = true
                av.start()
            }
        }
        toggle.isEnabled = false
        val restart = button("Start over") {
            if (av.isPlaying) av.pause()
            positions.close(id, revision, 0, av.duration)
            canRemember = false
            av.seekTo(0L, MediaPlayer.SEEK_CLOSEST)
        }.apply { visibility = View.GONE }
        val seek = SeekBar(owner).apply {
            contentDescription = "Seek"
            isEnabled = false
            setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                override fun onProgressChanged(bar: SeekBar, value: Int, user: Boolean) {}
                override fun onStartTrackingTouch(bar: SeekBar) {}
                override fun onStopTrackingTouch(bar: SeekBar) { av.seekTo(bar.progress) }
            })
        }
        content.removeAllViews()
        if (video) {
            val surface = SurfaceView(owner).apply { setSecure(true) }
            surface.holder.addCallback(object : SurfaceHolder.Callback {
                override fun surfaceCreated(holder: SurfaceHolder) { if (!stopped) av.setDisplay(holder) }
                override fun surfaceDestroyed(holder: SurfaceHolder) { if (!stopped) av.setDisplay(null) }
                override fun surfaceChanged(holder: SurfaceHolder, format: Int, w: Int, h: Int) {}
            })
            content.addView(surface, -1, height)
            av.setOnVideoSizeChangedListener { _, w, h ->
                if (!stopped && w > 0 && h > 0 && content.width > 0) {
                    val scale = minOf(height.toDouble() / h, content.width.toDouble() / w)
                    surface.layoutParams = LinearLayout.LayoutParams((w*scale).toInt(), (h*scale).toInt())
                        .apply { gravity = Gravity.CENTER_HORIZONTAL }
                }
            }
        }
        content.addView(seek)
        content.addView(LinearLayout(owner).apply {
            addView(toggle, LinearLayout.LayoutParams(0, -2, 1f))
            addView(restart, LinearLayout.LayoutParams(0, -2, 1f))
        })
        av.setOnSeekCompleteListener { if (!stopped) canRemember = true }
        av.setOnCompletionListener {
            if (!stopped) {
                canRemember = false
                positions.close(id, revision, 0, av.duration)
            }
        }
        av.setOnPreparedListener {
            if (!stopped) {
                toggle.isEnabled = true
                seek.max = av.duration.coerceAtLeast(0)
                seek.isEnabled = seek.max > 0
                val saved = positions.open(id, revision)
                if (saved in 1 until seek.max) av.seekTo(saved.toLong(), MediaPlayer.SEEK_CLOSEST)
                fun update() {
                    if (stopped) return
                    val at = av.currentPosition
                    val paused = at in 1 until seek.max && !av.isPlaying
                    toggle.text = if (av.isPlaying) "Pause" else if (paused) "Resume" else "Play"
                    restart.visibility = if (paused) View.VISIBLE else View.GONE
                    if (!seek.isPressed) seek.progress = at
                    ui.postDelayed(::update, 300)
                }
                update()
            }
        }
        av.setOnErrorListener { _, _, _ -> fail("Can’t play this format or access has ended."); true }
        av.setDataSource(media)
        av.prepareAsync()
    }
}
