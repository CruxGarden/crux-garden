package garden.crux.home

import android.app.Activity
import android.app.Dialog
import android.view.Gravity
import android.view.View
import android.widget.*
import org.json.JSONObject
import kotlin.math.roundToInt

/** Shared paired panel geometry. Each surface checks its own owner grant. */
internal abstract class HouseholdPanel(
    protected val host: Activity,
    protected val owner: HomeLink,
    style: LightingStyle,
    title: String,
    val close: () -> Unit
) : LinearLayout(host) {
    var style = style
    protected val full = LayoutParams.MATCH_PARENT
    protected val wrap = LayoutParams.WRAP_CONTENT
    protected fun dp(n: Int) = (resources.displayMetrics.density * n).roundToInt()
    protected fun label(value: String, size: Int = 16) = TextView(host).apply {
        text = value
        textSize = size.toFloat()
        setTextColor(style.ink)
        gravity = Gravity.CENTER_VERTICAL
    }
    protected fun control(name: String, click: () -> Unit) = Button(host).apply {
        text = name
        isAllCaps = false
        setTextColor(style.ink)
        style.control(this)
        minWidth = 0
        minHeight = dp(48)
        setPadding(dp(10), 0, dp(10), 0)
        setOnClickListener { click() }
    }
    protected fun weight() = LayoutParams(0, wrap, 1f).apply { marginEnd = dp(5) }
    protected val notice = label("").apply {
        setTextColor(style.quiet)
        accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
        setPadding(dp(8), dp(8), dp(8), dp(8))
    }
    protected val refresh = control("Refresh") { refreshData() }.apply { asToolbarIcon("Refresh", "↻") }
    protected val panel = LinearLayout(host)
    var discuss: ((PanelLocation) -> Unit)? = null
    private var location: PanelLocation? = null
    private val conversation = control("Conversations") {
        if (active && refresh.isEnabled && !hasDialog) location?.let { discuss?.invoke(it) }
    }.apply {
        asToolbarIcon("Conversations", android.R.drawable.ic_menu_send)
        visibility = GONE
    }
    protected fun bindLocation(reply: JSONObject? = null) {
        location = (reply as? PanelReply)?.location?.takeIf {
            active && owner.profileName != null && !reply.has("error")
        }
        conversation.visibility = if (location == null) GONE else VISIBLE
    }

    init {
        orientation = VERTICAL
        setPadding(dp(14), dp(14), dp(14), dp(14))
        panel.apply {
            orientation = VERTICAL
            background = Plasma.fill(style.panel, dp(30).toFloat())
            setPadding(dp(14), dp(14), dp(14), dp(14))
        }
        addView(panel, full, full)
        panel.addView(LinearLayout(host).apply {
            gravity = Gravity.CENTER_VERTICAL
            addView(label(title, 23), weight())
            addView(conversation, dp(48), dp(48))
            addView(refresh, dp(48), dp(48))
            addView(Space(host), dp(5), 1)
            addView(control("Close", close).apply { asToolbarIcon("Close", "×") }, dp(48), dp(48))
        }, full, wrap)
        panel.addView(Space(host), full, dp(12))
    }

    protected val gyro = GyroRequest(host, ::watchReview) { this.style }
    protected val accessCheck = PendingAccessCheck(
        { timer, delay -> postDelayed(timer, delay) }, { removeCallbacks(it) }
    )

    protected fun watchAccess(
        grant: PendingGrant,
        onRefusal: (Int?) -> Unit = {},
        upload: ReviewUpload? = null,
        onSnapshot: (JSONObject) -> Unit = {},
        denied: () -> Unit
    ) {
        accessCheck.watch({ complete ->
            Thread {
                val result = runCatching {
                    owner.call(grant.path, JSONObject().put("op", grant.op))
                }
                val status = (result.exceptionOrNull() as? HomeLink.Failure)?.status
                val allowed = grant.observe(status, result.getOrNull()?.let { it::opt }, upload)
                host.runOnUiThread {
                    // A late refusal still ends the original Files badge opt-in.
                    if (status == 401 || status == 403) onRefusal(status)
                    if (!active || host.isFinishing || host.isDestroyed) return@runOnUiThread
                    if (allowed == true) result.getOrNull()?.let(onSnapshot)
                    // A transport failure leaves the original operation pending.
                    complete(allowed)
                }
            }.start()
        }, upload, denied)
    }

    protected var active = false
        private set
    private var resumed = false
    protected abstract val hasDialog: Boolean
    protected abstract fun refreshData()
    protected open fun refreshOnFocus() = refreshData()
    protected abstract fun clearData()

    fun resume() {
        resumed = true
        if (hasWindowFocus()) activate()
    }

    fun clear() {
        resumed = false
        interrupt()
    }

    private fun activate() {
        if (!resumed || active) return
        active = true
        refreshOnFocus()
    }

    private fun interrupt() {
        if (!active) return
        active = false
        bindLocation()
        clearData()
    }

    // The notification shade can take focus without pausing the activity.
    // Opening our own picker or dialog also moves focus away from this window.
    override fun onWindowFocusChanged(hasWindowFocus: Boolean) {
        super.onWindowFocusChanged(hasWindowFocus)
        if (hasWindowFocus) activate()
        else if (!gyro.showing && !hasDialog) interrupt()
    }

    // A speech draft or confirmation has its own window. Losing that window
    // to another app cancels the review, including any active dictation.
    protected fun watchReview(dialog: Dialog) = watchReview(dialog) { true }

    protected fun watchReview(dialog: Dialog, isFront: () -> Boolean) {
        dialog.window?.decorView?.viewTreeObserver?.addOnWindowFocusChangeListener { focused ->
            if (!focused && dialog.isShowing && isFront()) interrupt()
        }
    }
}
