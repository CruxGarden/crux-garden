package garden.crux.home

import android.app.AlertDialog
import android.app.DatePickerDialog
import android.app.TimePickerDialog
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.graphics.drawable.GradientDrawable
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.*
import java.lang.ref.WeakReference
import java.util.WeakHashMap
import org.json.JSONObject
import kotlin.math.roundToInt

/** Resolved sRGB surfaces from Qt. Panel colors already include their backdrop. */
internal class LightingStyle(data: JSONObject, weather: GardenWeather, private val blend: SolarBlend) {
    private fun inputs(row: JSONObject) = FloatArray(6) { row.getJSONArray("light").getDouble(it).toFloat() }
    private fun palette(row: JSONObject, weather: GardenWeather) = if (weather == GardenWeather.CLEAR) row
        else row.getJSONObject("weather").getJSONObject(weather.name.lowercase())
    private val first = data.getJSONObject(blend.first)
    private val last = data.getJSONObject(blend.last)
    val light = blend.scene(inputs(first), inputs(last))
    private fun natural(row: JSONObject) = FloatArray(5) { row.getJSONArray("forest").getDouble(it).toFloat() }
    val forest = blend.scene(natural(first), natural(last)).also { mix ->
        val wet = weather == GardenWeather.STORM || weather == GardenWeather.RAIN
        if (weather == GardenWeather.STORM) mix[0] *= 1.28f
        if (wet) {
            mix[1] *= .44f
            mix[2] *= .58f
            mix[4] = 0f
        } else mix[3] = 0f
        if (weather == GardenWeather.SNOW) for (i in mix.indices) mix[i] *= .36f
    }
    private val start = palette(first, weather)
    private val end = palette(last, weather)
    private fun color(key: String) = Color.BLACK or blend.rgb(
        start.getString(key).toInt(16), end.getString(key).toInt(16))
    val panel = color("panel")
    val field = color("field")
    val ink = color("ink")
    val quiet = color("quiet")
    val active = color("active")
    val activeInk = color("activeInk")
    val action = color("action")
    val rest = color("rest")
    private val states = arrayOf(
        intArrayOf(-android.R.attr.state_enabled), intArrayOf(android.R.attr.state_focused),
        intArrayOf(android.R.attr.state_pressed), intArrayOf(android.R.attr.state_hovered),
        intArrayOf(android.R.attr.state_selected), intArrayOf(android.R.attr.state_activated), intArrayOf()
    )
    private fun fills(base: Int) = ColorStateList(states, intArrayOf(field, active,
        color("pressed"), color("hover"), action, action, base))
    private fun label(base: Int) = ColorStateList(states, intArrayOf(quiet, activeInk,
        base, base, base, base, base))
    private val buttons = fills(rest)
    private val segments = fills(field)
    private val text = label(ink)
    private val secondary = label(quiet)

    // These windows live outside the activity view tree. Never own a review
    // or replace its dismissal listener just to follow the clock.
    private val dialogs = WeakHashMap<AlertDialog, Unit>()
    private var menu = WeakReference<Choices>(null)

    // Atlas keeps the pearl visible inside a focus outline. A local-time
    // change can arrive while the same node still has keyboard focus.
    private class AtlasRing : GradientDrawable()
    fun atlasRing(view: View): GradientDrawable = AtlasRing().apply {
        val density = view.resources.displayMetrics.density
        cornerRadius = 20 * density
        setColor(Color.TRANSPARENT)
        setStroke((2 * density).roundToInt(), active)
    }

    // Update the mounted controls without rebuilding forms, dismissing reviews or moving focus.
    fun replace(previous: LightingStyle, view: View) {
        replaceView(previous, view)
        previous.dialogs.keys.toList().filter { it.isShowing }.forEach(::decorate)
        previous.menu.get()?.refresh(this)
    }

    private fun replaceView(previous: LightingStyle, view: View) {
        if (view.foreground is AtlasRing) view.foreground = atlasRing(view)
        (view.background as? GradientDrawable)?.let { fill ->
            val colors = fill.color
            when {
                colors === previous.buttons -> fill.setColor(buttons)
                colors === previous.segments -> fill.setColor(segments)
                colors?.defaultColor == previous.panel -> fill.setColor(panel)
                colors?.defaultColor == previous.field -> fill.setColor(field)
                colors?.defaultColor == previous.active -> fill.setColor(active)
            }
        }
        if (view is TextView) {
            val colors = view.textColors
            when {
                colors === previous.text -> view.setTextColor(text)
                colors === previous.secondary -> view.setTextColor(secondary)
                colors.defaultColor == previous.ink -> view.setTextColor(ink)
                colors.defaultColor == previous.quiet -> view.setTextColor(quiet)
                colors.defaultColor == previous.activeInk -> view.setTextColor(activeInk)
            }
            if (view.compoundDrawableTintList != null) view.compoundDrawableTintList = view.textColors
            if (view is CheckBox) view.buttonTintList = ColorStateList.valueOf(ink)
        }
        if (view is ViewGroup) for (i in 0 until view.childCount) replaceView(previous, view.getChildAt(i))
        view.invalidate()
    }

    fun control(view: View, radius: Int = 24, segmented: Boolean = false) {
        view.setDefaultFocusHighlightEnabled(false)
        view.stateListAnimator = null
        view.backgroundTintList = null
        view.background = GradientDrawable().apply {
            cornerRadius = radius * view.resources.displayMetrics.density
            setColor(if (segmented) segments else buttons)
        }
        fun tint(node: View) {
            if (node !== view) node.isDuplicateParentStateEnabled = true
            if (node is TextView) node.setTextColor(if (node.currentTextColor == quiet) secondary else text)
            if (node is ViewGroup) for (i in 0 until node.childCount) tint(node.getChildAt(i))
        }
        tint(view)
    }

