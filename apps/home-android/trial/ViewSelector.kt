package garden.crux.home

import android.content.Context
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Path
import android.widget.LinearLayout
import android.widget.TextView
import kotlin.math.roundToInt

/** Only the selected view needs a visible label. The full accessible name,
 * hit target and selection remain available when the label cannot fit. */
internal class ViewSelector(context: Context, style: LightingStyle, choices: List<HomeView>,
                            selected: HomeView?, select: (HomeView) -> Unit) : LinearLayout(context) {
    private fun dp(value: Int) = (value * resources.displayMetrics.density).roundToInt()

    init {
        val inset = dp(4)
        setPadding(inset, inset, inset, inset)
        background = Plasma.fill(style.field, dp(28).toFloat())
        for (choice in choices) {
            val active = choice == selected
            val tab = Tab(context, choice).apply {
                isSelected = active
                contentDescription = choice.title
                tooltipText = choice.title
                isFocusable = true
                setOnClickListener { select(choice) }
                style.control(this, segmented = true)
            }
            addView(tab, LayoutParams(dp(48), dp(48), if (active) 3f else 1f))
        }
    }

    private class Tab(context: Context, val choice: HomeView) : TextView(context) {
        private val density = resources.displayMetrics.density
        private val pen = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE
            strokeWidth = 1.9f
            strokeJoin = Paint.Join.ROUND
            strokeCap = Paint.Cap.ROUND
        }
        private val folder = Path().apply {
            moveTo(2f, 6f); lineTo(9f, 6f); lineTo(11f, 8f); lineTo(22f, 8f)
            lineTo(22f, 20f); lineTo(2f, 20f); close()
        }

        init { textSize = 15f }

        override fun getAccessibilityClassName() = android.widget.Button::class.java.name

        override fun onDraw(canvas: Canvas) {
            val size = 21f * density
            val textWidth = paint.measureText(choice.title)
            val show = isSelected && textWidth + size + 24f * density <= width
            val space = if (show) textWidth + 6f * density else 0f
            val start = (width - size - space) / 2
            val rtl = layoutDirection == LAYOUT_DIRECTION_RTL
            if (show) {
                paint.color = currentTextColor
                canvas.drawText(choice.title, if (rtl) start else start + size + 6f * density,
                    (height - paint.ascent() - paint.descent()) / 2, paint)
            }
            canvas.save()
            canvas.translate(if (rtl) start + space else start, (height - size) / 2)
            canvas.scale(size / 24, size / 24)
            pen.color = currentTextColor
            when (choice) {
                HomeView.FILES -> canvas.drawPath(folder, pen)
                HomeView.META -> {
                    canvas.drawCircle(12f, 12f, 9f, pen)
                    canvas.drawPoint(12f, 8f, pen)
                    canvas.drawLine(12f, 12f, 12f, 16f, pen)
                }
                HomeView.BROWSE -> repeat(4) { i ->
                    val x = 3f + 11f * (i % 2)
                    val y = 3f + 11f * (i / 2)
                    canvas.drawRoundRect(x, y, x + 7f, y + 7f, 1.5f, 1.5f, pen)
                }
                HomeView.ATLAS -> {
                    canvas.drawCircle(12f, 12f, 9f, pen)
                    canvas.drawOval(8f, 3f, 16f, 21f, pen)
                    canvas.drawLine(3f, 12f, 21f, 12f, pen)
                }
                HomeView.GRAPH -> {
                    canvas.drawCircle(12f, 5f, 2.5f, pen)
                    canvas.drawCircle(5f, 18f, 2.5f, pen)
                    canvas.drawCircle(19f, 18f, 2.5f, pen)
                    canvas.drawLine(10.8f, 7.2f, 6.2f, 15.8f, pen)
                    canvas.drawLine(13.2f, 7.2f, 17.8f, 15.8f, pen)
                    canvas.drawLine(7.5f, 18f, 16.5f, 18f, pen)
                }
                HomeView.ORBIT -> {
                    canvas.rotate(-30f, 12f, 12f)
                    canvas.drawOval(1.5f, 6f, 22.5f, 18f, pen)
                    canvas.drawCircle(12f, 12f, 2.6f, pen)
                }
            }
            canvas.restore()
        }
    }
}
