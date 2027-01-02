package garden.crux.home

import android.app.Activity
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.SoundPool
import android.os.Handler
import android.os.Looper
import android.widget.Toast

// One opt-in player per visible activity. Losing focus always requires a new tap.
internal class ForestAudio(private val host: Activity) {
    private val audio = host.getSystemService(AudioManager::class.java)
    private val attributes = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA)
        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build()
    private val focus = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
        .setAudioAttributes(attributes).setOnAudioFocusChangeListener { if (it < 0) stop() }.build()
    private val handler = Handler(Looper.getMainLooper())
    private var player: SoundPool? = null
    private val streams = IntArray(5)
    private val current = FloatArray(5)
    private var target = FloatArray(5)
    val active get() = player != null

    private var calling = true
    private var rare = false
    private val calls = object : Runnable {
        override fun run() {
            if (!active) return
            calling = !calling
            handler.removeCallbacks(fade)
            handler.post(fade)
            val gap = kotlin.random.Random.nextLong(45000,155000) * (if (rare) 3 else 1)
            handler.postDelayed(this, if (calling) 6500L else gap)
        }
    }
    private val fade = object : Runnable {
        override fun run() {
            val pool = player ?: return
            var settling = false
            for (i in streams.indices) {
                if (streams[i] == 0) continue
                val gain = if (!calling && i == 4) 0f else target[i]
                val distance = gain-current[i]
                if (kotlin.math.abs(distance) > .001f) {
                    current[i] += .12f*distance
                    settling = true
                } else current[i] = gain
                pool.setVolume(streams[i], current[i], current[i])
            }
            if (settling) handler.postDelayed(this, 32)
        }
    }

    fun mix(style: LightingStyle, profile: PhoneProfile?) {
        rare = profile?.rareCalls == true
        target = FloatArray(5) { style.forest[it] * (profile?.levels?.get(it) ?: 100) / 125f }
        handler.removeCallbacks(fade)
        if (active) handler.post(fade)
    }

    private fun failed() {
        stop()
        Toast.makeText(host, "Sound unavailable", Toast.LENGTH_SHORT).show()
    }

    fun start(style: LightingStyle, profile: PhoneProfile?) {
        if (active) return
        try {
            if (audio.requestAudioFocus(focus) != AudioManager.AUDIOFOCUS_REQUEST_GRANTED) return failed()
            val pool = SoundPool.Builder().setMaxStreams(5).setAudioAttributes(attributes).build()
            player = pool
            calling = true
            handler.postDelayed(calls, 6500L)
            mix(style, profile)
            val pending = mutableMapOf<Int, Int>()
            pool.setOnLoadCompleteListener { sender, id, status ->
                if (sender !== player) return@setOnLoadCompleteListener
                val i = pending.remove(id) ?: return@setOnLoadCompleteListener
                if (status != 0) return@setOnLoadCompleteListener failed()
                streams[i] = sender.play(id, 0f, 0f, 1, -1, 1f)
                if (streams[i] == 0) return@setOnLoadCompleteListener failed()
                handler.removeCallbacks(fade)
                handler.post(fade)
            }
            PhoneProfile.channels.forEachIndexed { i, channel ->
                val sound = host.assets.openFd("$channel.wav").use { pool.load(it, 1) }
                if (sound == 0) return failed()
                pending[sound] = i
            }
        } catch (_: Exception) { failed() }
    }

    fun stop() {
        handler.removeCallbacks(calls)
        handler.removeCallbacks(fade)
        val old = player
        player = null
        old?.release()
        streams.fill(0)
        current.fill(0f)
        if (old != null) audio.abandonAudioFocusRequest(focus)
    }
}
