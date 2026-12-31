package garden.crux.home

import android.opengl.GLES30 as GL
import kotlin.math.roundToInt
import kotlin.math.sqrt

/** Orbit alone draws the forest into a small, reusable texture. Native views
 * and the animated Gyro are never part of this framebuffer. */
internal class OrbitForest(private val program: Int) {
    companion object {
        const val BRIGHTNESS = .74f
        const val SIGMA_WIDTH = .0075f

        // The [1,4,6,4,1]/16 Gaussian approximation takes three linear
        // samples per axis. Include the variance of linear upscaling when
        // choosing the texture width so the blur scales with the display.
        private const val OFFSET = 1.2f
        private const val SIDE = 5f / 16f
        val targetWidth = (sqrt(2f * SIDE * OFFSET * OFFSET + 1f / 6f) / SIGMA_WIDTH).roundToInt()
        val fragment = """#version 300 es
            precision highp float;
            in vec2 uv;
            out vec4 fragColor;
            uniform sampler2D forest;
            void main() {
                vec2 stepSize = $OFFSET / vec2(textureSize(forest, 0));
                const float side = $SIDE;
                const float weights[3] = float[3](side, 1. - 2. * side, side);
                vec3 rgb = vec3(0.);
                for (int y = -1; y <= 1; ++y)
                    for (int x = -1; x <= 1; ++x)
                        rgb += weights[x+1] * weights[y+1] *
                            texture(forest, uv + vec2(x, y) * stepSize).rgb;
                fragColor = vec4(rgb, 1.);
            }
        """
    }

    private var texture = 0
    private var framebuffer = 0
    private var available = program != 0
    var width = 0
        private set
    var height = 0
        private set

    fun begin(w: Int, h: Int): Boolean {
        if (!available || w <= 0 || h <= 0) return false
        val columns = minOf(targetWidth, w)
        val rows = (h.toFloat() * columns / w).roundToInt().coerceAtLeast(1)
        if (texture == 0) {
            val id = IntArray(1)
            GL.glGenTextures(1, id, 0)
            texture = id[0]
            GL.glBindTexture(GL.GL_TEXTURE_2D, texture)
            GL.glTexParameteri(GL.GL_TEXTURE_2D, GL.GL_TEXTURE_MIN_FILTER, GL.GL_LINEAR)
            GL.glTexParameteri(GL.GL_TEXTURE_2D, GL.GL_TEXTURE_MAG_FILTER, GL.GL_LINEAR)
            GL.glTexParameteri(GL.GL_TEXTURE_2D, GL.GL_TEXTURE_WRAP_S, GL.GL_CLAMP_TO_EDGE)
            GL.glTexParameteri(GL.GL_TEXTURE_2D, GL.GL_TEXTURE_WRAP_T, GL.GL_CLAMP_TO_EDGE)
            GL.glGenFramebuffers(1, id, 0)
            framebuffer = id[0]
        }
        GL.glBindFramebuffer(GL.GL_FRAMEBUFFER, framebuffer)
        if (columns != width || rows != height) {
            width = columns
            height = rows
            GL.glBindTexture(GL.GL_TEXTURE_2D, texture)
            GL.glTexImage2D(GL.GL_TEXTURE_2D, 0, GL.GL_RGBA8, width, height, 0, GL.GL_RGBA, GL.GL_UNSIGNED_BYTE, null)
            GL.glFramebufferTexture2D(GL.GL_FRAMEBUFFER, GL.GL_COLOR_ATTACHMENT0, GL.GL_TEXTURE_2D, texture, 0)
            if (framebuffer == 0 || GL.glCheckFramebufferStatus(GL.GL_FRAMEBUFFER) != GL.GL_FRAMEBUFFER_COMPLETE) {
                GL.glBindFramebuffer(GL.GL_FRAMEBUFFER, 0)
                available = false
                return false
            }
        }
        GL.glViewport(0, 0, width, height)
        return true
    }

    fun present(w: Int, h: Int) {
        GL.glBindFramebuffer(GL.GL_FRAMEBUFFER, 0)
        GL.glViewport(0, 0, w, h)
        GL.glUseProgram(program)
        GL.glBindTexture(GL.GL_TEXTURE_2D, texture)
        GL.glDrawArrays(GL.GL_TRIANGLES, 0, 3)
    }
}
