package garden.crux.home

import android.content.res.AssetManager
import android.graphics.*
import org.json.JSONObject

/** Home selects a symbol. All geometry and paint stay in the installed app. */
internal class PlasmaMarks(assets: AssetManager) {
    private val catalog = JSONObject(assets.open("plasma-icons.json").bufferedReader().use { it.readText() })
    private val strokes = mutableMapOf<String, List<Pair<Path, Paint>>>()
    private var lighting: LightingStyle? = null

    fun symbol(row: JSONObject): String {
        val key = row.optString("symbol")
        return if (catalog.has(key)) key else if (row.getBoolean("garden")) "folder" else "file"
    }

    // The shared marks use absolute commands only, with explicit control points.
    private val tokens = Regex("[MLQCZ]|-?\\d+(?:\\.\\d+)?")
    private fun path(data: String) = Path().apply {
        val parts = tokens.findAll(data).iterator()
        fun number() = parts.next().value.toFloat()
        while (parts.hasNext()) when (parts.next().value) {
            "M" -> moveTo(number(), number())
            "L" -> lineTo(number(), number())
            "Q" -> quadTo(number(), number(), number(), number())
            "C" -> cubicTo(number(), number(), number(), number(), number(), number())
            "Z" -> close()
            else -> error("Invalid Plasma mark")
        }
    }

    private fun layers(key: String, colors: LightingStyle) = buildList<Pair<Path, Paint>> {
        val parts = catalog.getJSONArray(key)
        val rim = LinearGradient(10f, 12f, 84f, 92f,
            intArrayOf(colors.ink, Plasma.hues[0], colors.active, Plasma.hues[1], colors.ink),
            null, Shader.TileMode.CLAMP)
        fun disc(x: Float, y: Float, r: Float) = Path().apply { addCircle(x, y, r, Path.Direction.CW) }
        for (i in 0 until parts.length()) {
            val part = parts.getJSONObject(i)
            val finish = part.getString("finish")
            if (finish == "pearl") {
                val x = part.getDouble("x").toFloat()
                val y = part.getDouble("y").toFloat()
                val r = part.getDouble("r").toFloat()
                add(disc(x, y, 3*r) to Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    shader = RadialGradient(x, y, 3*r, Plasma.hues[0], Color.TRANSPARENT, Shader.TileMode.CLAMP)
                    alpha = 155
                })
                add(disc(x, y, r) to Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    shader = RadialGradient(x - .28f*r, y - .34f*r, 1.36f*r,
                        intArrayOf(colors.ink, Plasma.hues[0], Plasma.hues[1]), null, Shader.TileMode.CLAMP)
                })
                continue
            }
            val form = path(part.getString("d"))
            if (finish != "line") {
                add(form to Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    val top = when (finish) {
                        "light" -> colors.ink
                        "fold" -> colors.active
                        "body" -> colors.action
                        else -> colors.panel
                    }
                    shader = LinearGradient(20f, 10f, 64f, 90f, top,
                        if (finish == "light") colors.active else colors.field, Shader.TileMode.CLAMP)
                    alpha = if (finish == "shade") 232 else 205
                })
            }
            add(form to Paint(Paint.ANTI_ALIAS_FLAG).apply {
                style = Paint.Style.STROKE
                strokeCap = Paint.Cap.ROUND
                strokeJoin = Paint.Join.ROUND
                strokeWidth = part.getDouble("width").toFloat()
                shader = rim
            })
        }
        if (colors.light[5] > 1f) {
            val tint = ColorMatrixColorFilter(ColorMatrix().apply {
                setSaturation(1f - .42f * (colors.light[5] - 1f))
            })
            for ((_, paint) in this) paint.colorFilter = tint
        }
    }

    // Reuse the paths and shaders while panning and zooming. Local time can
    // replace the lighting without remounting the active Atlas view.
    fun draw(canvas: Canvas, key: String, colors: LightingStyle, x: Float, y: Float, size: Float) {
        if (lighting !== colors) {
            strokes.clear()
            lighting = colors
        }
        val layers = strokes.getOrPut(key) { layers(key, colors) }
        canvas.save()
        canvas.translate(x - size/2, y - size/2)
        canvas.scale(size/100, size/100)
        for ((form, paint) in layers) canvas.drawPath(form, paint)
        canvas.restore()
    }
}
