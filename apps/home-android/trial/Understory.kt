package garden.crux.home

import android.animation.ValueAnimator
import android.content.Context
import android.opengl.GLES30 as GL
import android.opengl.GLSurfaceView
import android.view.Choreographer
import android.view.View
import javax.microedition.khronos.egl.EGLConfig
import javax.microedition.khronos.opengles.GL10
import kotlin.math.exp
import kotlin.math.min
import kotlin.math.sqrt

/** Draw behind native views. No GL work is scheduled while Home is paused. */
internal class Understory(context: Context) : GLSurfaceView(context), Choreographer.FrameCallback {
    private val clock = Choreographer.getInstance()
    private val scene = Scene()
    private var running = false
    private var previous = 0L
    private var still = false
    private var soft = false

    fun appearance(profile: PhoneProfile?) {
        scene.slowGyro = profile?.slowGyro == true
        if (scene.pearl != (profile?.pearl == true)) {
            scene.pearl = profile?.pearl == true
            requestRender()
        }
        val newSoft = profile?.soft == true
        val newStill = profile?.still == true
        if (newSoft == soft && newStill == still) return
        soft = newSoft
        still = newStill
        resize(width, height)
        clock.removeFrameCallback(this)
        if (running && hasWindowFocus() && !scene.still) clock.postFrameCallback(this)
    }

    fun light(style: LightingStyle, weather: GardenWeather = GardenWeather.CLEAR) {
        scene.target = style.light
        scene.weather = weather
        requestRender()
    }

    private var hero = false
    private var inset = 0
    init {
        setEGLContextClientVersion(3)
        setRenderer(scene)
        renderMode = RENDERMODE_WHEN_DIRTY
        importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
    }

    fun layoutScene(visible: Boolean, top: Int, orbit: Boolean) {
        scene.orbit = orbit
        hero = visible
        inset = top
        update()
    }

    private fun update() {
        if (width == 0 || height == 0) return
        val d = resources.displayMetrics.density
        scene.center = (inset + 130*d) / height
        scene.radius = if (hero) min(.18f*width,74*d)/width else 0f
        scene.still = still || !ValueAnimator.areAnimatorsEnabled()
        requestRender()
    }

    override fun onSizeChanged(w:Int,h:Int,oldw:Int,oldh:Int) {
        super.onSizeChanged(w,h,oldw,oldh)
        resize(w,h)
    }

    private fun resize(w: Int, h: Int) {
        if (w<=0 || h<=0) return
        val scale=min(1.0,sqrt((if (soft) 260000.0 else 900000.0)/w/h))
        holder.setFixedSize((w*scale).toInt(),(h*scale).toInt())
        update()
    }

    override fun onResume() {
        super.onResume()
        if(running)return
        running=true
        previous=0
        update()
        clock.postFrameCallback(this)
    }

    override fun onPause() {
        running=false
        clock.removeFrameCallback(this)
        super.onPause()
    }

    override fun onWindowFocusChanged(focused:Boolean) {
        super.onWindowFocusChanged(focused)
        clock.removeFrameCallback(this)
        if(running && focused)clock.postFrameCallback(this)
    }

    override fun doFrame(ns:Long) {
        if(!running)return
        if(ns-previous>=32000000L) {
            previous=ns
            scene.still=still || !ValueAnimator.areAnimatorsEnabled()
            requestRender()
        }
        if(!scene.still)clock.postFrameCallback(this)
    }

    private inner class Scene : Renderer {
        @Volatile var center=.23f
        @Volatile var radius=0f
        @Volatile var still=false
        @Volatile var orbit = false
        private var forest: OrbitForest? = null
        private var width=0
        private var height=0
        private var last=0L
        @Volatile var slowGyro=false
        @Volatile var pearl=false
        private var character=0
        private var gyroTime=0f
        private var elapsed=0f
        private var size=0f
        private var program=0
        private var frame=0
        private var anchor=0
        private var sky=0
        private var climate=0
        private val precipitation=FloatArray(4)
        @Volatile var weather=GardenWeather.CLEAR
        @Volatile var target = floatArrayOf(0f,0f,.08f,.28f,.22f,0f)
        private val current = target.clone()

        private fun link(fragment: String): Int {
            val program=GL.glCreateProgram()
            fun attach(type:Int,text:String) {
                val shader=GL.glCreateShader(type)
                GL.glShaderSource(shader,text)
                GL.glCompileShader(shader)
                GL.glAttachShader(program,shader)
                GL.glDeleteShader(shader)
            }
            attach(GL.GL_VERTEX_SHADER,"""#version 300 es
                out vec2 uv;
                void main(){
                    uv=vec2(gl_VertexID==1?2.:0.,gl_VertexID==2?2.:0.);
                    gl_Position=vec4(uv*2.-1.,0.,1.);
                }
            """)
            attach(GL.GL_FRAGMENT_SHADER,fragment)
            GL.glLinkProgram(program)
            val status=IntArray(1)
            GL.glGetProgramiv(program,GL.GL_LINK_STATUS,status,0)
            if(status[0]==0) {
                android.util.Log.w("Understory",GL.glGetProgramInfoLog(program))
                GL.glDeleteProgram(program)
                return 0
            }
            return program
        }

        override fun onSurfaceCreated(unused:GL10?, config:EGLConfig?) {
            GL.glClearColor(.02f,.09f,.08f,1f)
            forest = null
            program = link(context.assets.open("plasma.frag").bufferedReader().use{it.readText()})
            if (program == 0) return
            frame=GL.glGetUniformLocation(program,"frame")
            anchor=GL.glGetUniformLocation(program,"anchor")
            character=GL.glGetUniformLocation(program,"character")
            sky=GL.glGetUniformLocation(program,"sky")
            climate=GL.glGetUniformLocation(program,"climate")
            last=0L
        }

        override fun onSurfaceChanged(unused:GL10?,w:Int,h:Int) {
            width=w
            height=h
            GL.glViewport(0,0,w,h)
        }

        override fun onDrawFrame(unused:GL10?) {
            if(program==0){GL.glClear(GL.GL_COLOR_BUFFER_BIT);return}
            val now=System.nanoTime()
            val dt=if(last==0L||still)0f else min(.08f,(now-last)*1e-9f)
            last=now
            elapsed+=dt
            gyroTime+=dt*(if(slowGyro) .5f else 1f)
            val inOrbit = orbit
            if (inOrbit && forest == null) forest = OrbitForest(link(OrbitForest.fragment))
            val blur = if (inOrbit) forest?.takeIf { it.begin(width, height) } else null
            size=if(inOrbit) 0f else if(dt==0f)radius else size+(radius-size)*(1f-exp(-14f*dt))
            GL.glUseProgram(program)
            GL.glUniform4f(frame,(blur?.width ?: width).toFloat(),(blur?.height ?: height).toFloat(),
                elapsed,if(size*width>3)size*width else 0f)
            val light=target
            for(i in current.indices)current[i]=if(dt==0f)light[i] else
                current[i]+(light[i]-current[i])*(1f-exp(-7f*dt))
            GL.glUniform4f(anchor,.5f,center,current[0],current[1])
            GL.glUniform4f(character,gyroTime,if(pearl) .82f else 0f,0f,0f)
            GL.glUniform4fv(sky,1,current,2)
            weather.advance(precipitation, dt, dt == 0f)
            GL.glUniform4fv(climate,1,precipitation,0)
            GL.glDrawArrays(GL.GL_TRIANGLES,0,3)
            blur?.present(width, height)
        }
    }
}
