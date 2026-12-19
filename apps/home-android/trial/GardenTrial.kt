package garden.crux.home

import android.app.Activity
import android.graphics.*
import android.os.Bundle
import android.view.*
import android.widget.*
import org.json.JSONArray
import kotlin.math.*

/** Offline compact interaction trial. All data comes from the bundled Qt sample. */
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
        render()
    }

    override fun onRetainNonConfigurationInstance(): Any = state

    @Deprecated("Trial uses legacy back dispatch on API 35")
    override fun onBackPressed() = back()

    private fun back() {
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

    /** One hop, with a distinct line for references across branches. */
    private fun neighborhood(center: GardenItem): View {
        val nearby = nav.neighborhood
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
                        if (active) { state.map=false; render() } else select(item)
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
