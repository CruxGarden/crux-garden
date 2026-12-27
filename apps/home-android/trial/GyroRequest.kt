package garden.crux.home

import android.Manifest
import android.app.Activity
import android.app.AlertDialog
import android.app.Dialog
import android.text.InputType
import android.view.View
import android.widget.*
import kotlin.math.roundToInt

/** Dictation only populates an editable local draft. Review is the first network action. */
internal class GyroRequest(
    private val host: Activity,
    private val watchReview: (Dialog) -> Unit,
    private val style: () -> LightingStyle
) {
    private val speech = PhoneSpeech(host)
    private var review: AlertDialog? = null
    val showing get() = review?.isShowing == true
    private var upload: ReviewUpload? = null

    fun beginReview(until: Long = Long.MAX_VALUE): ReviewUpload {
        upload?.cancel()
        return ReviewUpload(until).also { upload = it }
    }

    fun cancel() {
        upload?.cancel()
        upload = null
        speech.cancel()
        review?.dismiss()
        review = null
    }

    fun show(prompt: String, example: String, canProceed: () -> Boolean, onReview: (String) -> Unit) {
        if (review != null || !canProceed()) return
        fun dp(n: Int) = (host.resources.displayMetrics.density * n).roundToInt()
        val request = EditText(host).apply {
            hint = prompt
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
            imeOptions = android.view.inputmethod.EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING
            isSaveEnabled = false
            importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS
        }
        val supported = speech.available
        val status = TextView(host).apply {
            accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
            text = if (supported) "Speech stays on this phone. Review sends only text to Home."
                   else PhoneSpeech.UNAVAILABLE
        }
        val content = LinearLayout(host).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(8), dp(20), dp(4))
            addView(request)
            addView(status)
        }
        val builder = AlertDialog.Builder(host).setTitle("Ask Gyro")
            .setMessage("Try “$example”")
            .setView(ScrollView(host).apply { addView(content) })
            .setNegativeButton("Cancel", null).setPositiveButton("Review", null)
        if (supported) builder.setNeutralButton(if (speech.permitted) "Speak" else "Allow mic", null)
        val dialog = builder.showStyled(style())
        review = dialog
        watchReview(dialog)
        dialog.setOnDismissListener {
            if (review === dialog) {
                speech.cancel()
                review = null
            }
        }
        val submit = dialog.getButton(AlertDialog.BUTTON_POSITIVE)
        if (supported) {
            val mic = dialog.getButton(AlertDialog.BUTTON_NEUTRAL)
            fun capture(listening: Boolean, message: String) {
                mic.text = if (listening) "Stop" else "Speak"
                status.text = message
                request.isEnabled = !listening
                submit.isEnabled = !listening
            }
            mic.setOnClickListener {
                if (review !== dialog || !dialog.isShowing || !canProceed()) return@setOnClickListener
                if (speech.listening) {
                    speech.cancel()
                    capture(false, "Stopped. Type your request or tap Speak.")
                } else if (!speech.permitted) {
                    // Permission can background Home. Require a fresh tap after it returns.
                    dialog.dismiss()
                    host.requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), PhoneSpeech.PERMISSION)
                } else {
                    capture(true, "Listening on this phone in English…")
                    speech.start { transcript, message ->
                        if (review === dialog && dialog.isShowing && canProceed()) {
                            if (transcript != null) request.setText(transcript)
                            capture(false, message)
                        }
                    }
                }
            }
        }
        submit.setOnClickListener {
            if (review !== dialog || !dialog.isShowing || speech.listening || !canProceed()) return@setOnClickListener
            val text = request.text.toString()
            if (text.length > 240) {
                request.error = "Use 240 characters or fewer."
                return@setOnClickListener
            }
            if (text.isBlank()) {
                request.error = "Enter a request"
                return@setOnClickListener
            }
            cancel()
            onReview(text)
        }
    }
}
