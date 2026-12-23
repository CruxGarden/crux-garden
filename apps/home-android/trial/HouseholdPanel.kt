package garden.crux.home

import android.app.Activity
import android.view.Gravity
import android.view.View
import android.widget.*
import kotlin.math.roundToInt

/** Shared paired panel geometry. Each surface checks its own owner grant. */
internal abstract class HouseholdPanel(
    protected val host: Activity,
    protected val owner: HomeLink,
    style: LightingStyle,
    title: String,
    close: () -> Unit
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
    protected val refresh = control("Refresh") { refreshData() }
    protected val panel = LinearLayout(host)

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
            addView(refresh)
            addView(Space(host), dp(5), 1)
            addView(control("Close", close))
        }, full, wrap)
        panel.addView(Space(host), full, dp(12))
    }

    protected abstract fun refreshData()
    abstract fun resume()
    abstract fun clear()
}
