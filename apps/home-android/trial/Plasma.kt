package garden.crux.home

import android.graphics.*
import android.graphics.drawable.GradientDrawable
import kotlin.math.*
import kotlin.random.Random

internal class LightingStyle(private val data: org.json.JSONObject) {
    val name = data.getString("name")
    val light = FloatArray(6) { data.getJSONArray("light").getDouble(it).toFloat() }
    private fun color(key:String) = Color.parseColor("#"+data.getString(key))
    val ink=color("ink")
    val frost=Color.valueOf(color("panel")).let { Color.argb(.94f,it.red(),it.green(),it.blue()) }
    val well=color("field")
    val active=color("action")
    val rest=color("rest")
}

/** Sample content and low GPU fallback. */
internal object Plasma {
    val ink = Color.rgb(233, 248, 241)
    val muted = Color.rgb(173, 206, 198)
    val panel = Color.argb(220, 27, 55, 52)
    val well = Color.argb(210, 6, 27, 26)
    val active = Color.rgb(53, 100, 89)
    val focus = Color.rgb(185, 239, 223)
    val link = Color.argb(135, 248, 218, 157)
    val stem = Color.argb(98, 144, 212, 208)
    private val hues = listOf("#90E9D9", "#97B9FA", "#F9CE88", "#D7B5FC", "#E99A90", "#ACE49C")
        .map(Color::parseColor)

    fun fill(color: Int, radius: Float) = GradientDrawable().apply {
        setColor(color)
        cornerRadius = radius
    }

    fun forest(canvas: Canvas) {
        val w = canvas.width.toFloat()
        val h = canvas.height.toFloat()
        val p = Paint(Paint.ANTI_ALIAS_FLAG)
        canvas.drawColor(Color.rgb(3, 16, 18))
        for ((x, y, shade) in listOf(Triple(.2f, .13f, 0x94376f57), Triple(.76f, .45f, 0x70306a73),
                Triple(.07f, .83f, 0x403f355f))) {
            p.shader = RadialGradient(w*x, h*y, w*.84f, shade.toInt(), Color.TRANSPARENT, Shader.TileMode.CLAMP)
            canvas.drawPaint(p)
        }
        p.shader = null
        val rng = Random(23)
        repeat(110) {
            p.color = Color.argb(rng.nextInt(10, 88), 176, 242, 221)
            canvas.drawCircle(w*rng.nextFloat(), h*rng.nextFloat(), w*(.0006f+.0014f*rng.nextFloat()), p)
        }
        p.style = Paint.Style.STROKE
        p.strokeWidth = w*.001f
        repeat(45) {
            val f = it/44f
            p.color = Color.argb(8+it/3, 115, 213, 189)
            canvas.drawPath(Path().apply {
                moveTo(.81f*w, 1.12f*h)
                cubicTo(.31f*w, h*(.80f-.14f*f), 1.04f*w, h*(.96f-.18f*f), 1.16f*w, .59f*h)
            }, p)
        }
    }

    fun pearl(canvas: Canvas, x: Float, y: Float, r: Float, key: String) {
        val color = hues[key.toIntOrNull()?.mod(hues.size) ?: 0]
        val p = Paint(Paint.ANTI_ALIAS_FLAG)
        p.shader = RadialGradient(x, y, r*2.4f, color, Color.TRANSPARENT, Shader.TileMode.CLAMP)
        p.alpha = 86
        canvas.drawCircle(x, y, r*2.4f, p)
        p.alpha = 255
        p.shader = RadialGradient(x-r*.34f, y-r*.4f, r*1.54f,
            intArrayOf(Color.WHITE, color, Color.rgb(42, 84, 100), color, ink),
            floatArrayOf(0f, .33f, .78f, .94f, 1f), Shader.TileMode.CLAMP)
        canvas.drawCircle(x, y, r, p)
    }

    fun wave(canvas: Canvas, w: Float, h: Float, seed: Int) {
        canvas.drawColor(well)
        val brush = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE
            strokeWidth = w * .0015f
            shader = LinearGradient(0f, 0f, w, h, hues[seed.mod(hues.size)], focus, Shader.TileMode.CLAMP)
            alpha = 115
        }
        repeat(70) { i ->
            val f = i/70f
            val path = Path()
            for (j in 0..160) {
                val x = j / 160f
                val y = .50f + .30f*sin(x*6f+f*4f)*sin(x*PI).toFloat() + .12f*cos(9f*x+f)
                if (j == 0) path.moveTo(0f, h*y) else path.lineTo(w*x, h*y)
            }
            canvas.drawPath(path,brush)
        }
    }

    fun lake(canvas: Canvas, w: Float, h: Float, seed: Int) {
        val p = Paint(Paint.ANTI_ALIAS_FLAG)
        val tint = hues[seed.mod(hues.size)]
        val sky = Color.rgb(39, 62, 88)
        val water = Color.rgb(17, 48, 59)
        p.shader = LinearGradient(0f, 0f, 0f, h, intArrayOf(sky, tint, ink, tint, water),
            floatArrayOf(0f, .48f, .58f, .60f, 1f), Shader.TileMode.CLAMP)
        canvas.drawPaint(p)
        val sun = w*(.35f + .09f*seed.mod(4))
        p.shader = RadialGradient(sun, .45f*h, .44f*h, ink, Color.TRANSPARENT, Shader.TileMode.CLAMP)
        canvas.drawPaint(p)
        p.shader = null
        p.color = ink
        canvas.drawCircle(sun, .45f*h, h*.073f, p)
        val rng = Random(seed)
        repeat(3) { layer ->
            val phase = rng.nextFloat()*6
            val ridge = Path()
            ridge.moveTo(0f, h*.60f)
            for (i in 0..240) {
                val t = i/240f
                val wave = sin(5*t+phase) + .35f*sin(17*t+phase) + .08f*sin(72*t)
                ridge.lineTo(t*w, h*(.57f-.04f*(2-layer)+wave*.027f-abs(t-.5f)*.16f))
            }
            ridge.lineTo(w,h*.60f)
            p.color = Color.argb(90+layer*40, 18, 50, 64)
            canvas.drawPath(ridge, p)
        }
        repeat(140) {
            val depth = rng.nextFloat()
            val x = sun + (rng.nextFloat()-.5f)*(.12f+depth*.3f)*w
            val y = h*(.61f+depth*.39f)
            p.color = Color.argb((110*(1-depth)).toInt(), 249, 248, 216)
            canvas.drawLine(x,y,x+w*.045f*rng.nextFloat(),y,p)
        }
    }
}
