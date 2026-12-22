package garden.crux.home

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer

/** One foreground utterance. Never use the general recognizer, request model downloads,
 * receive an audio file, or send a transcript automatically. */
internal class PhoneSpeech(private val host: Activity) {
    companion object {
        const val PERMISSION = 402
        const val UNAVAILABLE = "On-device English recognition is unavailable. Type your request instead."
    }

    private val main = Handler(Looper.getMainLooper())
    private var recognizer: SpeechRecognizer? = null
    val listening get() = recognizer != null
    val permitted get() = host.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
    val available get() = Build.VERSION.SDK_INT >= 31 &&
        runCatching { SpeechRecognizer.isOnDeviceRecognitionAvailable(host) }.getOrDefault(false)

    fun cancel() {
        val current = recognizer ?: return
        recognizer = null
        main.removeCallbacksAndMessages(null)
        runCatching { current.cancel() }
        runCatching { current.destroy() }
    }

    fun start(done: (String?, String) -> Unit) {
        cancel()
        if (Build.VERSION.SDK_INT < 31 || !available || !permitted) return done(null, UNAVAILABLE)
        val turn = runCatching { SpeechRecognizer.createOnDeviceSpeechRecognizer(host) }.getOrNull()
            ?: return done(null, UNAVAILABLE)
        recognizer = turn
        fun finish(text: String?, message: String) {
            if (recognizer !== turn) return
            cancel()
            if (permitted) done(text, message)
            else done(null, "Microphone access ended. Type your request instead.")
        }
        runCatching {
            turn.setRecognitionListener(object : RecognitionListener {
                override fun onReadyForSpeech(params: Bundle?) {}
                override fun onBeginningOfSpeech() {}
                override fun onRmsChanged(rmsdB: Float) {}
                override fun onBufferReceived(buffer: ByteArray?) {}
                override fun onEndOfSpeech() {}
                override fun onPartialResults(partialResults: Bundle?) {}
                override fun onEvent(eventType: Int, params: Bundle?) {}
                override fun onError(error: Int) {
                    finish(null, when (error) {
                        SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT ->
                            "I didn’t catch that. Speak again or type."
                        else -> UNAVAILABLE
                    })
                }
                override fun onResults(results: Bundle?) {
                    val text = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                        ?.firstOrNull()
                    if (text.isNullOrBlank() || text.length > 240 || text.any { it.isISOControl() })
                        finish(null, "Try a shorter request or type it.")
                    else finish(text, "Check the transcript before sending it to Home for review.")
                }
            })
            main.postDelayed({ finish(null, "Listening timed out. Speak again or type.") }, 15000)
            turn.startListening(Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                putExtra(RecognizerIntent.EXTRA_LANGUAGE, "en-US")
                putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
                putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, false)
                putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
            })
        }.onFailure { finish(null, UNAVAILABLE) }
    }
}
