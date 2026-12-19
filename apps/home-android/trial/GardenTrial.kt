package garden.crux.home

import android.app.Activity
import android.graphics.*
import android.os.Bundle
import android.view.*
import android.widget.*
import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.*

/** The sample stays separate from the paired, API-owned library. */
class GardenTrial : Activity() {
    private data class State(val nav: GardenNavigation, var map: Boolean = false)
    private lateinit var state: State
    private val nav get() = state.nav
    private val items get() = nav.entries
    private lateinit var sample: JSONArray
    private lateinit var stage: FrameLayout
    private val density get() = resources.displayMetrics.density
    private fun dp(value: Int) = (density * value).roundToInt()
    private val full = ViewGroup.LayoutParams.MATCH_PARENT
    private val wrap = ViewGroup.LayoutParams.WRAP_CONTENT

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        sample = JSONArray(assets.open("sample.json").bufferedReader().use { it.readText() })
        val initial = List(sample.length()) { i ->
            val obj = sample.getJSONObject(i)
            val uses = obj.optJSONArray("uses") ?: JSONArray()
            GardenItem(i.toString(), obj.getString("title"), obj.getInt("parent").takeIf { it >= 0 }?.toString(),
                obj.optBoolean("garden"), List(uses.length()) { uses.getInt(it).toString() },
                obj.optString("description"), obj.getInt("parent") >= 0, obj.optBoolean("garden"))
        }
        state = lastNonConfigurationInstance as? State ?: State(GardenNavigation(initial))
        stage = FrameLayout(this)
        val root = object : FrameLayout(this) {
            override fun onDraw(canvas: Canvas) = Plasma.forest(canvas)
        }
        root.setWillNotDraw(false)
        root.setOnApplyWindowInsetsListener { _, insets ->
            val sides = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
            stage.setPadding(sides.left, sides.top, sides.right, sides.bottom)
            insets
        }
        root.addView(stage, full, full)
        setContentView(root)
        link=HomeLink.load(this)
        if(link!=null)connect() else render()
    }

    override fun onRetainNonConfigurationInstance(): Any = state

    @Deprecated("Trial uses legacy back dispatch on API 35")
    override fun onBackPressed() = back()

    private fun back() {
        if(connected){if(!pending){connected=false;render()};return}
        when {
            nav.canGoBack -> nav.back()
            state.map -> state.map = false
            else -> { finish(); return }
        }
        render()
    }

    private fun column() = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
    private fun row() = LinearLayout(this).apply { gravity = Gravity.CENTER_VERTICAL }
    private fun label(value: String, size: Int, tint: Int = Plasma.ink) = TextView(this).apply {
        text = value
        textSize = size.toFloat()
        setTextColor(tint)
        includeFontPadding = false
        gravity = Gravity.CENTER_VERTICAL
    }

    private fun View.action(name: String, run: () -> Unit) {
        contentDescription = name
        isFocusable = true
        setOnClickListener { run() }
        setOnFocusChangeListener { view, focused ->
            view.foreground = if (focused) Plasma.fill(Color.TRANSPARENT, dp(20).toFloat()).apply {
                setStroke(dp(2), Plasma.focus)
            } else null
        }
    }

    private fun pill(name: String, selected: Boolean = false, run: () -> Unit) =
        label(name, 16).apply {
            gravity = Gravity.CENTER
            setPadding(dp(17), 0, dp(17), 0)
            background = Plasma.fill(if (selected) Plasma.active else Color.TRANSPARENT, dp(24).toFloat())
            isSelected = selected
            action(name, run)
        }

    private fun pearl(item: GardenItem, radius: Float) = object : View(this) {
        override fun onDraw(canvas: Canvas) {
            Plasma.pearl(canvas, width/2f, height/2f, density * radius, item.id)
        }
    }

    private fun select(item: GardenItem) {
        nav.select(item.id)
        render()
    }

    private fun children(item: GardenItem) = items.filter { it.parent == item.id }

    private fun listEntry(item: GardenItem) = row().apply {
        val subtitle = if (item.garden) "${children(item).size} items"
            else sample.getJSONObject(item.id.toInt()).getString("type")
        setPadding(dp(6), dp(13), dp(18), dp(13))
        addView(pearl(item, 10f), dp(57), dp(52))
        val copy = column()
        copy.addView(label(item.title, 18))
        copy.addView(label(subtitle, 14, Plasma.muted).apply { setPadding(0,dp(4),0,0) })
        addView(copy, LinearLayout.LayoutParams(0,wrap,1f))
        addView(label("›", 26, Plasma.muted))
        action(item.title) { select(item) }
    }

    private fun choose(title: String, options: List<GardenItem>, action: (GardenItem) -> Unit) {
        val titles = options.map { item -> nav.path(item.id).joinToString(" › ") { it.title } }.toTypedArray()
        android.app.AlertDialog.Builder(this).setTitle(title)
            .setItems(titles) { _, index -> action(options[index]); render() }
            .setNegativeButton("Cancel", null).show()
    }

    private fun search(query: String) {
        val results = nav.matches(query)
        choose(if (results.isEmpty()) "No results" else "Results", results) { nav.select(it.id) }
    }

    private fun editTags() {
        val tags = EditText(this).apply {
            setText(nav.current.tags.joinToString(", "))
            hint = "Tags, separated by commas"
        }
        val dialog = android.app.AlertDialog.Builder(this).setTitle("Tags").setView(tags)
            .setNegativeButton("Cancel",null).setPositiveButton("Save",null).show()
        dialog.getButton(android.app.AlertDialog.BUTTON_POSITIVE).setOnClickListener {
            if (nav.updateTags(tags.text.toString())) { dialog.dismiss(); render() }
            else tags.error = "Use letters a–z, numbers or hyphens, up to 50 characters per tag."
        }
    }

    private fun actions(anchor: View) {
        val destinations = items.filter { nav.propose("move", nav.selection, it.id) != null }
        PopupMenu(this, anchor).apply {
            menu.add("Connect to Home").setOnMenuItemClickListener {connect();true}
            menu.add("Search Files").setOnMenuItemClickListener {
                val query = EditText(this@GardenTrial).apply { hint = "Title, text or #tag"; setSingleLine() }
                android.app.AlertDialog.Builder(this@GardenTrial).setTitle("Search Files").setView(query)
                    .setPositiveButton("Search") { _, _ ->
                        search(query.text.toString())
                    }.setNegativeButton("Cancel", null).show()
                true
            }
            if (nav.current.modifiable) menu.add("Tags").setOnMenuItemClickListener { editTags(); true }
            if (destinations.isNotEmpty()) menu.add("Move to").setOnMenuItemClickListener {
                choose("Move to", destinations) { nav.move(nav.selection,it.id) }
                true
            }
            if (nav.current.modifiable) menu.add("Move to Trash").setOnMenuItemClickListener {
                android.app.AlertDialog.Builder(this@GardenTrial).setMessage("Move ${nav.current.title} to Trash?")
                    .setPositiveButton("Move to Trash") { _, _ -> nav.trashCurrent(); render() }
                    .setNegativeButton("Cancel",null).show()
                true
            }
            if (nav.recoverable.isNotEmpty()) menu.add("Restore").setOnMenuItemClickListener {
                choose("Restore", nav.recoverable) { nav.restore(it.id) }
                true
            }
            show()
        }
    }

    private fun render() {
        val item = nav.current
        val page = column().apply { setPadding(dp(20),dp(16),dp(20),dp(30)) }
        fun gap(height: Int) = page.addView(Space(this), full, dp(height))
        val header = row()
        if (nav.canGoBack || state.map) {
            header.addView(pill("Back") { back() }.apply {
                background = Plasma.fill(Plasma.panel,dp(24).toFloat())
            }, wrap, dp(48))
        }
        header.addView(Space(this), LinearLayout.LayoutParams(0,1,1f))
        if (!nav.previewing) {
            val more = pill("⋯") {}
            more.action("File actions") { actions(more) }
            header.addView(more,dp(48),dp(48))
            val modes = row()
            modes.background = Plasma.fill(Plasma.well, dp(26).toFloat())
            for (map in listOf(false,true)) {
                modes.addView(pill(if (map) "Atlas" else "Browse", state.map==map) {
                    state.map=map
                    render()
                }, wrap, dp(48))
            }
            header.addView(modes)
        }
        page.addView(header, full, dp(50))
        gap(36)
        val path = nav.path(item.id).dropLast(1)
        val context = if (nav.previewing) "Preview" else path.joinToString("   ›   ") { it.title }.ifEmpty { "Files" }
        page.addView(label(context, 15, Plasma.muted))
        gap(9)
        page.addView(label(item.title, 35).apply {
            typeface = Typeface.DEFAULT
            isAccessibilityHeading = true
        })
        gap(24)
        when {
            nav.previewing -> {
                val cover = object : View(this) {
                    override fun onDraw(canvas: Canvas) {
                        val data = sample.getJSONObject(item.id.toInt())
                        if (data.optString("type") == "Film")
                            Plasma.lake(canvas, width.toFloat(), height.toFloat(), item.title.hashCode())
                        else Plasma.wave(canvas, width.toFloat(), height.toFloat(), item.title.hashCode())
                    }
                }
                cover.background = Plasma.fill(Plasma.panel, dp(25).toFloat())
                cover.clipToOutline = true
                page.addView(cover,full,dp(255))
                gap(26)
                page.addView(label(sample.getJSONObject(item.id.toInt()).getString("description"),21).apply {
                    typeface = Typeface.DEFAULT
                    setLineSpacing(0f,1.2f)
                })
            }
            state.map -> {
                val tabs=row().apply { background=Plasma.fill(Plasma.well,dp(25).toFloat()) }
                for (mode in GardenNavigation.AtlasMode.values()) {
                    tabs.addView(pill(if(mode==GardenNavigation.AtlasMode.GRAPH) "Graph" else "Meta",nav.atlasMode==mode) {
                        nav.atlasMode=mode
                        render()
                    },LinearLayout.LayoutParams(0,dp(48),1f))
                }
                page.addView(tabs,full,wrap)
                gap(16)
                if (nav.atlasMode==GardenNavigation.AtlasMode.META) {
                    val info=nav.metadata
                    val panel=column().apply {
                        background=Plasma.fill(Plasma.panel,dp(26).toFloat())
                        setPadding(dp(22),dp(22),dp(22),dp(22))
                    }
                    panel.addView(pearl(info.item,15f),dp(78),dp(78))
                    panel.addView(label(sample.getJSONObject(item.id.toInt()).optString("type","Folder"),19))
                    info.parent?.let { parent -> panel.addView(listEntry(parent),full,wrap) }
                    panel.addView(label("Connections   "+info.connections,16,Plasma.muted))
                    info.item.tags.forEach { label ->
                        panel.addView(pill("#"+label) { search("#"+label) },wrap,dp(48))
                    }
                    info.item.text?.takeIf { it.isNotBlank() }?.let {
                        panel.addView(label(it,18).apply { setPadding(0,dp(19),0,0) })
                    }
                    page.addView(panel,full,wrap)
                    gap(22)
                } else page.addView(neighborhood(item), full, dp(404))
                if (!item.garden) page.addView(pill("Open",true) { nav.openPreview(); render() },full,dp(52))
            }
            else -> {
                if (!item.garden) {
                    page.addView(pill("Open",true) { nav.openPreview(); render() },full,dp(52))
                    gap(28)
                }
                val group = if (item.garden) children(item) else nav.linked
                if (!item.garden && group.isNotEmpty()) {
                    page.addView(label("Connections",17,Plasma.muted))
                    gap(12)
                }
                if (group.isNotEmpty()) {
                    val list = column()
                    list.background = Plasma.fill(Plasma.panel,dp(28).toFloat())
                    group.forEach { list.addView(listEntry(it), full, wrap) }
                    page.addView(list,full,wrap)
                }
            }
        }
        stage.removeAllViews()
        stage.addView(ScrollView(this).apply { addView(page, full, wrap) }, full, full)
    }

    private var link:HomeLink?=null
    private var connected=false
    private var liveMode="Files"
    private var snapshot:JSONObject?=null
    private var liveId=""
    private var at=0
    private var pending=false
    private var group=0

    private fun exchange(task:()->Unit) {
        if(pending)return
        pending=true
        Thread {
            val result=runCatching(task)
            runOnUiThread {
                pending=false
                if(isDestroyed || isFinishing)return@runOnUiThread
                val error=result.exceptionOrNull()
                if(error!=null){
                    val message=when((error as? HomeLink.Failure)?.status){
                        403->"Access expired or revoked. Pair again from Home."
                        409->"Files changed. Copy your draft and refresh before trying again."
                        422->"Check your changes and try again."
                        else->"Couldn’t reach Home. Check the code, Wi-Fi and desktop app."
                    }
                    Toast.makeText(this,message,Toast.LENGTH_LONG).show()
                    if(snapshot==null && link!=null)showLive()
                }else showLive()
            }
        }.start()
    }
    private fun readLive(id:String="",start:Int=0) {
        val data=link!!.call("/api/shelf?id="+android.net.Uri.encode(id)+"&start="+start)
        data.getJSONArray("items")
        snapshot=data;liveId=id;at=start;group=0
    }
    private fun connect() {
        if(link!=null){connected=true;exchange{readLive()};return}
        val code=EditText(this).apply {
            hint="Pairing code"
            inputType=android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_VARIATION_PASSWORD
            isSaveEnabled=false
        }
        android.app.AlertDialog.Builder(this).setTitle("Connect to Home")
            .setMessage("On the same Wi-Fi, open Home in your desktop browser. Choose Devices and paste your private code here.")
            .setView(code).setNegativeButton("Cancel",null)
            .setPositiveButton("Pair device"){_,_->val value=code.text.toString()
                exchange { link=HomeLink.pair(this,value);connected=true;readLive() }
            }.show()
    }
    private fun editLive(item:GardenItem,op:String) {
        val revision=snapshot!!.getString("revision")
        val title=EditText(this).apply {hint="Name"}
        val text=EditText(this).apply {
            hint=if(op=="syncTags")"Tags, separated by commas" else "Note"
            setText(when(op){"edit"->item.text;"syncTags"->item.tags.joinToString(", ");else->""})
            minLines=3
        }
        val form=column()
        if(op=="create")form.addView(title)
        form.addView(text)
        val dialog=android.app.AlertDialog.Builder(this).setView(form)
            .setNegativeButton("Cancel",null).setPositiveButton("Save",null).show()
        dialog.getButton(android.app.AlertDialog.BUTTON_POSITIVE).setOnClickListener {
            val input=JSONObject().put("op",op).put("id",item.id).put("parent",item.parent)
                .put("text",text.text.toString()).put("revision",revision)
                .put("garden",false).put("title",title.text.toString())
            exchange {
                link!!.call("/api/shelf",input)
                runOnUiThread { if(!isDestroyed)dialog.dismiss() }
                snapshot=null
                readLive(item.id)
            }
        }
    }
    private fun showLive() {
        val page=column().apply {setPadding(dp(20),dp(16),dp(20),dp(28))}
        fun control(name:String,action:()->Unit) = page.addView(pill(name,true,action),full,dp(50))
        fun gap()=page.addView(Space(this),full,dp(15))
        val data=snapshot
        if(data!=null){
            val rows=data.getJSONArray("items")
            val all=List(rows.length()){i->
                val o=rows.getJSONObject(i)
                val tags=o.optJSONArray("tags")?:JSONArray()
                GardenItem(o.getString("id"),o.getString("title"),if(o.isNull("parent"))null else o.getString("parent"),
                    o.getBoolean("garden"),emptyList(),if(o.isNull("text"))null else o.getString("text"),
                    o.optBoolean("modifiable"),o.optBoolean("canCreate"),List(tags.length()){tags.getString(it)})
            }
            val item=all.find{it.id==liveId}?:all.first()
            val children=all.filter{it.parent==item.id}
            val head=row()
            if(item.parent!=null) head.addView(pill("Up"){exchange{readLive(item.parent)}},wrap,dp(48))
            for(mode in listOf("Files","Graph","Meta")){
                head.addView(pill(mode,mode==liveMode){if(!pending){liveMode=mode;showLive()}},LinearLayout.LayoutParams(0,dp(48),1f))
            }
            page.addView(head)
            gap();page.addView(label(item.title,30));gap()
            if(liveMode=="Graph"){
                val nearby=all.filter{it.id==item.parent}+children
                page.addView(neighborhood(item,nearby.drop(group).take(6)){next->
                    if(next==item) {liveMode="Meta";showLive()}else exchange{readLive(next.id)}
                },full,dp(380))
                if(group>0)control("Previous group"){group-=6;showLive()}
                if(group+6<nearby.size)control("Next group"){group+=6;showLive()}
            }else{
                if(liveMode=="Meta")page.addView(label(if(item.garden)"Folder" else if(item.text!=null)"Note" else "File",17))
                if(item.tags.isNotEmpty())page.addView(label(item.tags.joinToString(" "){"#"+it},16,Plasma.muted))
                if(item.text!=null)page.addView(label(item.text,19).apply{setTextIsSelectable(true)})
                gap()
                if(link?.edit==true){
                    if(item.canCreate)control("New note"){editLive(item,"create")}
                    if(item.modifiable && item.text!=null)control("Edit note"){editLive(item,"edit")}
                    if(item.modifiable){gap();control("Tags"){editLive(item,"syncTags")}}
                }
                if(liveMode=="Files")for(child in children){
                    gap()
                    val cell=row().apply{
                        background=Plasma.fill(Plasma.panel,dp(20).toFloat())
                        addView(pearl(child,10f),dp(48),dp(52))
                        addView(label(child.title,18))
                        action(child.title){exchange{readLive(child.id)}}
                    }
                    page.addView(cell,full,wrap)
                }
            }
            data.optJSONObject("shelf")?.let{p->
                val step=p.getInt("limit")
                if(item.garden && at>0)control("Previous"){exchange{readLive(item.id,maxOf(0,at-step))}}
                if(item.garden && at+step<p.getInt("total"))control("Next"){exchange{readLive(item.id,at+step)}}
            }
        }
        gap();control("Refresh"){exchange{readLive(liveId,at)}}
        gap();control("Forget on this phone"){if(!pending){HomeLink.forget(this);link=null;snapshot=null;connected=false;render()}}
        stage.removeAllViews()
        stage.addView(ScrollView(this).apply {addView(page,full,wrap)},full,full)
    }

    /** One hop, with a distinct line for references across branches. */
    private fun neighborhood(center: GardenItem, nearby:List<GardenItem> = nav.neighborhood,
                             tap:((GardenItem)->Unit)?=null): View {
        val nodes = nearby + center
        // Project a tilted circle. Depth affects both the projected position and pearl size.
        val points = nodes.indices.map { i ->
            if (i == nearby.size) return@map Triple(0f,0f,1f)
            val angle = 2*PI*i/nearby.size - PI/2
            val scale = 1f/(1f-.13f*sin(angle).toFloat())
            Triple(cos(angle).toFloat()*.32f*scale, sin(angle).toFloat()*.336f*scale,scale)
        }
        return object : ViewGroup(this) {
            init {
                setWillNotDraw(false)
                for ((i, item) in nodes.withIndex()) {
                    val active = item.id == center.id
                    val node = column()
                    // Draw the glow on the map itself so it can extend beyond the hit area.
                    node.addView(Space(context), full, dp(62))
                    if (!active) {
                        val caption = label(item.title,14).apply {
                            gravity = Gravity.CENTER
                            setShadowLayer(dp(6).toFloat(),0f,0f,Color.BLACK)
                        }
                        node.addView(caption, if (points[i].second < -.01f) 0 else 1,
                            LinearLayout.LayoutParams(full,wrap))
                    }
                    node.action(item.title) {
                        if(tap!=null)tap(item) else if (active) { state.map=false; render() } else select(item)
                    }
                    node.isSelected = active
                    addView(node)
                }
            }
            override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
                val w = MeasureSpec.getSize(widthMeasureSpec)
                setMeasuredDimension(w, MeasureSpec.getSize(heightMeasureSpec))
                for (i in nodes.indices) {
                    val span = if (i == nearby.size) w/2 else w/3
                    getChildAt(i).measure(MeasureSpec.makeMeasureSpec(span,MeasureSpec.EXACTLY),
                        MeasureSpec.makeMeasureSpec(0,MeasureSpec.UNSPECIFIED))
                }
            }
            override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
                for ((i, p) in points.withIndex()) {
                    val child = getChildAt(i)
                    val x = (width*(.5f+p.first)).roundToInt()-child.measuredWidth/2
                    val above = if (p.second < -.01f) child.measuredHeight-dp(62) else 0
                    val y = (height*(.46f+p.second)).roundToInt()-dp(31)-above
                    child.layout(x,y,x+child.measuredWidth,y+child.measuredHeight)
                }
            }
            override fun onDraw(canvas: Canvas) {
                val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {strokeWidth = density}
                for ((i, item) in nearby.withIndex()) {
                    val point = points[i]
                    paint.color = if (item.id == center.parent || item.parent == center.id) Plasma.stem else Plasma.link
                    canvas.drawLine(width*.5f,height*.46f,width*(.5f+point.first),height*(.46f+point.second),paint)
                }
                for ((i, p) in points.withIndex()) {
                    val radius = if (i == nearby.size) 25f else 13f*p.third
                    Plasma.pearl(canvas,width*(.5f+p.first),height*(.46f+p.second),radius*density,nodes[i].id)
                }
            }
        }
    }
}