    // Keep system date and time pickers intact. Style the app's forms and confirmations.
    fun decorate(dialog: AlertDialog) {
        if (dialog is DatePickerDialog || dialog is TimePickerDialog) return
        val window = dialog.window ?: return
        dialogs[dialog] = Unit
        val density = dialog.context.resources.displayMetrics.density
        window.setBackgroundDrawable(Plasma.fill(panel, 24 * density))
        fun tint(view: View) {
            when (view) {
                is EditText -> {
                    view.backgroundTintList = null
                    view.background = Plasma.fill(field, 14 * density).apply {
                        setStroke((2 * density).roundToInt(), ColorStateList(
                            arrayOf(intArrayOf(android.R.attr.state_focused), intArrayOf()), intArrayOf(active, field)))
                    }
                    val pad = (12 * density).roundToInt()
                    view.setPadding(pad, pad, pad, pad)
                    view.setTextColor(ink)
                    view.setHintTextColor(quiet)
                    view.textCursorDrawable?.setTint(ink)
                    view.highlightColor = action
                }
                is NumberPicker -> view.textColor = ink
                is Spinner -> {
                    view.backgroundTintList = ColorStateList.valueOf(ink)
                    view.setPopupBackgroundDrawable(ColorDrawable(panel))
                }
                is ListView -> {
                    view.selector = ColorDrawable(Color.TRANSPARENT)
                    for (i in 0 until view.childCount) control(view.getChildAt(i), 0)
                    view.setOnHierarchyChangeListener(object : ViewGroup.OnHierarchyChangeListener {
                        override fun onChildViewAdded(parent: View, child: View) = control(child, 0)
                        override fun onChildViewRemoved(parent: View, child: View) {}
                    })
                }
                is Button -> control(view)
                is TextView -> view.setTextColor(ink)
                is ViewGroup -> for (i in 0 until view.childCount) tint(view.getChildAt(i))
            }
        }
        tint(window.decorView)
    }

    fun choices(anchor: View, build: Choices.() -> Unit) = Choices().apply(build).show(anchor)
    private class Entry(val name: String, val selected: Boolean, val run: () -> Unit)
    inner class Choices {
        private val entries = mutableListOf<Entry>()
        private var colors = this@LightingStyle
        private lateinit var popup: ListPopupWindow

        fun refresh(next: LightingStyle) {
            if (!popup.isShowing) return
            (popup.background as? GradientDrawable)?.setColor(next.panel)
            popup.listView?.let { next.replaceView(colors, it) }
            colors = next
            next.menu = WeakReference(this)
        }

        fun item(name: String, selected: Boolean = false, run: () -> Unit) {
            entries.add(Entry(name, selected, run))
        }
        fun show(anchor: View) {
            val context = anchor.context
            fun dp(n: Int) = (n * anchor.resources.displayMetrics.density).roundToInt()
            popup = ListPopupWindow(context)
            menu = WeakReference(this)
            popup.anchorView = anchor
            popup.isModal = true
            popup.width = minOf(dp(245), anchor.rootView.width - dp(24))
            popup.setDropDownGravity(Gravity.END)
            popup.setBackgroundDrawable(Plasma.fill(panel, dp(16).toFloat()))
            popup.setListSelector(ColorDrawable(Color.TRANSPARENT))
            popup.setAdapter(object : BaseAdapter() {
                override fun getCount() = entries.size
                override fun getItem(i: Int) = entries[i]
                override fun getItemId(i: Int) = i.toLong()
                override fun getView(i: Int, recycled: View?, parent: ViewGroup): View =
                    (recycled as? TextView ?: TextView(context)).apply {
                        text = entries[i].name
                        textSize = 16f
                        gravity = Gravity.CENTER_VERTICAL
                        minHeight = dp(48)
                        setPadding(dp(16), dp(8), dp(16), dp(8))
                        colors.control(this, 12)
                        isActivated = entries[i].selected
                        stateDescription = if (isActivated) "Selected" else null
                    }
            })
            popup.setOnItemClickListener { _, _, i, _ ->
                popup.dismiss()
                entries[i].run()
            }
            popup.show()
        }
    }
}

internal fun AlertDialog.Builder.showStyled(style: LightingStyle) = show().also(style::decorate)

/** Icon toolbars on pages and sheets share label, hit target and tint. */
internal fun TextView.asToolbarIcon(name: String, glyph: String) {
    val size = (48 * resources.displayMetrics.density).roundToInt()
    text = glyph
    textSize = 22f
    contentDescription = name
    tooltipText = name
    gravity = Gravity.CENTER
    setPadding(0, 0, 0, 0)
    minWidth = size
    minHeight = size
}

internal fun TextView.asToolbarIcon(name: String, resource: Int) {
    asToolbarIcon(name, "")
    val icon = context.getDrawable(resource)?.mutate() ?: return
    val size = (20 * resources.displayMetrics.density).roundToInt()
    val inset = (minWidth - size) / 2
    icon.setBounds(0, 0, size, size)
    setCompoundDrawablesRelative(icon, null, null, null)
    compoundDrawableTintList = textColors
    compoundDrawablePadding = 0
    setPadding(inset, 0, inset, 0)
}
