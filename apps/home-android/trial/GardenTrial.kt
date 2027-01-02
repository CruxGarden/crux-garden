package garden.crux.home

import android.app.Activity
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.*
import android.os.Bundle
import android.os.SystemClock
import android.util.TypedValue
import android.view.*
import android.widget.*
import org.json.JSONArray
import org.json.JSONObject
import java.time.LocalTime
import kotlin.math.*

/** The sample stays separate from the paired, API-owned library. */
class GardenTrial : Activity() {
    private data class State(val nav: GardenNavigation, var map: Boolean = false)
    private lateinit var state: State
    private val nav get() = state.nav
    private val items get() = nav.entries
    private lateinit var sample: JSONArray
    private val forest by lazy { ForestAudio(this) }
    private var scene: Understory? = null
    private val marks by lazy { PlasmaMarks(assets) }
    private val palettes by lazy {
        JSONObject(assets.open("lighting.json").bufferedReader().use { it.readText() })
    }
    private val stops by lazy {
        val rows = JSONArray(assets.open("solar.json").bufferedReader().use { it.readText() })
        List(rows.length()) { i ->
            val row = rows.getJSONArray(i)
            SolarStop(row.getDouble(0), row.getString(1))
        }.also { values ->
            check(values.first().hour == 0.0 && values.last().hour == 24.0)
            check(values.zipWithNext().all { (a, b) -> a.hour < b.hour } && values.all { palettes.has(it.key) })
        }
    }
    private var lighting = GardenLighting.NIGHT
    private var weather=GardenWeather.CLEAR
    private val night by lazy { resolve(GardenLighting.NIGHT, GardenWeather.CLEAR) }
    private var pairedStyle: LightingStyle? = null
    private val style get() = if (connected) pairedStyle ?: night else night
    private fun resolve(mode: GardenLighting, condition: GardenWeather): LightingStyle {
        val hour = mode.hour(LocalTime.now().toSecondOfDay() / 3600.0)
        return LightingStyle(palettes, condition, SolarBlend(stops, hour))
    }
    private fun clockChanged() {
        if (!connected || lighting != GardenLighting.LOCAL) return
        val previous = style
        val next = resolve(lighting, weather)
        pairedStyle = next
        household?.style = next
        next.replace(previous, stage)
        forest.mix(next, link?.profile)
        scene?.light(next, weather) ?: stage.rootView.invalidate()
    }
    private val clock = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) = clockChanged()
    }
    private var hero = false
    private var orbitForest = false
    private fun layoutForest(orbit: Boolean = false) {
        if (orbitForest != orbit) {
            orbitForest = orbit
            // A SurfaceView is composed behind this stage. Darken only its
            // background, keeping the native pager and labels at full light.
            stage.background = if (orbit) android.graphics.drawable.ColorDrawable(
                Color.argb(1f - OrbitForest.BRIGHTNESS, 0f, 0f, 0f)
            ) else null
            if (scene == null) (stage.parent as View).invalidate()
        }
        scene?.layoutScene(hero, stage.paddingTop, orbit)
    }
    private var familyVisits: PhoneVisits? = null
    private var policyTicket = 0
    private var profileSource: JSONObject? = null

    private fun bindVisits(allow: Boolean) {
        val scope = link?.visitScope
        if (!allow || familyVisits?.scope != scope) {
            familyVisits?.destroy()
            familyVisits = null
        }
        if (allow && familyVisits == null) familyVisits = PhoneVisits(this, scope) { style }
        if (resumed) familyVisits?.resume()
    }

    private fun applyProfile(profile: PhoneProfile?) {
        val owner = link ?: return
        if (owner.profile?.id != profile?.id) forest.stop()
        owner.profile = profile
        scene?.appearance(profile)
        if (owner.profileName != null || profile != null) {
            lighting = GardenLighting.entries.firstOrNull { it.key == profile?.light } ?: GardenLighting.NIGHT
            weather = GardenWeather.entries.firstOrNull { it.name.lowercase() == profile?.weather } ?: GardenWeather.CLEAR
        }
        bindVisits(snapshot != null && interruption == null && (profile?.visits ?: (owner.profileName == null)))
    }

    private fun resumeVisits() {
        val owner = link
        if (owner != null && (snapshot == null || interruption != null)) return bindVisits(false)
        if (owner == null || owner.profileName == null && owner.profile == null) {
            if (familyVisits == null) bindVisits(true) else familyVisits?.resume()
            return
        }
        val ticket = ++policyTicket
        Thread {
            val reply = runCatching { owner.call("/api/shelf?view=files").optJSONObject("profileSettings") }
            val profile = PhoneProfile.read(reply.getOrNull())
            runOnUiThread {
                if (owner !== link || !resumed || ticket != policyTicket || isDestroyed) return@runOnUiThread
                if (profile == null || profile.id != owner.profile?.id) {
                    bindVisits(false)
                    val status = (reply.exceptionOrNull() as? HomeLink.Failure)?.status
                    if (!pending && (status == 401 || status == 403 || profile != null)) {
                        household?.clear()
                        household = null
                        owner.history.clear()
                        interruptHome(revoked = true)
                        showLive()
                    }
                    return@runOnUiThread
                }
                val changed = profile != owner.profile
                applyProfile(profile)
                if (!changed) return@runOnUiThread
                if (household == null && !pending && exploring && originalReader == null && filePreview == null && builderDialog == null && versionDialog == null) return@runOnUiThread showLive(retheme = true)
                val old = style
                val next = resolve(lighting, weather)
                pairedStyle = next
                household?.style = next
                next.replace(old, stage)
                forest.mix(next, link?.profile)
                scene?.light(next, weather) ?: stage.rootView.invalidate()
            }
        }.start()
    }
    private var resumed = false
    private var returnToPlayer: (() -> Unit)? = null
    private var playerTitle: String? = null
    private var noteCopy: NoteCopy? = null
    private var originalReader: OriginalReader? = null
    private val playbackPositions = PlaybackPositions()
    private var filePreview: PhonePreview? = null
    private var versionDialog: android.app.AlertDialog? = null
    private var builderDialog: android.app.AlertDialog? = null
    private fun closePreview() {
        versionDialog?.dismiss()
        versionDialog = null
        originalReader?.close()
        originalReader = null
        filePreview?.close()
        filePreview = null
    }
    private companion object { const val COPY_NOTE = 912 }
    override fun onResume() {
        super.onResume()
        resumed = true
        resumeVisits()
        registerReceiver(clock, IntentFilter().apply {
            addAction(Intent.ACTION_TIME_TICK)
            addAction(Intent.ACTION_TIME_CHANGED)
            addAction(Intent.ACTION_TIMEZONE_CHANGED)
        })
        clockChanged()
        scene?.onResume()
        household?.resume()
        updateDueCount()
    }
    override fun onPause() {
        forest.stop()
        resumed = false
        returnToPlayer = null
        playerTitle = null
        motion.clear()
        closePreview()
        policyTicket++
        familyVisits?.pause()
        hideDueCount()
        unregisterReceiver(clock)
        household?.clear()
        scene?.onPause()
        super.onPause()
    }
    override fun onStop() {
        invitationField?.text?.clear()
        familyVisits?.stop()
        super.onStop()
    }
    override fun onDestroy() {
        motion.clear()
        builderDialog?.dismiss()
        familyVisits?.destroy()
        super.onDestroy()
    }
    private var importing: PhoneImport? = null
    private fun selectFiles(id: String, title: String, revision: String) {
        if (pending || importing != null) return
        importing = PhoneImport(link ?: return, id, title, revision)
        try {
            startActivityForResult(PhoneImport.picker(), PhoneImport.REQUEST)
        } catch (_: android.content.ActivityNotFoundException) {
            importing = null
            Toast.makeText(this, "File picker unavailable.", Toast.LENGTH_LONG).show()
        }
    }

    private fun reviewFiles(result: Intent?) {
        val target = importing ?: return
        importing = null
        fun current() = link === target.home && !pending && liveId == target.folder &&
            snapshot?.optString("revision") == target.revision && snapshot?.optBoolean("canImport") == true
        if (result == null || !current()) return
        val selection = PhoneImport.selection(result)
        if (selection.isEmpty() || selection.any { it.authority?.startsWith(packageName) != false }) {
            Toast.makeText(this, "Choose up to 500 documents from Files.", Toast.LENGTH_LONG).show()
            return
        }
        android.app.AlertDialog.Builder(this).setTitle("Import into " + target.title + "?")
            .setMessage("Send a copy to Home. Files selected: " + selection.size)
            .setNegativeButton("Cancel", null)
            .setPositiveButton("Import") { _, _ ->
                if (current()) {
                    Toast.makeText(this, "Importing…", Toast.LENGTH_SHORT).show()
                    exchange {
                        val message = try {
                            target.send(contentResolver, selection)
                        } catch (_: Exception) {
                            "Import unconfirmed. Check the folder before trying again."
                        }
                        runOnUiThread { Toast.makeText(this, message, Toast.LENGTH_LONG).show() }
                        target.home.history.clear()
                        readLive(target.folder)
                    }
                }
            }.showStyled(style)
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == PhoneImport.REQUEST) return reviewFiles(data.takeIf { resultCode == RESULT_OK })
        val uri = data?.data?.takeIf { resultCode == RESULT_OK }
        if (requestCode == ProfilePanel.PICK_FILE) {
            (household as? ProfilePanel)?.picked(uri)
            return
        }
        if (requestCode == COPY_NOTE) {
            val copy = noteCopy ?: return
            noteCopy = null
            if (uri != null) writeNoteCopy(copy, uri)
        } else familyVisits?.document(requestCode, uri)
    }
    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (::stage.isInitialized) {
            if (hasFocus) updateDueCount() else hideDueCount()
        }
    }
    private lateinit var stage: FrameLayout
    private val motion by lazy { RouteMotion(stage) }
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
            override fun onDraw(canvas: Canvas) = Plasma.forest(canvas, style, orbitForest)
        }
        val manager=getSystemService(android.app.ActivityManager::class.java)
        if(manager.deviceConfigurationInfo.reqGlEsVersion>=0x30000){
            scene=Understory(this).also {root.addView(it,full,full)}
        }else root.setWillNotDraw(false)
        root.setOnApplyWindowInsetsListener { _, insets ->
            val sides = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
            stage.setPadding(sides.left, sides.top, sides.right, sides.bottom)
            layoutForest(orbitForest)
            insets
        }
        root.addView(stage, full, full)
        setContentView(root)
        val savedLight = getPreferences(MODE_PRIVATE).getString("light", null)
        lighting = GardenLighting.entries.firstOrNull { it.key == savedLight } ?: GardenLighting.NIGHT
        val savedWeather=getPreferences(MODE_PRIVATE).getString("weather",null)
        weather=GardenWeather.entries.firstOrNull{it.name==savedWeather} ?: GardenWeather.CLEAR
        link=HomeLink.load(this)
        if (link?.profileName != null) {
            lighting = GardenLighting.NIGHT
            weather = GardenWeather.CLEAR
        }
        if(link!=null)connect() else render()
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        familyVisits?.permission(requestCode, grantResults.singleOrNull() == android.content.pm.PackageManager.PERMISSION_GRANTED)
        // A permission dialog may pause the app. Never start a microphone from a late grant.
        if (requestCode == PhoneSpeech.PERMISSION && household != null) {
            val allowed = grantResults.firstOrNull() == android.content.pm.PackageManager.PERMISSION_GRANTED
            Toast.makeText(this, if (allowed) "Choose Ask Gyro, then Speak to start listening."
                else "Microphone access denied. You can still type or use the manual controls.",
                Toast.LENGTH_LONG).show()
        }
    }

    override fun onRetainNonConfigurationInstance(): Any = state

    @Deprecated("Trial uses legacy back dispatch on API 35")
    override fun onBackPressed() = back()

    private var household: HouseholdPanel? = null
    private fun openCalendar(ask: Boolean = false) = openPanel { host, owner, colors, close ->
        CalendarPanel(host, owner, colors, close, filesDue, ask)
    }
    private fun switchGyro(local: Boolean, scope: String?, panel: PanelLocation? = null) {
        household?.clear()
        household = null
        if (local) openProfile(false, scope, panel) else openReader(false, scope, panel)
    }

    private fun visitFromGyro() {
        // The isolated Visit dialog takes focus. HouseholdPanel clears private
        // content, then revalidates its own grant on return.
        forest.stop(); familyVisits?.open()
    }

    private fun openGyro() {
        if (link?.profileName == null) openReader(false) else openProfile(false)
    }

    private val focusTitle get() = playerTitle ?: shelfRow(liveId)?.optString("title")

    private fun openProfile(shared: Boolean, scope: String? = null, panel: PanelLocation? = null) = openPanel(
        if (shared) "shared" else if (scope != null) "conversations" else "people"
    ) { host, owner, colors, close ->
        ProfilePanel(host, owner, colors, returnFromChat(panel, close), shared, panel?.title ?: focusTitle, scope,
            { switchGyro(false, scope, panel) }, ::visitFromGyro)
    }

    private fun openReader(wiki: Boolean, scope: String? = null, panel: PanelLocation? = null) = openPanel(if (wiki) "wiki" else "agent") { host, owner, colors, close ->
        CompanionPanel(host, owner, colors, returnFromChat(panel, close), wiki, panel?.title ?: focusTitle, scope,
            { switchGyro(true, scope, panel) }, ::visitFromGyro) { id ->
            returnToPlayer = null
            playerTitle = null
            motion.clear()
            household?.clear()
            household = null
            exchange { readLive(id,mode="Meta",follow=true) }
        }
    }
    // Reopen through the original grant check. Never replay a submitted command.
    private fun returnFromChat(panel: PanelLocation?, close: () -> Unit): () -> Unit {
        if (panel == null) return close
        return {
            household?.clear()
            household = null
            when (panel.path) {
                "/api/agenda" -> openCalendar()
                "/api/lights" -> openDevices()
                "/api/shared" -> openProfile(true)
                "/api/offline" -> openReader(true)
                else -> close()
            }
        }
    }

    private fun openDevices(ask: Boolean = false) = openPanel { host, owner, colors, close ->
        SmartHomePanel(host, owner, colors, close, ask)
    }
    private fun openPanel(route: String = "household", factory: (Activity,HomeLink,LightingStyle,() -> Unit) -> HouseholdPanel) {
        forest.stop()
        val owner = link ?: return
        if(pending || !exploring || household != null) return
        hideDueCount()
        countBadge = null
        homeOptions = null
        hero = false
        layoutForest()
        household = factory(this,owner,style,::closePanel).also {
            val current = it
            it.discuss = { panel ->
                if (resumed && household === current && link === owner && !pending)
                    switchGyro(true, panel.id, panel)
            }
            motion.mount(it, PageRoute(route, null, snapshot?.optString("revision")), resumed)
            it.resume()
        }
    }
    private fun closePanel() {
        // Never keep a household panel after releasing its independent grant.
        motion.clear()
        household?.clear()
        household = null
        // Check the Files grant separately on return, even after a household grant ends.
        val resume = returnToPlayer
        returnToPlayer = null
        playerTitle = null
        val visit = location() ?: return
        exchange(ready = resume) { readVisit(visit) }
    }

    private fun back() {
        household?.let { it.close(); return }
        if(connected){
            if(!pending)when{
                interruption!=null -> finish()
                directory!=null || bin!=null -> {directory=null;bin=null;showLive()}
                visits.back != null -> revisit(false)
                filter.isNotEmpty() -> exchange{readLive(liveId)}
                liveMode!="Files" -> exchange{readLive(lastFile)}
                else -> {
                    val rows=snapshot?.optJSONArray("items")
                    val current=rows?.let{a->(0 until a.length()).map{a.getJSONObject(it)}.find{it.getString("id")==liveId}}
                    if(current!=null && !current.isNull("parent"))exchange{readLive(current.getString("parent"))}
                    else finish()
                }
            }
            return
        }
        when {
            nav.canGoBack -> nav.back()
            state.map -> state.map = false
            else -> { finish(); return }
        }
        render()
    }

    private fun column() = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
    private fun row() = LinearLayout(this).apply { gravity = Gravity.CENTER_VERTICAL }
    private fun label(value: String, size: Int, tint: Int = style.ink) = TextView(this).apply {
        text = value
        textSize = size.toFloat()
        setTextColor(tint)
        includeFontPadding = false
        gravity = Gravity.CENTER_VERTICAL
    }

    private fun View.action(name: String, graphNode: Boolean = false, segmented: Boolean = false, run: () -> Unit) {
        contentDescription = name
        isFocusable = true
        setOnClickListener { run() }
        if (!graphNode) style.control(this, segmented = segmented)
        else setOnFocusChangeListener { view, focused ->
            view.foreground = if (focused) style.atlasRing(view) else null
        }
    }

    private fun pill(name: String, selected: Boolean = false, segmented: Boolean = false, run: () -> Unit) =
        label(name, 16, style.ink).apply {
            gravity = Gravity.CENTER
            setPadding(dp(17), 0, dp(17), 0)
            isSelected = selected
            action(name, segmented = segmented, run = run)
        }

    private fun toolbarIcon(name: String, glyph: String, run: () -> Unit) =
        pill(name, run=run).apply { asToolbarIcon(name, glyph) }

    private fun toolbarIcon(name: String, resource: Int, run: () -> Unit) =
        pill(name, run=run).apply { asToolbarIcon(name, resource) }

    private fun pearl(item: GardenItem, radius: Float) = object : View(this) {
        override fun onDraw(canvas: Canvas) {
            Plasma.pearl(canvas, width/2f, height/2f, density * radius, item.id)
        }
    }

    private fun mark(symbol: String) = object : View(this) {
        override fun onDraw(canvas: Canvas) {
            marks.draw(canvas, symbol, this@GardenTrial.style, width/2f, height/2f, min(width, height)*.84f)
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
        copy.addView(label(subtitle, 14, style.quiet).apply { setPadding(0,dp(4),0,0) })
        addView(copy, LinearLayout.LayoutParams(0,wrap,1f))
        addView(label("›", 26, style.quiet))
        action(item.title) { select(item) }
    }

    private fun choose(title: String, options: List<GardenItem>, action: (GardenItem) -> Unit) {
        val titles = options.map { item -> nav.path(item.id).joinToString(" › ") { it.title } }.toTypedArray()
        android.app.AlertDialog.Builder(this).setTitle(title)
            .setItems(titles) { _, index -> action(options[index]); render() }
            .setNegativeButton("Cancel", null).showStyled(style)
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
            .setNegativeButton("Cancel",null).setPositiveButton("Save",null).showStyled(style)
        dialog.getButton(android.app.AlertDialog.BUTTON_POSITIVE).setOnClickListener {
            if (nav.updateTags(tags.text.toString())) { dialog.dismiss(); render() }
            else tags.error = "Use letters a–z, numbers or hyphens, up to 50 characters per tag."
        }
    }

    private fun actions(anchor: View) {
        val destinations = items.filter { nav.propose("move", nav.selection, it.id) != null }
        style.choices(anchor) {
            item("Connect to Home") { connect() }
            item("Visit family") { forest.stop(); familyVisits?.open() }
            familyVisits?.let { item(it.assistedLabel) { forest.stop(); familyVisits?.chooseMeeting() } }
            item("Search Files") {
                val query = EditText(this@GardenTrial).apply { hint = "Title, text or #tag"; setSingleLine() }
                android.app.AlertDialog.Builder(this@GardenTrial).setTitle("Search Files").setView(query)
                    .setPositiveButton("Search") { _, _ ->
                        search(query.text.toString())
                    }.setNegativeButton("Cancel", null).showStyled(style)
            }
            if (nav.current.modifiable) item("Tags") { editTags() }
            if (destinations.isNotEmpty()) item("Move to") {
                choose("Move to", destinations) { nav.move(nav.selection,it.id) }
            }
            if (nav.current.modifiable) item("Move to Trash") {
                android.app.AlertDialog.Builder(this@GardenTrial).setMessage("Move ${nav.current.title} to Trash?")
                    .setPositiveButton("Move to Trash") { _, _ -> nav.trashCurrent(); render() }
                    .setNegativeButton("Cancel",null).showStyled(style)
            }
            if (nav.recoverable.isNotEmpty()) item("Restore") {
                choose("Restore", nav.recoverable) { nav.restore(it.id) }
            }
        }
    }

    private fun render() {
        closePreview()
        val item = nav.current
        val page = column().apply { setPadding(dp(20),dp(16),dp(20),dp(30)) }
        fun gap(height: Int) = page.addView(Space(this), full, dp(height))
        val header = row()
        if (nav.canGoBack || state.map) {
            header.addView(toolbarIcon("Back", "←") { back() }, dp(48), dp(48))
        }
        header.addView(Space(this), LinearLayout.LayoutParams(0,1,1f))
        val gyro = toolbarIcon("Open Gyro", android.R.drawable.ic_dialog_email) {}
        gyro.setOnClickListener {
            style.choices(gyro) {
                item("Agent") { connect { if (link?.profile?.ai == false) openProfile(false) else openReader(false) } }
                item(ChatChoice.nearby.title) { connect { openProfile(false) } }
                item(ChatChoice.connected.title) { forest.stop(); familyVisits?.open() }
            }
        }
        header.addView(gyro, dp(48), dp(48))
        if (!nav.previewing) {
            val more = toolbarIcon("File actions", "⋯") {}
            more.setOnClickListener { actions(more) }
            header.addView(more,dp(48),dp(48))
            val selected = if (state.map) HomeView.ATLAS else HomeView.BROWSE
            val modes = ViewSelector(this, style, listOf(HomeView.BROWSE, HomeView.ATLAS), selected) {
                state.map = it == HomeView.ATLAS
                render()
            }
            val room = resources.configuration.screenWidthDp - 40 - 48 * (header.childCount - 1)
            header.addView(modes, dp(room.coerceIn(104, 172)), wrap)
        }
        page.addView(header, full, dp(56))
        gap(if (hero) 154 else 36)
        val path = nav.path(item.id).dropLast(1)
        val context = if (nav.previewing) "Preview" else path.joinToString("   ›   ") { it.title }.ifEmpty { "Files" }
        page.addView(label(context, 15, style.quiet))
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
                cover.background = Plasma.fill(style.panel, dp(25).toFloat())
                cover.clipToOutline = true
                page.addView(cover,full,dp(255))
                gap(26)
                page.addView(label(sample.getJSONObject(item.id.toInt()).getString("description"),21).apply {
                    typeface = Typeface.DEFAULT
                    setLineSpacing(0f,1.2f)
                })
            }
            state.map -> {
                val selected = if (nav.atlasMode == GardenNavigation.AtlasMode.GRAPH) HomeView.GRAPH else HomeView.META
                page.addView(ViewSelector(this, style, listOf(HomeView.GRAPH, HomeView.META), selected) {
                    nav.atlasMode = if (it == HomeView.GRAPH) GardenNavigation.AtlasMode.GRAPH else GardenNavigation.AtlasMode.META
                    render()
                }, full, wrap)
                gap(16)
                if (nav.atlasMode==GardenNavigation.AtlasMode.META) {
                    val info=nav.metadata
                    val panel=column().apply {
                        background=Plasma.fill(style.panel,dp(26).toFloat())
                        setPadding(dp(22),dp(22),dp(22),dp(22))
                    }
                    panel.addView(pearl(info.item,15f),dp(78),dp(78))
                    panel.addView(label(sample.getJSONObject(item.id.toInt()).optString("type","Folder"),19))
                    info.parent?.let { parent -> panel.addView(listEntry(parent),full,wrap) }
                    panel.addView(label("Connections   "+info.connections,16,style.quiet))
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
                    page.addView(label("Connections",17,style.quiet))
                    gap(12)
                }
                if (group.isNotEmpty()) {
                    val list = column()
                    list.background = Plasma.fill(style.panel,dp(28).toFloat())
                    group.forEach { list.addView(listEntry(it), full, wrap) }
                    page.addView(list,full,wrap)
                }
            }
        }
        scene?.appearance(null)
        scene?.light(style) ?: stage.rootView.invalidate()
        layoutForest()
        val view = if (nav.previewing) "preview" else if (state.map) nav.atlasMode.name else "browse"
        motion.mount(ScrollView(this).apply { addView(page, full, wrap) },
            PageRoute("sample-$view-${nav.selection}", null, null), resumed)
    }

    private var link:HomeLink?=null
    private var connected=false
    private var liveMode="Files"
    private var front: String? = null
    private var snapshot:JSONObject?=null
    private var liveId=""
    private var at=0
    private var pending=false
    private var homeOptions: View? = null
    private val filesDue = FilesDueCount<HomeLink> {
        (household as? CalendarPanel)?.updateCountChoice()
        updateDueCount()
    }
    private var countBadge: TextView? = null
    private val countPoll = Runnable { updateDueCount() }
    private enum class Interruption { OFFLINE, REVOKED, UNAVAILABLE }
    private var interruption:Interruption?=null
    private class UnavailableAddress : Exception()
    private var retryVisit: HomeVisit? = null

    private fun paintDueCount() {
        val badge = countBadge ?: return
        val count = filesDue.count
        val text = if (count > 0) "$count due" else ""
        if (badge.text == text) return
        badge.text = text
        badge.contentDescription = when (count) {
            0 -> null
            1 -> "1 Calendar item due"
            else -> "$count Calendar items due"
        }
        badge.visibility = if (count > 0) View.VISIBLE else View.GONE
    }

    private fun hideDueCount() {
        stage.removeCallbacks(countPoll)
        filesDue.hide()
        paintDueCount()
    }

    private fun updateDueCount() {
        val owner = link
        if (!resumed || !hasWindowFocus() || isFinishing || isDestroyed ||
            owner == null || countBadge == null || household != null) return hideDueCount()
        stage.removeCallbacks(countPoll)
        val now = SystemClock.elapsedRealtime()
        val read = filesDue.poll(owner, now)
        paintDueCount()
        filesDue.delay(now)?.let { stage.postDelayed(countPoll, it) }
        if (read == null) return
        // This is independent of exchange(). A Calendar refusal must not
        // interrupt Files, replace a draft, or change navigation history.
        Thread {
            val result = runCatching {
                val reply = owner.call("/api/agenda", JSONObject().put("op", "dueCount"))
                check(reply.length() == 1)
                reply.opt("count")
            }
            runOnUiThread {
                val status = (result.exceptionOrNull() as? HomeLink.Failure)?.status
                val denied = status == 401 || status == 403
                filesDue.finish(read, SystemClock.elapsedRealtime(), result.getOrNull(), denied)
                if (denied) (household as? CalendarPanel)?.updateCountChoice()
                updateDueCount()
            }
        }.start()
    }

    private fun exportNote(item: GardenItem, revision: String) {
        if (pending || noteCopy != null || item.text == null || link == null) return
        val selection = NoteCopy(item.id, revision, item.title, item.text)
        val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).setType("text/plain")
            .addCategory(Intent.CATEGORY_OPENABLE).putExtra(Intent.EXTRA_LOCAL_ONLY, true)
            .putExtra(Intent.EXTRA_TITLE, selection.filename())
        noteCopy = selection
        try {
            startActivityForResult(intent, COPY_NOTE)
        } catch (_: RuntimeException) {
            noteCopy = null
            Toast.makeText(this, "Couldn’t open the save dialog.", Toast.LENGTH_LONG).show()
        }
    }

    private fun writeNoteCopy(copy: NoteCopy, destination: android.net.Uri) {
        val home = link ?: return
        if (destination.scheme != "content" || destination.authority.isNullOrEmpty() ||
            destination.authority?.startsWith(packageName) != false || !connected || pending) return
        // Recheck Home after the picker. Access or the note itself may have
        // changed. Never open the output stream before checking the response.
        Thread {
            val result = runCatching {
                val fresh = home.call("/api/shelf?view=files&id=" + android.net.Uri.encode(copy.id) + "&start=0&query=")
                val rows = fresh.getJSONArray("items")
                val note = (0 until rows.length()).map { rows.getJSONObject(it) }
                    .single { it.getString("id") == copy.id }
                copy.bytes(fresh.getString("focus"), fresh.getString("revision"),
                    note.getString("title"), note.opt("text"))
            }
            runOnUiThread {
                if (isDestroyed || isFinishing || home !== link || !connected) return@runOnUiThread
                val bytes = result.getOrNull()
                if (bytes == null || copy.revision != snapshot?.optString("revision")) {
                    Toast.makeText(this, "Couldn’t verify this note. Refresh Files and try again.", Toast.LENGTH_LONG).show()
                    return@runOnUiThread
                }
                val context = applicationContext
                Thread {
                    val saved = runCatching {
                        checkNotNull(context.contentResolver.openOutputStream(destination, "wt")).use { it.write(bytes) }
                    }.isSuccess
                    runOnUiThread {
                        if (!isDestroyed && !isFinishing) Toast.makeText(this,
                            if (saved) "Saved a text copy." else "Couldn’t save a text copy.", Toast.LENGTH_LONG).show()
                    }
                }.start()
            }
        }.start()
    }

    private fun forget() {
        forest.stop()
        motion.clear()
        playbackPositions.clear()
        noteCopy = null
        filesDue.forget()
        hideDueCount()
        countBadge = null
        homeOptions = null
        link?.history?.clear()
        guideHelp = false
        HomeLink.forget(this)
        visits.clear();front=null;group=0;liveId="";liveMode="Files";at=0
        link=null;snapshot=null;connected=false;lastFile="";filter=""
        policyTicket++
        profileSource = null
        lighting = GardenLighting.NIGHT
        weather = GardenWeather.CLEAR
        bindVisits(true)
        directory=null;bin=null;interruption=null;retryVisit=null
        render()
    }
    private var group=0

    private fun interruptHome(revoked: Boolean) {
        motion.clear()
        // Keep only enough state to retry the last read. Never replay a write.
        interruption = if (revoked) Interruption.REVOKED else Interruption.OFFLINE
        if (revoked) {
            guideHelp = false
            HomeLink.saveGuide(this, "")
            playbackPositions.clear()
            retryVisit = null
            filesDue.forget()
            visits.clear(); group = 0; liveId = ""; liveMode = "Files"; at = 0; lastFile = ""; filter = ""
        } else if (snapshot != null) retryVisit = location()
        snapshot = null; bin = null; directory = null
    }

    private fun exchange(warning:TextView?=null, ready: (() -> Unit)? = null, task:()->Unit) {
        if(pending)return
        pending=true
        homeOptions?.isEnabled = false
        Thread {
            val result=runCatching(task)
            runOnUiThread {
                pending=false
                if(isDestroyed || isFinishing)return@runOnUiThread
                homeOptions?.isEnabled = true
                val error=result.exceptionOrNull()
                if(error!=null){
                    val status=(error as? HomeLink.Failure)?.status
                    if (error is UnavailableAddress) {
                        showLive()
                        if (interruption != Interruption.UNAVAILABLE)
                            Toast.makeText(this, "This Atlas address is unavailable on this Home.", Toast.LENGTH_LONG).show()
                        return@runOnUiThread
                    }
                    link?.history?.clear()
                    val revoked=status==401 || status==403
                    val interrupted=link!=null && (revoked || error is java.io.IOException)
                    val message=when(status){
                        401,403->"Access expired or revoked. Pair again from Home."
                        409->"Files changed. Copy your draft and refresh before trying again."
                        422->"Check your changes and try again."
                        else->"Couldn’t reach Home. Check the code, Wi-Fi and desktop app."
                    }
                    if (interrupted) interruptHome(revoked)
                    if(warning!=null && warning.isAttachedToWindow){
                        warning.text=if(interrupted)"Save unconfirmed. Copy your draft and check Home before trying again." else message
                        warning.visibility=View.VISIBLE
                        if(interrupted)warning.rootView.findViewById<Button>(android.R.id.button1)?.isEnabled=false
                    }else if(!interrupted)Toast.makeText(this,message,Toast.LENGTH_LONG).show()
                    if(snapshot==null && link!=null)showLive()
                    if (link == null) bindVisits(true)
                }else {
                    interruption=null
                    showLive()
                    if (resumed && hasWindowFocus()) ready?.invoke()
                }
            }
        }.start()
    }
    private var filter=""
    private var lastFile=""
    private var directory:JSONObject?=null
    private var bin:JSONObject?=null
    private val visits = HomeHistory()
    private fun buildApp(id:String?, revision:String, heading:String) {
        val owner=link ?: return
        if(pending || builderDialog?.isShowing==true)return
        val fields=column().apply {setPadding(dp(18),dp(8),dp(18),dp(8))}
        val name=EditText(this).apply {
            isSingleLine=true
            isSaveEnabled=false
            hint="App name"
            filters=arrayOf(android.text.InputFilter.LengthFilter(120))
        }
        if(id==null)fields.addView(name)
        val body=EditText(this).apply {
            isSaveEnabled=false
            hint="App pages"
            typeface=Typeface.MONOSPACE
            gravity=Gravity.TOP
            minLines=5
            textSize=15f
            inputType=android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_FLAG_MULTI_LINE or
                android.text.InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
        }
        var original="# Stargazing\n= Stars\n[ ] Spotted the moon\n> Field guide\n# Field guide\nCount the stars you can see.\n> Stargazing"
        if(id==null)body.setText(original)
        val extra=pill("Add line"){}
        fields.addView(extra,full,dp(48))
        fields.addView(body)
        val warning=label("",15).apply {accessibilityLiveRegion=View.ACCESSIBILITY_LIVE_REGION_POLITE}
        fields.addView(warning)
        val dialog=android.app.AlertDialog.Builder(this).setTitle(heading)
            .setView(ScrollView(this).apply{addView(fields)})
            .setPositiveButton("Save to Library",null).setNeutralButton("Preview",null)
            .setNegativeButton("Cancel",null).showStyled(style)
        builderDialog=dialog
        dialog.setOnDismissListener { if(builderDialog===dialog)builderDialog=null }
        val save=dialog.getButton(android.app.AlertDialog.BUTTON_POSITIVE)
        val preview=dialog.getButton(android.app.AlertDialog.BUTTON_NEUTRAL)
        val cancel=dialog.getButton(android.app.AlertDialog.BUTTON_NEGATIVE)
        var busy=false
        var blocked=false
        var loaded=id==null
        fun dirty()=loaded && (body.text.toString()!=original || name.text.isNotEmpty())
        fun refreshButtons() {
            val valid=loaded && !blocked && !busy && body.length()<=12000 && body.text.isNotBlank()
            preview.isEnabled=valid
            save.isEnabled=valid && dirty() && (id!=null || name.text.isNotBlank())
        }
        val watcher=object:android.text.TextWatcher {
            override fun onTextChanged(text:CharSequence?, start:Int, before:Int, count:Int)=refreshButtons()
            override fun beforeTextChanged(text:CharSequence?, start:Int, count:Int, after:Int) {}
            override fun afterTextChanged(text:android.text.Editable?) {}
        }
        name.addTextChangedListener(watcher)
        body.addTextChangedListener(watcher)
        fun freeze(value:Boolean) {
            busy=value
            cancel.isEnabled=!value
            for(view in listOf(name,body,extra))view.isEnabled=!busy && loaded
            refreshButtons()
        }
        freeze(false)
        dialog.setCancelable(false)
        fun close() {
            if(busy)return
            if(!dirty())dialog.dismiss()
            else android.app.AlertDialog.Builder(this).setTitle("Discard changes?")
                .setNegativeButton("Keep editing",null)
                .setPositiveButton("Discard"){_,_->dialog.dismiss()}.showStyled(style)
        }
        cancel.setOnClickListener{close()}
        dialog.setOnKeyListener { _,key,event ->
            if(key!=KeyEvent.KEYCODE_BACK)false else {
                if(event.action==KeyEvent.ACTION_UP)close()
                true
            }
        }
        extra.setOnClickListener {
            val options=mapOf("Page" to "# ","Counter" to "= ","Task" to "[ ] ","Page link" to "> ")
            PopupMenu(this,extra).apply {
                for((label,prefix) in options)menu.add(label).setOnMenuItemClickListener {
                    val text=EditText(this@GardenTrial).apply {hint="Line text";isSingleLine=true;isSaveEnabled=false}
                    android.app.AlertDialog.Builder(this@GardenTrial).setTitle(label)
                        .setView(text).setNegativeButton("Cancel",null).setPositiveButton("Insert"){_,_->
                            val line=text.text.toString().trim()
                            if(line.isNotEmpty() && dialog.isShowing && !busy){
                                if(body.length()>0 && !body.text.endsWith("\n"))body.append("\n")
                                body.append(prefix+line)
                                body.setSelection(body.length())
                            }
                        }.showStyled(style)
                    true
                }
                show()
            }
        }
        fun submit(action:String) {
            if(busy || owner!==link)return
            val title=if(id==null)name.text.toString().trim() else heading
            val design=body.text.toString()
            if(action=="create" && title.isBlank()){warning.text="Give your app a name.";return}
            if(action!="read" && (design.isBlank() || design.length>12000)){
                warning.text="Use between 1 and 12,000 characters.";return
            }
            if(action=="save" && design==original){dialog.dismiss();return}
            val request=JSONObject().put("revision",revision).put("action",action)
            if(action=="create")request.put("title",title)
            if(action!="read")request.put("body",design)
            if(action=="read" || action=="save")request.put("id",id)
            freeze(true)
            warning.text=if(action=="read")"Opening…" else "Checking with Home…"
            Thread {
                val result=runCatching {
                    owner.call("/api/atlas-app",request).also { response ->
                        when(action) {
                            "preview" -> check(response.getJSONArray("pages").length() in 1..24)
                            "read" -> {
                                check(response.getString("id")==id)
                                response.getString("body")
                            }
                            "save" -> check(response.getString("id")==id)
                            else -> check(response.getString("id").isNotBlank())
                        }
                    }
                }
                runOnUiThread {
                    if(!dialog.isShowing || owner!==link || isDestroyed || isFinishing)return@runOnUiThread
                    val reply=result.getOrNull()
                    freeze(false)
                    if(reply==null) {
                        val status=(result.exceptionOrNull() as? HomeLink.Failure)?.status
                        if(status==401 || status==403) {
                            motion.clear()
                            dialog.dismiss()
                            Toast.makeText(this,"Check Builder access on Home.",Toast.LENGTH_LONG).show()
                            refreshVisit()
                            return@runOnUiThread
                        }
                        warning.text=when(status) {
                            409 -> "Home changed. Copy your draft and reopen the app."
                            422 -> "Check the name, page headings, controls and page links."
                            else -> "Couldn’t confirm with Home. Check Library before saving again."
                        }
                        // Never replay an ambiguous write, even after a successful preview.
                        blocked=status==409 || (status!=422 && action!="preview")
                        refreshButtons()
                        return@runOnUiThread
                    }
                    warning.text=""
                    when(action) {
                        "read" -> {
                            original=reply.getString("body")
                            loaded=true
                            body.setText(original)
                            freeze(false)
                        }
                        "preview" -> playApp(title.ifBlank{"Preview"},reply)
                        else -> {
                            val saved=reply.getString("id")
                            dialog.dismiss()
                            owner.history.clear()
                            exchange {readLive(saved,mode="Meta",follow=id==null)}
                        }
                    }
                }
            }.start()
        }
        save.setOnClickListener{submit(if(id==null)"create" else "save")}
        preview.setOnClickListener{submit("preview")}
        if(id!=null)submit("read")
    }

    private fun appShortcut(id:String, revision:String, pinned:Boolean, apps:String) {
        val owner=link ?: return
        val visit = location()?.takeIf { it.id == id } ?: return
        val request=JSONObject().put("revision",revision).put("id",id)
            .put("action",if(pinned)"removeFromApps" else "addToApps")
        exchange {
            val target = try {
                val reply = owner.call("/api/atlas-app",request)
                check(reply.getString("id") == id && reply.getBoolean("pinned") == !pinned)
                owner.history.clear()
                if (pinned) visit.withoutShortcut(apps) else visit
            } catch(error:HomeLink.Failure) {
                if(error.status!=403 && error.status!=409)throw error
                runOnUiThread{Toast.makeText(this,"App or access changed. Review Home.",Toast.LENGTH_LONG).show()}
                visit
            }
            readVisit(target)
        }
    }

    // A displayed shortcut may have been removed since the last read.
    // Recheck the same location and run only Home's fresh projection.
    private fun runCurrentApp() {
        val visit = location() ?: return
        exchange(ready = {
            val app = snapshot?.optJSONObject("place")?.optJSONObject("app")
            val item = shelfRow(visit.id)
            if (app != null && item != null && liveId == visit.id) playApp(item.getString("title"), app, allowGyro = true)
            else Toast.makeText(this, "This app is no longer available.", Toast.LENGTH_LONG).show()
        }) { readVisit(visit) }
    }

    // Only Home's closed, literal control vocabulary is rendered. The dialog
    // owns every value, so playing never mutates a Library Crux.
    private fun playApp(title:String, app:JSONObject, allowGyro: Boolean = false) {
        val pages=app.optJSONArray("pages") ?: return
        if(pages.length() !in 1..24) return
        val sheet=LinearLayout(this).apply {
            orientation=LinearLayout.VERTICAL
            setPadding(dp(18),dp(12),dp(18),dp(18))
            setBackgroundColor(style.field)
        }
        val scroll=ScrollView(this).apply { addView(sheet) }
        val dialog=android.app.AlertDialog.Builder(this).setTitle(title).setView(scroll)
            .setPositiveButton("Done",null).create()
        val values=mutableMapOf<Int,Int>()
        val history=mutableListOf<Int>()
        fun turn(index:Int) {
            val current=pages.optJSONObject(index) ?: return
            val blocks=current.optJSONArray("blocks") ?: return
            sheet.removeAllViews()
            fun button(text:String,action:()->Unit) {
                sheet.addView(pill(text,run=action),full,dp(52))
            }
            if(history.isNotEmpty())button("Previous page"){ turn(history.removeAt(history.lastIndex)) }
            val heading = row()
            val pageName = current.optString("title")
            heading.addView(label(pageName, 22), LinearLayout.LayoutParams(0, wrap, 1f))
            if (allowGyro) heading.addView(toolbarIcon("Open Gyro", android.R.drawable.ic_dialog_email) {
                if (!pending && exploring && household == null && resumed) {
                    val previous = liveId
                    val revision = snapshot?.optString("revision")
                    val owner = link
                    playerTitle = "$title · $pageName"
                    returnToPlayer = {
                        if (link === owner && previous == liveId && snapshot?.optString("revision") == revision &&
                            snapshot?.optJSONObject("place")?.optJSONObject("app")?.toString() == app.toString())
                            dialog.show()
                    }
                    dialog.dismiss()
                    openGyro()
                }
            }, dp(48), dp(48))
            sheet.addView(heading, full, wrap)
            for(i in 0 until minOf(100,blocks.length())) {
                val block=blocks.optJSONObject(i) ?: continue
                val key=index*100+i
                val text=block.optString("text")
                when(block.optString("type")) {
                    "link" -> {
                        val target=block.optInt("target",-1)
                        if(target in 0 until pages.length())button("$text  →"){
                            if(history.lastOrNull()==target)history.removeAt(history.lastIndex)
                            else { if(history.size==32)history.removeAt(0); history.add(index) }
                            turn(target)
                        }
                    }
                    "counter" -> {
                        val counter=row()
                        val value=label((values[key] ?: 0).toString(),20).apply {
                            gravity=Gravity.CENTER
                            accessibilityLiveRegion=View.ACCESSIBILITY_LIVE_REGION_POLITE
                        }
                        fun adjust(delta:Int) {
                            val next=((values[key] ?: 0)+delta).coerceIn(0,9999)
                            values[key]=next
                            value.text=next.toString()
                        }
                        sheet.addView(label(text,18))
                        counter.addView(pill("−"){adjust(-1)}.apply{contentDescription="Decrease $text"},dp(64),dp(52))
                        counter.addView(value,LinearLayout.LayoutParams(0,dp(52),1f))
                        counter.addView(pill("+"){adjust(1)}.apply{contentDescription="Increase $text"},dp(64),dp(52))
                        sheet.addView(counter)
                    }
                    "task" -> sheet.addView(CheckBox(this).apply {
                        this.text=text
                        setTextColor(style.ink)
                        minimumHeight=dp(48)
                        isChecked=values[key]==1
                        setOnCheckedChangeListener{_,on->values[key]=if(on)1 else 0}
                    })
                    else -> sheet.addView(label(text,17))
                }
            }
            scroll.scrollTo(0,0)
        }
        turn(0)
        dialog.show()
    }

    private fun location() = snapshot?.let {
        val place = it.optJSONObject("place")
        HomeVisit(liveId, at, filter, liveMode, group, lastFile,
            place?.optString("graft")?.ifEmpty { null }, front,
            place?.takeIf { p -> p.optBoolean("exact") }?.getString("address"),
            it.optJSONObject("shelf")?.optString("reveal")?.ifEmpty { null })
    }
    private fun openAddress() {
        val input = EditText(this).apply {
            hint = "Atlas address"
            isSaveEnabled = false
            isSingleLine = true
            inputType = android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_VARIATION_URI
        }
        android.app.AlertDialog.Builder(this).setTitle("Open Atlas address").setView(input)
            .setNegativeButton("Cancel", null)
            .setPositiveButton("Open") { _, _ ->
                val path = input.text.toString().trim()
                exchange { readLive(mode="Meta", follow=true, linkedAddress=path) }
            }.showStyled(style)
    }
    private fun refreshVisit() {
        val visit = location() ?: return
        exchange { readVisit(visit) }
    }

    private fun readVisit(target: HomeVisit, fromHistory: Boolean = false) {
        try {
            readLive(target.id, target.page, target.query, target.mode, restoreGroup=target.group, restoring=target)
            if (target.mode != "Files") lastFile = target.file
        } catch (failure: UnavailableAddress) {
            if (!fromHistory) {
                // The current visit expired. Never leave cached app controls active.
                interruption = Interruption.UNAVAILABLE
                retryVisit = null
                snapshot = null
            }
            throw failure
        }
    }

    private fun revisit(forward:Boolean) = exchange {
        val target=(if(forward) visits.forward else visits.back) ?: return@exchange
        val previous=location() ?: return@exchange
        try {
            readVisit(target, fromHistory=true)
        } catch (failure: UnavailableAddress) {
            visits.arrived(previous, previous, forward)
            throw failure
        }
        location()?.let { visits.arrived(previous,it,forward) }
    }
    private fun readLive(id:String="",start:Int=0,query:String="",mode:String="Files",
                         follow:Boolean=false,restoreGroup:Int=0,restoring:HomeVisit?=null,linkedAddress:String?=null,
                         reveal:String?=null) {
        val previous=location()
        val place=snapshot?.optJSONObject("place")
        val pins=place?.optJSONArray("shortcuts")
        val via=when {
            restoring!=null -> restoring.graft
            pins!=null && (0 until pins.length()).any{pins.optString(it)==id} -> place.optString("apps")
            id==previous?.id -> previous.graft
            else -> null
        }
        val exact = when {
            mode == "Files" || query.isNotEmpty() -> null
            restoring != null -> restoring.address
            linkedAddress != null -> linkedAddress
            id == previous?.id -> previous.address
            else -> null
        }
        val showing = restoring?.reveal ?: reveal
        val target = if (mode != "Files" && query.isEmpty() && showing == null)
            AtlasTarget(id, exact, if (exact == null) via else restoring?.graft) else null
        val path = when {
            showing != null -> "/api/shelf?view=files&reveal=" + android.net.Uri.encode(showing)
            mode == "Files" || query.isNotEmpty() -> "/api/shelf?view=files"
            exact != null -> {
                if (!AtlasTarget.canRequest(exact)) throw UnavailableAddress()
                "/api/atlas?compact=1&place=1&address=" + android.net.Uri.encode(exact)
            }
            else -> "/api/atlas?compact=1&place=1"+(via?.let{"&graft="+android.net.Uri.encode(it)} ?: "")
        }
        val url=path+"&id="+android.net.Uri.encode(id)+"&start="+(if(showing == null) start else 0)+"&query="+android.net.Uri.encode(query)
        val owner = checkNotNull(link)
        fun page() = readDirectoryPage(url) { path ->
            check(!isDestroyed && link === owner)
            try {
                owner.call(path)
            } catch (failure: HomeLink.Failure) {
                if ((target?.named == true || showing != null) && failure.status == 404) throw UnavailableAddress()
                throw failure
            }
        }
        var data = page()
        var polls=0
        while(data.has("progress")){
            check(++polls<1800 && !isDestroyed)
            Thread.sleep(150)
            data = page()
        }
        val focus = data.getString("focus")
        val items = data.getJSONArray("items")
        val seen = mutableSetOf<String>()
        var current: JSONObject? = null
        for (index in 0 until items.length()) {
            val row = items.getJSONObject(index)
            val key = row.getString("id")
            if (!seen.add(key)) throw UnavailableAddress()
            if (key == focus) current = row
        }
        if (current == null) throw UnavailableAddress()
        val resolved = data.optJSONObject("place")
        if (target?.named == true && (resolved == null ||
            !target.confirmed(focus, resolved.optBoolean("exact"), resolved.optString("graft"))))
            throw UnavailableAddress()
        if (showing != null) {
            val shelf = data.optJSONObject("shelf") ?: throw UnavailableAddress()
            val selected = shelf.optString("revealed")
            val ids = shelf.optJSONArray("ids") ?: throw UnavailableAddress()
            if (data.optString("focus") != id || shelf.optString("reveal") != showing ||
                selected.isEmpty() || (0 until ids.length()).none { ids.optString(it) == selected })
                throw UnavailableAddress()
        }
        link!!.history.current(data.opt("revision"))
        retryVisit = null
        liveId=focus
        if(mode=="Files")lastFile=liveId
        at=data.optJSONObject("shelf")?.optInt("start")?:0
        val count=data.optJSONObject("shelf")?.optJSONArray("ids")?.length() ?: 0
        group=if(liveId==id && at==start && restoreGroup<count)restoreGroup else 0
        val preferred = restoring?.front ?: front.takeIf { previous?.id == liveId }
        val ids = data.optJSONObject("shelf")?.optJSONArray("ids")
        val visible = (group until minOf(count, group + 6)).mapNotNull { ids?.optString(it) }
        front = preferred?.takeIf { it in visible } ?: visible.firstOrNull()
        val folder = current.optBoolean("garden")
        liveMode = if (!folder && (mode == "Orbit" || mode == "Browse")) "Meta" else mode
        filter=query;snapshot=data
        if(follow)visits.follow(previous,location())
    }

    private val mediaTitle: String?
        get() = if (filter.substringBefore(' ') == "is:favorite") "Favorites" else listOf("Photos", "Music", "Films", "Books").firstOrNull {
            "media:" + it.lowercase() == filter.substringBefore(' ')
        }

    private fun search(){
        val category = mediaTitle
        val field=EditText(this).apply {
            hint = if(category == null) "Name, note or #tag" else "Name or #tag"
            setText(if(category == null) filter else filter.substringAfter(' ', ""))
            selectAll()
        }
        android.app.AlertDialog.Builder(this).setTitle("Search " + (category ?: "files")).setView(field)
            .setNegativeButton("Cancel",null)
            .setPositiveButton("Search"){_,_->val term=field.text.toString().trim()
                val query = category?.let {
                    ((if (it == "Favorites") "is:favorite" else "media:" + it.lowercase()) + " " + term).trimEnd()
                } ?: term
                exchange{readLive(liveId,0,query,follow=true)}
            }.showStyled(style)
    }

    private fun folders(item:GardenItem,id:String,start:Int=0)=exchange {
        val next=link!!.call("/api/destinations?id="+id+"&exclude="+item.id+"&start="+start)
        if(next.getString("revision")!=snapshot!!.getString("revision"))throw HomeLink.Failure(409)
        directory=next.getJSONObject("directory")
    }
    private fun trash(start:Int=0)=exchange {
        val next = link!!.call("/api/trash?start="+start)
        link!!.history.current(next.opt("revision"))
        bin = next
    }
    private fun replay(direction: FileHistory.Direction, reviewed: FileHistory.Offer) {
        val owner = link ?: return
        if (pending || !exploring || household != null || liveMode != "Files" ||
            owner.history.current(snapshot?.opt("revision")) !== reviewed) return
        exchange {
            val saved = try {
                owner.replayFiles(direction, reviewed)
            } catch (failure: HomeLink.Failure) {
                if (failure.status != 409 && failure.status != 422) throw failure
                // Another client may have saved since the menu opened. Read once, never replay.
                readLive(liveId, at, filter, liveMode, restoreGroup = group)
                runOnUiThread {
                    if (!isDestroyed) Toast.makeText(this, "Files changed. Review the latest version.", Toast.LENGTH_LONG).show()
                }
                return@exchange
            }
            liveId = saved.getString("focus")
            filter = ""
            at = 0
            snapshot = null
            readLive(liveId)
        }
    }
    private fun change(op:String,id:String,parent:String?,revision:String,title:String="",text:String="",
                       dialog:android.app.AlertDialog?=null,warning:TextView?=null,favorite:Boolean?=null){
        val input=JSONObject().put("op",if(op=="folder")"create" else op).put("id",id)
            .put("parent",parent?:"").put("text",text).put("revision",revision)
            .put("garden",op=="folder").put("title",title).put("to",directory?.optString("id")?:"")
        if (favorite != null) input.put("favorite", favorite)
        exchange(warning) {
            val previous=location()
            val saved=link!!.saveFiles(input)
            val created=op=="create" || op=="folder"
            runOnUiThread { if(!isDestroyed)dialog?.dismiss() }
            snapshot=null;bin=null;directory=null
            liveId=when {
                created -> saved.optString("focus",id)
                op=="trash" -> parent?:""
                else -> id
            }
            filter="";at=0;liveMode="Files"
            readLive(liveId)
            if(created)visits.follow(previous,location())
        }
    }
    private var invitationField: EditText? = null
    private var guideHelp = false
    private fun connect(ready: (() -> Unit)? = null) {
        if(link!=null){connected=true;exchange(ready=ready){readLive()};return}
        val code=EditText(this).apply {
            hint="Pairing code"
            inputType=android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_VARIATION_PASSWORD
            isSaveEnabled=false
            importantForAutofill=View.IMPORTANT_FOR_AUTOFILL_NO
        }
        invitationField = code
        val cue = "On the same Wi-Fi, open Devices in Home and paste your private pairing code here."
        val help = "Check which profile and access you chose in Devices. Keep your PIN on Home. These tips work with AI off."
        val dialog = android.app.AlertDialog.Builder(this).setTitle("I’m Gyro. Let’s set up your Home.")
            .setMessage(cue)
            .setView(code).setNegativeButton("Cancel",null).setNeutralButton("Learn more", null)
            .setOnDismissListener { code.text.clear(); if (invitationField === code) invitationField = null }
            .setPositiveButton("Pair device"){_,_->val value=code.text.toString()
                bindVisits(false)
                exchange(ready=ready) { link=HomeLink.pair(this,value);connected=true;readLive() }
            }.showStyled(style)
        var explaining = false
        val more = dialog.getButton(android.app.AlertDialog.BUTTON_NEUTRAL)
        more.setOnClickListener {
            explaining = !explaining
            dialog.setMessage(if (explaining) help else cue)
            more.text = if (explaining) "Back" else "Learn more"
        }
    }
    private fun TextView.leadingIcon(resource: Int) {
        val icon = getDrawable(resource)?.mutate() ?: return
        icon.setBounds(0, 0, dp(20), dp(20))
        setCompoundDrawablesRelative(icon, null, null, null)
        compoundDrawableTintList = textColors
        compoundDrawablePadding = dp(8)
    }

    private fun noteButton(entry: JSONObject, suffix: String = "", run: () -> Unit): TextView {
        val icon = when(entry.optString("kind")) {
            "home" -> android.R.drawable.ic_menu_myplaces
            "folder" -> android.R.drawable.ic_menu_agenda
            "settings" -> android.R.drawable.ic_menu_preferences
            "version" -> android.R.drawable.ic_menu_recent_history
            "note" -> android.R.drawable.ic_menu_edit
            "app" -> android.R.drawable.ic_menu_view
            else -> android.R.drawable.ic_menu_save
        }
        return pill(entry.optString("title", "Unavailable link") + suffix, true, run = run).apply {
            leadingIcon(icon)
            maxLines=2
            ellipsize=android.text.TextUtils.TruncateAt.END
        }
    }
    private fun noteVersion(note: String, saved: String?, revision: String, canEdit: Boolean) {
        val owner = link ?: return
        val page = snapshot ?: return
        if (pending || versionDialog?.isShowing == true) return
        fun request(op: String) = JSONObject().put("op", op).put("cruxId", note)
            .put("revision", revision).put("snapshotId", saved)
        fun message(text: String) = Toast.makeText(this, text, Toast.LENGTH_LONG).show()
        fun write(body: JSONObject) {
            if (link !== owner || snapshot !== page || !canEdit) return
            exchange {
                val result = try {
                    owner.call("/api/note-version", body)
                } catch (e: HomeLink.Failure) {
                    if (e.status != 403 && e.status != 409) throw e
                    runOnUiThread { message("Note or sharing changed. Review the latest note.") }
                    readLive(note, mode="Meta", linkedAddress=location()?.growthAddress(null))
                    return@exchange
                }
                owner.history.clear()
                val version = result.optString("snapshotId").ifEmpty { null }
                readLive(version ?: note, mode="Meta", follow=true, linkedAddress=location()?.growthAddress(version))
            }
        }
        if (saved == null) {
            val field = EditText(this).apply {
                hint = "Version name"
                isSingleLine = true
                isSaveEnabled = false
                filters = arrayOf(android.text.InputFilter.LengthFilter(120))
            }
            versionDialog = android.app.AlertDialog.Builder(this).setTitle("Save version")
                .setView(field).setNegativeButton("Cancel", null)
                .setPositiveButton("Save") { _, _ ->
                    val title = field.text.toString().trim()
                    if (title.isEmpty()) message("Give the version a name.")
                    else write(request("mark").put("title", title))
                }.showStyled(style)
            return
        }
        val dialog = android.app.AlertDialog.Builder(this).setTitle("Compare with current")
            .setMessage("Opening saved text…").setNegativeButton("Close", null)
            .setPositiveButton("Restore this version", null).showStyled(style)
        versionDialog = dialog
        val restore = dialog.getButton(android.app.AlertDialog.BUTTON_POSITIVE)
        restore.visibility = View.GONE
        Thread {
            val result = runCatching { owner.call("/api/note-version", request("version")) }
            runOnUiThread {
                if (!resumed || !dialog.isShowing || owner !== link || page !== snapshot) return@runOnUiThread
                val pair = result.getOrNull()
                if (pair == null) {
                    dialog.setMessage("Couldn’t compare. Refresh the note and check version sharing on Home.")
                    return@runOnUiThread
                }
                val text = pair.getString("text")
                val current = pair.getString("current")
                val identical = pair.optBoolean("identical")
                val second = if (identical) "Matches the current note."
                    else if (text == current) "The visible text matches, but the links or formatting differ."
                    else "Current text\n" + current.ifEmpty { "Empty note" }
                dialog.setMessage("Saved text\n" + text.ifEmpty { "Empty note" } + "\n\n" + second)
                if (canEdit && !identical) {
                    restore.visibility = View.VISIBLE
                    restore.setOnClickListener {
                        dialog.dismiss()
                        versionDialog = android.app.AlertDialog.Builder(this)
                            .setTitle("Replace the current note?")
                            .setMessage("Home keeps a recovery copy of the current text.")
                            .setNegativeButton("Cancel", null)
                            .setPositiveButton("Restore") { _, _ -> write(request("restoreVersion")) }
                            .showStyled(style)
                    }
                }
            }
        }.start()
    }
    private fun findInAtlas() {
        pickDestination("Find in Atlas") { entry ->
            val path = entry.optString("path")
            val id = entry.optString("id")
            if (!pending && path.isNotEmpty() && id.isNotEmpty()) {
                exchange { readLive(id, mode="Meta", follow=true, linkedAddress=path) }
            }
        }
    }
    private fun pickDestination(title: String, select: (JSONObject) -> Unit) {
        val owner = link ?: return
        val form = column()
        val term = EditText(this).apply {
            hint="Find in Atlas or paste an address"
            isSingleLine=true
            isSaveEnabled=false
            filters=arrayOf(android.text.InputFilter.LengthFilter(256))
        }
        form.addView(term)
        val options=column()
        val dialog=android.app.AlertDialog.Builder(this).setTitle(title)
            .setView(ScrollView(this).apply {addView(form)}).setNegativeButton("Cancel",null).showStyled(style)
        fun find(start:Int) {
            val query=term.text.toString().trim()
            if(query.isEmpty() || pending)return
            options.removeAllViews()
            term.isEnabled=false
            exchange {
                val page=try {
                    owner.call("/api/note-targets?query="+android.net.Uri.encode(query)+"&start="+start)
                } catch (failure: HomeLink.Failure) {
                    if (failure.status == 401 || failure.status == 403) runOnUiThread { dialog.dismiss() }
                    throw failure
                } finally {
                    runOnUiThread { term.isEnabled=true }
                }
                runOnUiThread {
                    if (isDestroyed || !dialog.isShowing || link !== owner) return@runOnUiThread
                    val items=page.optJSONArray("items") ?: return@runOnUiThread
                    if(items.length()==0)options.addView(label(if(page.optBoolean("indexing"))
                        "Atlas is indexing. Try again shortly." else "No matching items.",16))
                    for (i in 0 until items.length()) {
                        val entry=items.getJSONObject(i)
                        val location=if(entry.isNull("location")) "" else " · "+entry.getString("location")
                        options.addView(noteButton(entry,location){
                            if (!pending && link === owner && interruption == null) {
                                dialog.dismiss()
                                select(entry)
                            }
                        },full,dp(52))
                    }
                    if(start>0)options.addView(pill("Previous"){ find(start-6) },full,dp(48))
                    if(page.optBoolean("more"))options.addView(pill("Next"){ find(start+6) },full,dp(48))
                }
            }
        }
        form.addView(pill("Find",true){find(0)},full,dp(48))
        form.addView(options)
        term.addTextChangedListener(object:android.text.TextWatcher {
            override fun beforeTextChanged(s:CharSequence?,start:Int,count:Int,after:Int) {}
            override fun afterTextChanged(s:android.text.Editable?) {}
            override fun onTextChanged(s:CharSequence?,start:Int,before:Int,count:Int) {options.removeAllViews()}
        })
    }
    private fun shelfRow(id:String):JSONObject? {
        val entries=snapshot?.optJSONArray("items") ?: return null
        for(i in 0 until entries.length()) {
            val row=entries.getJSONObject(i)
            if(row.optString("id")==id)return row
        }
        return null
    }
    private fun editLive(item:GardenItem,op:String) {
        if (pending) return
        val revision=snapshot!!.getString("revision")
        val title=EditText(this).apply {hint="Name"}
        val text=EditText(this).apply {
            hint=if(op=="syncTags")"Tags, separated by commas" else "Note"
            setText(when(op){"edit"->item.text;"syncTags"->item.tags.joinToString(", ");else->""})
            minLines=3
        }
        val form=column()
        if(op=="rename")title.setText(item.title)
        if(op in listOf("create","folder","rename"))form.addView(title)
        if(op in listOf("create","edit","syncTags"))form.addView(text)
        val builder=android.app.AlertDialog.Builder(this)
        val warning=TextView(builder.context).apply {
            visibility=View.GONE
            accessibilityLiveRegion=View.ACCESSIBILITY_LIVE_REGION_POLITE
            setPadding(dp(12),dp(8),dp(12),dp(8))
        }
        form.addView(warning,0)
        val attachments=mutableListOf<JSONObject>()
        fun body()=text.text.toString()+attachments.joinToString(""){"\n"+it.getString("raw")}
        if(op=="create" || op=="edit") {
            val entries=if(op=="edit")shelfRow(item.id)?.optJSONArray("links") else null
            var prose=text.text.toString()
            if(entries!=null)while(attachments.size<64){
                val entry=(0 until entries.length()).map{entries.getJSONObject(it)}.firstOrNull{
                    val token=it.optString("raw")
                    token.startsWith("[[") && prose.endsWith("\n"+token)
                } ?: break
                attachments.add(0,entry)
                prose=prose.removeSuffix("\n"+entry.getString("raw"))
            }
            text.setText(prose)
            val rows=column()
            fun render() {
                rows.removeAllViews()
                attachments.forEachIndexed { i, entry ->
                    val button=noteButton(entry,"  ×"){attachments.removeAt(i);render()}
                    button.contentDescription="Remove link to "+entry.optString("title","unavailable item")
                    rows.addView(button,full,dp(48))
                }
            }
            render()
            form.addView(rows)
            form.addView(pill("Add link",true){
                pickDestination("Add link"){target->
                    val raw="[["+target.getString("path")+"]]"
                    val error=when {
                        attachments.any{it.optString("raw")==raw}->"Already linked."
                        attachments.size>=64 || body().length+raw.length+1>12000->"This note has no room for another link."
                        else -> null
                    }
                    if(error==null){attachments.add(target.put("raw",raw));render()}
                    else Toast.makeText(this,error,Toast.LENGTH_SHORT).show()
                }
            },full,dp(48))
        }
        val editor = if(op=="create" || op=="edit") ScrollView(this).apply {addView(form)} else form
        val dialog=builder.setView(editor)
            .setNegativeButton("Cancel",null).setPositiveButton("Save",null).showStyled(style)
        dialog.getButton(android.app.AlertDialog.BUTTON_POSITIVE).setOnClickListener {
            change(op,item.id,item.parent,revision,title.text.toString(),body(),dialog,warning)
        }
    }
    private val exploring get() = interruption == null && directory == null && bin == null
    private fun changeHomeName() {
        val profile = link?.profile ?: return
        val input = EditText(this).apply {
            isSaveEnabled = false
            setSingleLine()
            filters = arrayOf(android.text.InputFilter.LengthFilter(40))
            setText(profile.homeName)
            selectAll()
        }
        android.app.AlertDialog.Builder(this).setTitle("Home name").setView(input)
            .setNegativeButton("Cancel", null).setPositiveButton("Save") { _, _ ->
                PhoneProfile.name(input.text.toString())?.let(::savePreferences)
                    ?: Toast.makeText(this, "Enter a Home name.", Toast.LENGTH_SHORT).show()
            }.showStyled(style)
    }

    private fun savePreferences(packet: JSONObject) {
        val owner = link ?: return
        val profile = owner.profile ?: return
        if (pending || !owner.edit) return
        pending = true
        homeOptions?.isEnabled = false
        policyTicket++
        Thread {
            val reply = runCatching { owner.call("/api/people", packet) }
            runOnUiThread {
                if (isDestroyed || owner !== link) return@runOnUiThread
                pending = false
                homeOptions?.isEnabled = true
                val saved = PhoneProfile.read(reply.getOrNull()?.optJSONObject("profile"))
                if (saved?.id == profile.id) {
                    applyProfile(saved)
                    showLive(retheme = true)
                } else {
                    val status = (reply.exceptionOrNull() as? HomeLink.Failure)?.status
                    val message = if (status == 401 || status == 403) "Ask Home for Edit and Conversations access." else "Check Home and try again."
                    Toast.makeText(this, message, Toast.LENGTH_SHORT).show()
                }
            }
        }.start()
    }

    // Run only explicit actions against the still-visible authenticated selection.
    private fun guidePanel(step: PhoneGuide, item: GardenItem, home: HomeLink, data: JSONObject): View {
        val cursor = HomeLink.guide(this)
        val mode = liveMode
        val create = mode == "Files" && home.edit && item.canCreate
        fun current() = resumed && !pending && exploring && home === link && data === snapshot &&
            liveMode == mode && liveId == item.id && filter.isEmpty() && cursor == HomeLink.guide(this)
        fun move(next: String, action: PhoneGuide.Action = PhoneGuide.Action.STAY) {
            if (!current()) return
            guideHelp = false
            when (action) {
                PhoneGuide.Action.STAY, PhoneGuide.Action.WRITE -> {
                    HomeLink.saveGuide(this, next)
                    showLive()
                    if (action == PhoneGuide.Action.WRITE) editLive(item, "create")
                }
                PhoneGuide.Action.MAP, PhoneGuide.Action.HOME -> exchange {
                    if (action == PhoneGuide.Action.MAP) readLive(item.id, mode="Graph", follow=true)
                    else readLive(follow=true)
                    // A failed or interrupted read must not silently finish the step.
                    if (!isDestroyed && home === link && cursor == HomeLink.guide(this))
                        HomeLink.saveGuide(this, next)
                }
            }
        }
        fun advance(skip: Boolean) {
            val (next, action) = step.advance(create, skip)
            move(next, action)
        }
        val cue = when (step) {
            PhoneGuide.ACCESS -> when {
                home.manage -> "You can manage files on this phone."
                home.edit -> "You can view and edit files."
                else -> "You can view files on this phone."
            }
            PhoneGuide.NOTE -> "Next opens a blank note in this folder."
            PhoneGuide.ATLAS -> "Next opens this item in Atlas."
            PhoneGuide.AUDIENCE -> "Open Gyro to choose who gets a message."
        }
        fun slot() = LinearLayout.LayoutParams(0, dp(48), 1f)
        val previous = step.back(create)
        return column().apply {
            addView(row().apply {
                addView(label("Gyro · " + step.title, 17), LinearLayout.LayoutParams(0, wrap, 1f))
                addView(toolbarIcon(if (guideHelp) "Close help" else "Learn more", "?") {
                    if (current()) { guideHelp = !guideHelp; showLive() }
                }, dp(48), dp(48))
                addView(toolbarIcon("Continue later", "×") { move(step.paused) }, dp(48), dp(48))
            })
            addView(label(if (guideHelp) step.help else cue, 15).apply {
                accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
                setPadding(0, dp(4), 0, dp(8))
            })
            addView(row().apply {
                addView(pill("‹ Back") { previous?.let { move(it.name) } }.apply {
                    isEnabled = previous != null
                    contentDescription = "Back one step"
                }, slot())
                addView(if (step.optional) pill("Skip") { advance(true) } else Space(context), slot())
                val done = step == PhoneGuide.AUDIENCE
                addView(pill(if (done) "Done" else "Next ›", true) { advance(false) }.apply {
                    contentDescription = if (done) "Finish guide" else "Next step"
                }, slot())
            })
        }
    }

    private fun showLive(retheme: Boolean = false) {
        if(!retheme)builderDialog?.dismiss()
        // A local layout change is not a fresh grant. A failed foreground
        // check stays in effect until a new, authenticated directory arrives.
        if (snapshot !== profileSource) {
            policyTicket++
            profileSource = snapshot
            applyProfile(PhoneProfile.read(snapshot?.optJSONObject("profileSettings")))
        }
        closePreview()
        if (!exploring) hideDueCount()
        countBadge = null
        homeOptions = null
        pairedStyle = resolve(lighting, weather)
        val guideKey = HomeLink.guide(this)
        var guide: PhoneGuide? = null
        val map = exploring && liveMode in listOf("Graph","Orbit","Browse")
        hero = exploring && !map && resources.configuration.screenHeightDp > 610 && scene!=null
        if (interruption != null || snapshot == null) forest.stop()
        forest.mix(style, link?.profile)
        scene?.light(style,weather) ?: stage.rootView.invalidate()
        layoutForest(exploring && liveMode == "Orbit")
        val page=column().apply {
            setPadding(dp(18),dp(18),dp(18),dp(22))
            background=Plasma.fill(style.panel,dp(30).toFloat())
        }
        val header=row().apply {
            setPadding(dp(15),0,dp(15),0)
            if(exploring){
                if(visits.back==null && visits.forward==null){
                    addView(label(link?.profile?.homeName ?: "Home",19).apply {
                        maxLines = 1
                        maxWidth = dp((resources.configuration.screenWidthDp - 210).coerceIn(72, 176))
                        ellipsize = android.text.TextUtils.TruncateAt.END
                        setPadding(dp(14),0,dp(14),0)
                        background=Plasma.fill(style.panel,dp(24).toFloat())
                    },wrap,dp(48))
                }else{
                    fun arrow(forward:Boolean) {
                        val rtl=resources.configuration.layoutDirection==View.LAYOUT_DIRECTION_RTL
                        addView(toolbarIcon(if (forward) "Forward" else "Back",
                            if (forward != rtl) "→" else "←") { revisit(forward) }, dp(48), dp(48))
                    }
                    if(visits.back!=null)arrow(false)
                    if(visits.back!=null && visits.forward!=null)addView(Space(context),dp(6),1)
                    if(visits.forward!=null)arrow(true)
                }
                // Keep Home options anchored, even on narrow displays.
                val trailing = row().apply {
                    gravity = Gravity.END or Gravity.CENTER_VERTICAL
                    if (liveMode == "Files")
                        addView(toolbarIcon("Search", android.R.drawable.ic_menu_search) { search() }, dp(48), dp(48))
                    countBadge = label("", 14, style.activeInk).apply {
                        isSaveEnabled = false
                        typeface = Typeface.DEFAULT_BOLD
                        fontFeatureSettings = "tnum"
                        maxLines = 2
                        gravity = Gravity.CENTER
                        setAutoSizeTextTypeUniformWithConfiguration(11, 14, 1, TypedValue.COMPLEX_UNIT_SP)
                        setPadding(dp(6), 0, dp(6), 0)
                        background = Plasma.fill(style.active, dp(20).toFloat())
                        visibility = View.GONE
                    }.also { addView(it, wrap, dp(40)) }
                }
                addView(trailing, LinearLayout.LayoutParams(0, dp(48), 1f))
                addView(toolbarIcon("Open Gyro", android.R.drawable.ic_dialog_email, ::openGyro), dp(48), dp(48))
                val options = toolbarIcon("Home options", "⋯") {}
                homeOptions = options
                options.setOnClickListener {
                    if (pending) return@setOnClickListener
                    style.choices(options){
                        if (liveMode == "Files") {
                            link?.history?.current(snapshot?.opt("revision"))?.let { offer ->
                                for (direction in FileHistory.Direction.entries) {
                                    val label = offer.label(direction) ?: continue
                                    item(label) { replay(direction, offer) }
                                }
                            }
                        }
                        item("Find in Atlas") { findInAtlas() }
                        item("Calendar") { openCalendar() }
                        if (link?.profile != null) {
                            item("People") { openProfile(false) }
                            if (link?.edit == true) item("Home name") { changeHomeName() }
                        }
                        if (familyVisits != null) item("Visit family") { forest.stop(); familyVisits?.open() }
                        familyVisits?.let { item(it.assistedLabel) { forest.stop(); familyVisits?.chooseMeeting() } }
                        item("Smart Home") { openDevices() }
                        val canChangeMood = if (link?.profile != null) link?.edit == true else link?.profileName == null
                        if (canChangeMood) item("Lighting") {
                            style.choices(options) {
                                for (choice in GardenLighting.entries) item(choice.label, choice == lighting) change@{
                                    if (link?.profile != null) {
                                        savePreferences(PhoneProfile.mood(light = choice.key))
                                        return@change
                                    }
                                    lighting = choice
                                    getPreferences(MODE_PRIVATE).edit().putString("light",choice.key).apply()
                                    showLive(retheme = true)
                                }
                            }
                        }
                        if (canChangeMood) item("Weather · "+weather.label) {
                            style.choices(options) {
                                for (choice in GardenWeather.entries) item(choice.label, choice == weather) change@{
                                    if (link?.profile != null) {
                                        savePreferences(PhoneProfile.mood(weather = choice.name.lowercase()))
                                        return@change
                                    }
                                    weather = choice
                                    getPreferences(MODE_PRIVATE).edit().putString("weather",choice.name).apply()
                                    showLive(retheme = true)
                                }
                            }
                        }
                        item("Refresh") { refreshVisit() }
                        if (canChangeMood && link?.profile != null) item("Forest") {
                            val look = link?.profile
                            style.choices(options) {
                                item("Still", look?.still == true) {
                                    savePreferences(JSONObject().put("op","preferences")
                                        .put("mood",JSONObject().put("still",look?.still != true)))
                                }
                                item("Soft", look?.soft == true) {
                                    savePreferences(JSONObject().put("op","preferences")
                                        .put("mood",JSONObject().put("soft",look?.soft != true)))
                                }
                                item("Slow Gyro", look?.slowGyro == true) {
                                    savePreferences(JSONObject().put("op","preferences")
                                        .put("mood",JSONObject().put("slowGyro",look?.slowGyro != true)))
                                }
                                item("Pearl", look?.pearl == true) {
                                    savePreferences(JSONObject().put("op","preferences")
                                        .put("mood",JSONObject().put("pearl",look?.pearl != true)))
                                }
                                item("Rare calls", look?.rareCalls == true) {
                                    savePreferences(JSONObject().put("op","preferences")
                                        .put("mood",JSONObject().put("rareCalls",look?.rareCalls != true)))
                                }
                            }
                        }
                        item("Ambient sound", forest.active) {
                            if (forest.active) forest.stop() else if (interruption == null) forest.start(style, link?.profile)
                        }
                        if (forest.active && canChangeMood && link?.profile != null) item("Mix") {
                            style.choices(options) {
                                PhoneProfile.channels.forEachIndexed { index, name ->
                                    val level = link?.profile?.levels?.get(index) ?: 100
                                    item(name.replaceFirstChar { it.uppercase() } + " · $level%") {
                                        savePreferences(JSONObject().put("op","preferences")
                                            .put("mood",JSONObject().put(name,(level+25)%125)))
                                    }
                                }
                            }
                        }
                        if (link?.manage == true) item("Trash") { trash() }
                        item("Forget on this phone") { if (!pending) forget() }
                        if (snapshot != null && liveMode == "Files" && filter.isEmpty()) {
                            item(if (guide != null) "Continue later" else PhoneGuide.menu(guideKey)) {
                                if (!pending && options.isAttachedToWindow && guideKey == HomeLink.guide(this@GardenTrial)) {
                                    guideHelp = false
                                    val next = guide?.paused ?: PhoneGuide.resume(guideKey).name
                                    HomeLink.saveGuide(this@GardenTrial, next)
                                    showLive()
                                }
                            }
                        }
                    }
                }
                addView(options,dp(48),dp(48))
            }
        }
        fun control(name:String,action:()->Unit) = page.addView(pill(name,true,run=action),full,dp(50))
        fun gap()=page.addView(Space(this),full,dp(12))
        fun actions(vararg buttons:Pair<String,()->Unit>){
            val line=row()
            for((name,action) in buttons){
                line.addView(pill(name,true,run=action),LinearLayout.LayoutParams(0,dp(50),1f).apply{marginEnd=dp(4)})
            }
            page.addView(line);gap()
        }
        var revealedRow: View? = null
        fun mount(){
            val content=column().apply {
                if(exploring)addView(header,full,dp(52))
                val scroll=ScrollView(context).apply {
                    val area=column().apply {
                        setPadding(dp(14),dp(if(hero && guide == null)162 else 16),dp(14),dp(28))
                        addView(page,full,wrap)
                    }
                    addView(area,full,wrap)
                }
                addView(scroll,full,full)
            }
            if (retheme) {
                val previous = (stage.getChildAt(0) as? LinearLayout)?.let { it.getChildAt(it.childCount-1) as? ScrollView }
                val offset = previous?.scrollY ?: 0
                val scroll = content.getChildAt(content.childCount-1)
                scroll.post { scroll.scrollTo(0, offset) }
            }
            val route = if (interruption != null || snapshot == null) null else {
                val screen = when {
                    bin != null -> "trash"
                    directory != null -> "move-" + directory?.optString("id")
                    guide != null -> "guide-" + guideKey
                    else -> "library"
                }
                PageRoute(screen, location(), snapshot?.optString("revision"))
            }
            motion.mount(content, route, resumed, recolor = retheme)
            if (!retheme) revealedRow?.let { row ->
                row.post {
                    if (row.isAttachedToWindow) row.requestRectangleOnScreen(
                        android.graphics.Rect(0, 0, row.width, row.height), true)
                }
            }
            updateDueCount()
        }
        interruption?.let { reason ->
            if (reason == Interruption.UNAVAILABLE) {
                page.addView(label("This Atlas address is unavailable on this Home.", 17)); gap()
                control("Return to Library") { exchange { readLive() } }
            } else if(reason==Interruption.REVOKED){
                page.addView(label("Access revoked",24));gap()
                page.addView(label("Get a new code from Devices in Home to reconnect.",17));gap()
                control("Pair again"){if(!pending){forget();connect()}}
            }else{
                page.addView(label("Home unavailable",24));gap()
                page.addView(label("Check that Home is running and connected to your network.",17));gap()
                control("Retry connection"){exchange{retryVisit?.let(::readVisit) ?: readLive(liveId,at,filter,liveMode,restoreGroup=group)}}
                if (retryVisit?.let { it.mode != "Files" || it.reveal != null } == true) control("Return to Library") { exchange { readLive() } }
                control("Forget on this phone"){if(!pending)forget()}
            }
            mount();return
        }
        bin?.let{trash->
            page.addView(label("Trash",30));gap()
            control("Back to Files"){if(!pending){bin=null;showLive()}}
            val entries=trash.getJSONArray("items")
            if(entries.length()==0)page.addView(label("Trash is empty",18))
            for(i in 0 until entries.length()){
                val row=entries.getJSONObject(i)
                gap();page.addView(label(row.getString("title"),18))
                control("Restore"){change("restore",row.getString("id"),row.getString("parent"),trash.getString("revision"))}
            }
            val range=trash.getJSONObject("shelf")
            val offset=range.getInt("start")
            val limit=range.getInt("limit")
            if(offset>0)control("Previous"){trash(maxOf(0,offset-limit))}
            if(offset+limit<range.getInt("total"))control("Next"){trash(offset+limit)}
            mount();return
        }
        val data=snapshot
        if(data!=null){
            val rows=data.getJSONArray("items")
            // Keep artwork separate from navigation, grants and tool dispatch.
            val symbols = (0 until rows.length()).associate { i ->
                val row = rows.getJSONObject(i)
                row.getString("id") to marks.symbol(row)
            }
            val all=List(rows.length()){i->
                val o=rows.getJSONObject(i)
                val tags=o.optJSONArray("tags")?:JSONArray()
                GardenItem(o.getString("id"),o.getString("title"),if(o.isNull("parent"))null else o.getString("parent"),
                    o.getBoolean("garden"),emptyList(),if(o.isNull("text"))null else o.getString("text"),
                    o.optBoolean("modifiable"),o.optBoolean("canCreate"),List(tags.length()){tags.getString(it)})
            }
            val focusIndex = all.indexOfFirst { it.id == liveId }
            if (focusIndex < 0) return
            val item = all[focusIndex]
            val revision=data.getString("revision")
            directory?.let{dir->
                val id=dir.getString("id")
                page.addView(label("Move "+item.title,21));gap()
                if(!dir.isNull("parent"))control("Up"){folders(item,dir.getString("parent"))}
                page.addView(label(dir.getString("title"),30));gap()
                if(id!=item.parent)control("Move here"){change("move",item.id,item.parent,revision)}
                control("Cancel"){if(!pending){directory=null;showLive()}}
                val entries=dir.getJSONArray("items")
                for(i in 0 until entries.length()){
                    val f=entries.getJSONObject(i)
                    gap();control(f.getString("title")){folders(item,f.getString("id"))}
                }
                val start=dir.getInt("start")
                if(start>0)control("Previous"){folders(item,id,maxOf(0,start-24))}
                if(start+entries.length()<dir.getInt("total"))control("Next"){folders(item,id,start+24)}
                mount();return
            }
            val detail=data.optJSONObject("detail")
            val home = link
            if (home != null && filter.isEmpty() && (liveMode == "Files" ||
                    liveMode == "Graph" && guideKey == PhoneGuide.AUDIENCE.name)) {
                guide = PhoneGuide.current(guideKey, liveMode == "Files" && home.edit && item.canCreate)
                guide?.let { page.addView(guidePanel(it, item, home, data)); gap() }
            }
            val results=data.optJSONObject("shelf")?.getJSONArray("ids")
            val byId=all.associateBy{it.id}
            val children=when{
                results!=null -> (0 until results.length()).mapNotNull{byId[results.getString(it)]}
                else -> all.filter{it.parent==item.id}
            }
            val heading=row()
            if(item.parent!=null){
                val up = toolbarIcon("Up", "↑") { exchange { readLive(item.parent, mode=liveMode, follow=true) } }
                heading.addView(up,dp(48),dp(48))
                heading.addView(Space(this),dp(12),1)
            }
            val category = mediaTitle
            val title = category?.let {
                val search = filter.substringAfter(' ', "")
                if (search.isBlank()) it else "$it · $search"
            } ?: filter.ifEmpty{item.title}
            heading.addView(label(title,28).apply {
                maxLines=2
                ellipsize=android.text.TextUtils.TruncateAt.END
            }, LinearLayout.LayoutParams(0,wrap,1f))
            if (liveMode == "Files" && item.garden && item.parent == null && filter.isEmpty() && link?.profile?.shared != false) {
                heading.addView(pill("Shared") { openProfile(true) }.apply {
                    leadingIcon(android.R.drawable.ic_menu_share)
                }, wrap, dp(48))
            }
            page.addView(heading)
            gap()
            val openable=rows.getJSONObject(focusIndex).optBoolean("openable",true)
            val modes = if (item.garden && filter.isEmpty())
                listOf(HomeView.FILES, HomeView.GRAPH, if (liveMode == "Browse") HomeView.BROWSE else HomeView.ORBIT, HomeView.META)
                else listOf(HomeView.FILES, HomeView.GRAPH, HomeView.META)
            val active = modes.firstOrNull { it.key == liveMode }
            page.addView(ViewSelector(this, style, modes, active) { mode ->
                if (!pending) when {
                    mode == HomeView.FILES -> exchange {
                        readLive(if (openable) item.id else lastFile, if (filter.isBlank()) 0 else at, filter,
                            follow=location()?.leavesAtlas(openable) == true, restoreGroup=group)
                    }
                    detail != null || mode == HomeView.GRAPH && filter.isNotEmpty() -> { liveMode=mode.key;showLive() }
                    else -> exchange { readLive(item.id, mode=mode.key) }
                }
            }, full, wrap)
            gap()
            val place=data.optJSONObject("place")
            if(place!=null && liveMode!="Files") {
                val go = if (place.has("graft")) toolbarIcon("Via Apps", android.R.drawable.ic_menu_directions) {}
                    else toolbarIcon("Go to", android.R.drawable.ic_menu_compass) {}
                go.setOnClickListener {
                    val menu=PopupMenu(this,go)
                    menu.menu.setGroupDividerEnabled(true)
                    fun choice(section: Int, title: String, select: () -> Unit) {
                        menu.menu.add(section, 0, 0, title).setOnMenuItemClickListener {
                            if (!pending && data === snapshot) select()
                            true
                        }
                    }
                    fun destination(section: Int, title: String, id: String) {
                        choice(section, title) { exchange { readLive(id, mode=liveMode, follow=true) } }
                    }
                    for (name in listOf("Home","Library","Apps"))
                        destination(1, if (name == "Home") link?.profile?.homeName ?: name else name, place.getString(name.lowercase()))
                    if (data.optBoolean("supportsFavorites")) choice(1, "Favorites") {
                        exchange { readLive(place.getString("library"), 0, "is:favorite",
                            if (liveMode == "Graph") "Graph" else "Files", follow=true) }
                    }
                    place.optJSONArray("shortcuts")?.let { pins ->
                        for (i in 0 until pins.length()) byId[pins.getString(i)]?.let { destination(2, it.title, it.id) }
                    }
                    val address = place.getString("address")
                    fun copyAddress() {
                        if (data !== snapshot) return
                        getSystemService(android.content.ClipboardManager::class.java)
                            .setPrimaryClip(android.content.ClipData.newPlainText("Atlas", address))
                    }
                    choice(3, "Find in Atlas") { findInAtlas() }
                    choice(3, "Open address") { openAddress() }
                    choice(3, "Show address") {
                        android.app.AlertDialog.Builder(this).setTitle("Atlas address")
                            .setMessage(AtlasTarget.dimensions(address) + "\n\n" + address)
                            .setPositiveButton("Copy address") { _, _ -> copyAddress() }
                            .setNegativeButton("Close", null).showStyled(style)
                    }
                    choice(3, "Copy address") { copyAddress() }
                    menu.show()
                }
                if (detail?.opt("version") == false && data.opt("focus") == item.id) {
                    heading.addView(toolbarIcon("Conversations", android.R.drawable.ic_menu_send) {
                        if (snapshot === data && liveId == item.id) openProfile(false, item.id)
                    }, dp(48), dp(48))
                }
                heading.addView(go, dp(48), dp(48))
                if (place.optJSONObject("app") != null) {
                    heading.addView(Space(this), dp(6), 1)
                    heading.addView(toolbarIcon("Run app", android.R.drawable.ic_media_play) {
                        if (!pending) runCurrentApp()
                    }, dp(48), dp(48))
                }
                if(data.optBoolean("canBuildApps")){
                    val app=place.optJSONObject("app")
                    if(app==null){
                        control("New app"){buildApp(null,revision,"New app")}
                        gap()
                    } else {
                        val pinned=app.optBoolean("pinned")
                        actions("Edit app" to {buildApp(item.id,revision,item.title)},
                            (if(pinned)"Remove from Apps" else "Add to Apps") to {
                                appShortcut(item.id,revision,pinned,place.getString("apps"))
                            })
                    }
                } else if(data.optJSONObject("detail")?.optString("role")=="builder"){
                    page.addView(label("To build apps, ask the owner to share Builder in Devices on Home.",16))
                }
            }
            if(liveMode=="Orbit" || liveMode=="Browse"){
                val visible = children.drop(group).take(6)
                fun enter(child: GardenItem) {
                    if (pending) return
                    front = child.id
                    exchange { readLive(child.id, mode=if(child.garden) liveMode else "Meta", follow=true) }
                }
                if (visible.isEmpty()) page.addView(label("Nothing here yet",17,style.quiet))
                else {
                    if (liveMode=="Orbit") page.addView(orbit(visible, symbols, ::enter), full, wrap)
                    else for(child in visible) {
                        page.addView(row().apply {
                            action(child.title) { enter(child) }
                            addView(mark(symbols.getValue(child.id)),dp(48),dp(48))
                            addView(label(child.title,17).apply { maxLines=2 },LinearLayout.LayoutParams(0,wrap,1f))
                            minimumHeight=dp(52)
                        },full,wrap)
                        gap()
                    }
                    val toggle = if(liveMode=="Browse") "Orbit" else "Browse"
                    control(toggle) { liveMode=toggle;showLive() }
                    data.optJSONObject("shelf")?.let { shelf ->
                        val total=shelf.getInt("total")
                        if(total>6)page.addView(graphPager(total,shelf.getInt("limit")),full,wrap)
                    }
                }
            } else if(liveMode=="Graph"){
                val center=if(filter.isEmpty())item else GardenItem("search",category ?: filter,null,true,emptyList())
                val visible=children.drop(group).take(6)
                val parent=if(detail!=null) item.parent?.let{byId[it]} else null
                val near=if(parent!=null && parent !in visible) listOf(parent)+visible else visible
                page.addView(neighborhood(center,near,symbols){next->
                    if (!pending && next != center) exchange {
                        val pins = place?.optJSONArray("shortcuts")
                        val shortcut = pins != null && (0 until pins.length()).any { pins.optString(it) == next.id }
                        val visit = location()
                        val path = when {
                            detail?.optBoolean("note") == true && !detail.optBoolean("version") && next.parent == item.id ->
                                visit?.growthAddress(next.id)
                            next == parent -> if (detail?.optBoolean("version") == true) visit?.growthAddress(null) else null
                            else -> visit?.graphAddress(shelfRow(next.id)?.optString("linkedAddress")?.ifEmpty { null }, shortcut)
                        }
                        readLive(next.id, mode="Graph", follow=true, linkedAddress=path)
                    }
                    else if(!pending && filter.isNotEmpty()){
                        // A search center represents this shelf, not a Crux with its own Meta page.
                        liveMode = "Files"
                        lastFile = liveId
                        showLive()
                    } else if(!pending && detail!=null){liveMode="Meta";showLive()}
                },full,dp(436))
                data.optJSONObject("shelf")?.let { shelf ->
                    val total=shelf.getInt("total")
                    if(total>6)page.addView(graphPager(total,shelf.getInt("limit")),full,wrap)
                }
            }else{
                if (filter.isEmpty() && openable && !item.garden && item.text == null &&
                    (0 until rows.length()).any { index ->
                        val candidate = rows.getJSONObject(index)
                        candidate.getString("id") == item.id && candidate.opt("original") == true
                    }) {
                    val previewMode = liveMode
                    control("Preview") {
                        val home = link
                        if (home != null && !pending && resumed) {
                            closePreview()
                            forest.stop()
                            val preview = PhonePreview(this, style, home, item, revision) {
                                connected && resumed && !isFinishing && !isDestroyed && !pending &&
                                    home === link && liveId == item.id && liveMode == previewMode && data === snapshot
                            }
                            filePreview = preview
                            preview.open()
                        }
                    }
                    if (OriginalReader.supports(item.title)) control("Open original") {
                        val home = link
                        if (home != null && !pending && resumed) {
                            closePreview()
                            val reader = OriginalReader(this, style, home, item, revision, playbackPositions) {
                                connected && resumed && !isFinishing && !isDestroyed && !pending &&
                                    home === link && liveId == item.id && liveMode == previewMode && data === snapshot
                            }
                            originalReader = reader
                            reader.open()
                        }
                    }
                    gap()
                }
                detail?.let{meta->
                    val atlas=AtlasDetail(meta::opt)
                    val saved = meta.optBoolean("version")
                    page.addView(label(if(saved) "Saved version" else if(place?.has("app")==true)"App" else atlas.kind(item.garden),18))
                    if(saved && item.parent!=null) {
                        gap()
                        control("View current") {
                            exchange { readLive(item.parent, mode="Meta", follow=true, linkedAddress=location()?.growthAddress(null)) }
                        }
                    }
                    if (place != null) when (meta.optString("role")) {
                        "photos", "music", "films", "books" -> {
                            if (meta.optString("role") == "books")
                                control("Offline Wikipedia") { openReader(true) }
                            control("Browse in Library") {
                                exchange { readLive(place.getString("library"), 0, "media:" + meta.getString("role"), follow=true) }
                            }
                        }
                        "games" -> page.addView(label("Home computer only", 16, style.quiet))
                        "migrate" -> {
                            page.addView(label("Import access · Devices on Home", 16, style.quiet))
                            control("Browse Library") { exchange { readLive(place.getString("library"), mode="Files", follow=true) } }
                        }
                        "builder" -> {
                            control("Browse Apps") { exchange { readLive(place.getString("apps"), mode="Browse", follow=true) } }
                        }
                        "gyro" -> {
                            if (link?.profile?.ai != false) control("Talk to Gyro") { openReader(false) }
                            control("Offline Wikipedia") { openReader(true) }
                            if (link?.profile?.ai != false) control("Ask about a timer") { openCalendar(ask = true) }
                            if (link?.profile?.ai != false) control("Ask about Smart Home") { openDevices(ask = true) }
                        }
                        "calendar" -> control("Open Calendar") { openCalendar() }
                        "smartHome" -> control("Open Smart Home") { openDevices() }
                        "visit" -> if (familyVisits != null) control("Visit family") { forest.stop(); familyVisits?.open() }
                        "settings" -> control("Phone settings") { homeOptions?.performClick() }
                        "mood" -> control("Lighting and weather") { homeOptions?.performClick() }
                    }
                    val access = data.optString("noteVersions")
                    if (saved && item.parent != null && access in listOf("edit", "read")) {
                        gap()
                        control("Compare with current") {
                            noteVersion(item.parent, item.id, revision, access == "edit")
                        }
                    } else if (!saved && meta.optBoolean("note") && access == "edit") {
                        gap()
                        control("Save version") { noteVersion(item.id, null, revision, true) }
                    } else if (saved && access.isEmpty()) {
                        gap()
                        page.addView(label("To compare, ask the Home owner to share note versions in Devices.", 15, style.quiet))
                    }
                    val ancestors=meta.optJSONArray("ancestors")
                    if(ancestors!=null && ancestors.length()>0) {
                        gap()
                        page.addView(label("Location",15,style.quiet))
                        val trail=row()
                        for(i in 0 until ancestors.length()){
                            val ancestor=ancestors.getJSONObject(i)
                            val name=ancestor.getString("title")
                            val id=ancestor.getString("id")
                            if(i>0)trail.addView(label(" › ",17))
                            val crumb=pill(name) {
                                exchange{readLive(id,mode="Graph",follow=true)}
                            }.apply {
                                contentDescription="Browse $name in Atlas"
                                setPadding(dp(6),0,dp(6),0)
                                minimumWidth=dp(48)
                            }
                            trail.addView(crumb,wrap,dp(48))
                        }
                        page.addView(HorizontalScrollView(this).apply{addView(trail)},full,wrap)
                    }else if(!meta.isNull("location"))page.addView(label("In "+meta.getString("location"),17))
                    if (openable && !saved) {
                        gap()
                        val open = { exchange { readLive(item.id, follow=true) } }
                        if (!item.garden && item.parent != null && place != null) {
                            actions("Open in Files" to open, "Show in folder" to {
                                exchange { readLive(item.parent, follow=true, reveal=place.getString("address")) }
                            })
                        } else control("Open in Files", open)
                    }
                    for((key,value) in atlas.facts(item.garden)){
                        gap()
                        page.addView(row().apply {
                            addView(label(key,16,style.quiet),LinearLayout.LayoutParams(0,wrap,2f))
                            addView(label(value,16).apply{gravity=Gravity.END},LinearLayout.LayoutParams(0,wrap,3f))
                        },full,wrap)
                    }
                    val count = meta.optInt("children")
                    if(meta.optBoolean("note") && !saved && count > 0) {
                        val versions = children.drop(group).take(6).filter { it.parent==item.id }
                        for (version in versions) {
                            gap()
                            control(version.title) {
                                exchange { readLive(version.id, mode="Meta", follow=true,
                                    linkedAddress=location()?.growthAddress(version.id)) }
                            }
                        }
                        if(versions.isEmpty()) control("Show versions") { exchange { readLive(item.id,mode="Meta") } }
                        else if(count>6) page.addView(graphPager(count,data.getJSONObject("shelf").getInt("limit")),full,wrap)
                    }
                }
                if (filter.isEmpty() && item.text != null) {
                    if (liveMode == "Files") {
                        control("Save text copy…") { exportNote(item, revision) }
                        gap()
                    }
                    val note=shelfRow(item.id)
                    val entries=note?.optJSONArray("links")
                    if(entries!=null)for(i in 0 until entries.length()){
                        val entry=entries.getJSONObject(i)
                        val target=entry.optString("id")
                        val path = if (entry.isNull("context")) null else entry.getString("path")
                        val button=noteButton(entry){
                            val view = if(entry.optString("kind")=="note" && entry.isNull("context")) "Files" else "Meta"
                            if(target.isNotEmpty())exchange{readLive(target,mode=view,follow=true,linkedAddress=path)}
                        }
                        button.isEnabled=target.isNotEmpty()
                        page.addView(button,full,dp(50))
                        gap()
                    }
                    page.addView(label(note?.optString("displayText",item.text) ?: item.text, 19).apply { setTextIsSelectable(true) })
                }
                gap()
                if(liveMode=="Files"){
                    if(item.garden && filter.isEmpty() && data.optBoolean("supportsFavorites")) {
                        actions("Favorites" to {exchange { readLive(item.id, 0, "is:favorite", follow=true) }})
                    }
                    if(link?.edit==true && filter.isEmpty()){
                        if(item.modifiable && data.optBoolean("supportsFavorites")) {
                            val starred = rows.getJSONObject(focusIndex).optBoolean("star")
                            actions((if(starred) "Unfavorite" else "Favorite") to {
                                change("star", item.id, item.parent, revision, favorite = !starred)
                            })
                        }
                        if(item.canCreate && data.optBoolean("canImport")) control("Import files") {
                            selectFiles(item.id, item.title, revision)
                        }
                        if(item.canCreate)actions("New note" to {editLive(item,"create")},"New folder" to {editLive(item,"folder")})
                        if(item.modifiable) {
                            val tools=row()
                            if(item.text!=null)tools.addView(pill("Edit note",true){editLive(item,"edit")},wrap,dp(48))
                            tools.addView(pill("Tags"){editLive(item,"syncTags")},wrap,dp(48))
                            if(link?.manage==true) {
                                val more=pill("⋯"){}
                                more.action("File options"){
                                    style.choices(more) {
                                        item("Rename") { editLive(item,"rename") }
                                        item("Move") { folders(item,all.first().id) }
                                        item("Move to Trash") {
                                            android.app.AlertDialog.Builder(this@GardenTrial)
                                                .setMessage("Move "+item.title+" to Trash?")
                                                .setNegativeButton("Cancel",null).setPositiveButton("Confirm trash"){_,_->
                                                    change("trash",item.id,item.parent,revision)
                                                }.showStyled(style)
                                        }
                                    }
                                }
                                tools.addView(more,dp(52),dp(48))
                            }
                            page.addView(tools)
                        }
                    }
                    if(filter.isNotEmpty()){
                        actions((if(category == null) "Clear" else "Clear filter") to {exchange{readLive(item.id)}})
                        if(children.isEmpty())page.addView(label("No matches",17))
                    }
                }
                if (filter.isEmpty()) for (tag in item.tags) {
                    val library = place?.takeIf { liveMode == "Meta" }?.getString("library")
                    actions("#$tag" to {
                        exchange {
                            readLive(library ?: lastFile, 0, "#$tag", if (library != null) "Graph" else "Files", follow=true)
                        }
                    })
                }
                if(liveMode=="Files" && (item.garden || filter.isNotEmpty()))for(child in children){
                    gap()
                    val folders=if(filter.isEmpty()) emptyList() else gardenPath(child.id,byId).dropLast(1)
                    val trail=folders.joinToString(" › "){it.title}
                    val cell=row().apply{
                        isSelected = child.id == data.optJSONObject("shelf")?.optString("revealed")
                        if (isSelected) revealedRow = this
                        addView(mark(symbols.getValue(child.id)),dp(48),dp(52))
                        val title=column().apply {
                            addView(label(child.title,18))
                            if(trail.isNotEmpty())addView(label(trail,14,style.quiet))
                            setPadding(0,dp(6),dp(6),dp(6))
                        }
                        addView(title,LinearLayout.LayoutParams(0,wrap,1f))
                        action(if(trail.isEmpty())child.title else child.title+", "+trail){
                            exchange{readLive(child.id,follow=true)}
                        }
                    }
                    if(folders.isEmpty())page.addView(cell,full,wrap)
                    else {
                        val places=pill("Folders",true){}
                        places.action("Folders for "+child.title){
                            style.choices(places) {
                                for (folder in folders) item(folder.title) {
                                    exchange{readLive(folder.id,follow=true)}
                                }
                            }
                        }
                        page.addView(row().apply {
                            addView(cell,LinearLayout.LayoutParams(0,wrap,1f))
                            addView(Space(context),dp(6),1)
                            addView(places,wrap,dp(48))
                        },full,wrap)
                    }
                }
            }
            data.optJSONObject("shelf")?.let{p->
                if(!p.isNull("notice"))page.addView(label(p.getString("notice"),16))
                if(liveMode=="Files" && (item.garden || filter.isNotEmpty())){
                    val step=p.getInt("limit")
                    if(at>0)control("Previous"){exchange{readLive(item.id,maxOf(0,at-step),filter,liveMode)}}
                    if(at+step<p.getInt("total"))control("Next"){exchange{readLive(item.id,at+step,filter,liveMode)}}
                }
            }
        }
        mount()
    }

    // Keep the swipe local. Only opening a pearl enters a new location.
    private fun orbit(items: List<GardenItem>, symbols: Map<String, String>, open: (GardenItem) -> Unit): View {
        val strip = row()
        var index = items.indexOfFirst { it.id == front }.coerceAtLeast(0)
        val card = column().apply { gravity = Gravity.CENTER }
        val title = label("",18).apply { gravity = Gravity.CENTER; maxLines=2 }
        fun turn(delta: Int) {
            index = (index + delta + items.size) % items.size
            val child = items[index]
            front = child.id
            title.text = child.title
            card.removeAllViews()
            card.addView(mark(symbols.getValue(child.id)),full,dp(148))
            card.addView(title,full,dp(58))
            card.action("Open " + child.title, graphNode=true) { open(child) }
            if(delta!=0 && android.animation.ValueAnimator.areAnimatorsEnabled()) {
                card.translationX = (delta * dp(24)).toFloat()
                card.animate().translationX(0f).setDuration(200).start()
            }
        }
        if(items.size>1) {
            var down=0f
            card.setOnTouchListener { view, event ->
                when(event.actionMasked) {
                    MotionEvent.ACTION_DOWN -> down=event.x
                    MotionEvent.ACTION_UP -> {
                        val dx=event.x-down
                        if(abs(dx)>dp(36)) turn(if(dx>0) -1 else 1)
                        else view.performClick()
                    }
                }
                true
            }
        }
        fun arrow(glyph:String,name:String,delta:Int) = pill(glyph) { turn(delta) }.apply {
            contentDescription=name
            setPadding(0,0,0,0)
            textSize=28f
            if(items.size<2) visibility=View.INVISIBLE
        }
        strip.addView(arrow("‹","Previous item",-1),dp(48),dp(48))
        strip.addView(card,LinearLayout.LayoutParams(0,wrap,1f))
        strip.addView(arrow("›","Next item",1),dp(48),dp(48))
        turn(0)
        return strip
    }

    // The parent is context. Only owner results count toward the range.
    private fun graphPager(total:Int,limit:Int):View {
        val first=at+group
        val last=(total-1)/6*6
        fun jump(offset:Int) {
            if(pending || offset !in 0 until total)return
            val start=offset-offset%limit
            if(at==start){group=offset-start;front=null;showLive()}
            else exchange{readLive(liveId,start,filter,liveMode,restoreGroup=offset-start)}
        }
        fun arrow(glyph:String,name:String,target:Int)=pill(glyph){jump(target)}.apply {
            textSize=28f
            setPadding(0,0,0,0)
            contentDescription=name
            isEnabled=target in 0 until total
            if(!isEnabled)visibility=View.INVISIBLE
        }
        val range="${first+1}–${minOf(first+6,total)} of $total"
        return row().apply {
            addView(arrow("‹","Previous group",first-6),dp(48),dp(48))
            addView(label("$range  ⌄",16).apply {
                gravity=Gravity.CENTER
                stateDescription=range
                action("Jump to group"){
                    if (!pending) style.choices(this) {
                        fun choice(name:String,target:Int){
                            item(name) { jump(target) }
                        }
                        if(first>0)choice("First group",0)
                        if(first>limit)choice("Back $limit",first-limit)
                        if(first+limit<last)choice("Forward $limit",first+limit)
                        if(first<last)choice("Last group",last)
                    }
                }
            },LinearLayout.LayoutParams(0,dp(48),1f))
            addView(arrow("›","Next group",first+6),dp(48),dp(48))
        }
    }

    /** One hop, with a distinct line for references across branches. */
    private fun neighborhood(center: GardenItem, nearby:List<GardenItem> = nav.neighborhood,
                             symbols: Map<String, String> = emptyMap(), tap:((GardenItem)->Unit)?=null): View {
        val nodes = nearby + center
        val prefs = getPreferences(MODE_PRIVATE)
        var spatial = prefs.getBoolean("atlasSpatial", true)
        var turn = 0f
        var tilt = .42f
        var zoom = 1f
        var panX = 0f
        var panY = 0f
        val tools = row().apply {
            background = Plasma.fill(style.field, dp(28).toFloat())
            setPadding(dp(4), dp(4), dp(4), dp(4))
        }
        val map = object : ViewGroup(this) {
            val points = Array(nodes.size) { PointF() }
            val depth = FloatArray(nodes.size)
            val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { strokeWidth = density }
            val slop = ViewConfiguration.get(context).scaledTouchSlop
            var dragging = false
            var lastX = 0f
            var lastY = 0f
            var span = 0f

            fun project() {
                val pitch = if (spatial) tilt else 0f
                for (i in nodes.indices) {
                    val angle = 2*PI*i/maxOf(1, nearby.size) - PI/2 + (if (spatial) turn else 0f)
                    val y = sin(angle).toFloat()
                    val active = i == nearby.size
                    depth[i] = if (active) 1f else 1f / (1f - .3f*y*sin(pitch))
                    val radius = if (active) 0f else .32f*zoom*depth[i]
                    val point = points[i]
                    point.set(width*(.5f + panX + radius*cos(angle).toFloat()), height*(.46f + panY + radius*y*cos(pitch)))
                    val child = getChildAt(i)
                    child.translationX = point.x - child.measuredWidth/2f
                    child.translationY = point.y - dp(31)
                }
                invalidate()
            }

            fun adjust(factor: Float, x: Float = width*.5f, y: Float = height*.46f, dx: Float = 0f, dy: Float = 0f) {
                if (width == 0 || height == 0) return
                val next = (zoom * factor).coerceIn(.7f,3f)
                val delta = next/zoom - 1f
                panX = (panX + (.5f+panX-x/width)*delta + dx/width).coerceIn(-.44f,.44f)
                panY = (panY + (.46f+panY-y/height)*delta + dy/height).coerceIn(-.4f,.4f)
                zoom = next
                project()
            }

            // Intercept only once movement exceeds tap slop. The framework
            // cancels the child press as soon as the camera takes over.
            override fun onInterceptTouchEvent(event: MotionEvent) = dragging
            override fun onTouchEvent(event: MotionEvent) = true
            override fun dispatchTouchEvent(e: MotionEvent): Boolean {
                val second = e.pointerCount == 2
                val x = if (second) (e.x+e.getX(1))/2 else e.x
                val y = if (second) (e.y+e.getY(1))/2 else e.y
                val distance = if (second) maxOf(8f,hypot(e.x-e.getX(1),e.y-e.getY(1))) else 0f
                when (e.actionMasked) {
                    MotionEvent.ACTION_DOWN -> {
                        parent.requestDisallowInterceptTouchEvent(true)
                        dragging = false
                    }
                    MotionEvent.ACTION_POINTER_DOWN -> dragging = true
                    MotionEvent.ACTION_MOVE -> {
                        val dx = x-lastX
                        val dy = y-lastY
                        if (!dragging && hypot(dx,dy) < slop) return super.dispatchTouchEvent(e)
                        dragging = true
                        if (second && span > 0f) adjust(distance/span,lastX,lastY,dx,dy)
                        else if (e.pointerCount == 1 && spatial) {
                            turn += 2f*PI.toFloat()*dx/width
                            tilt = (tilt + PI.toFloat()*dy/height).coerceIn(-.96f,.96f)
                            project()
                        } else if (e.pointerCount == 1) adjust(1f,dx=dx,dy=dy)
                    }
                    MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> parent.requestDisallowInterceptTouchEvent(false)
                }
                if (e.actionMasked == MotionEvent.ACTION_POINTER_UP && second) {
                    val remaining = 1-e.actionIndex
                    lastX = e.getX(remaining)
                    lastY = e.getY(remaining)
                    span = 0f
                } else {
                    lastX = x
                    lastY = y
                    span = distance
                }
                return super.dispatchTouchEvent(e)
            }
            init {
                setWillNotDraw(false)
                for (item in nodes) {
                    val active = item.id == center.id
                    val node = column()
                    // Draw the glow on the map itself so it can extend beyond the hit area.
                    node.addView(Space(context), full, dp(62))
                    if (!active) {
                        // Fit the backing to the name while keeping the whole column tappable.
                        val caption = label(item.title, 14).apply {
                            gravity = Gravity.CENTER
                            background = Plasma.fill(style.field, dp(8).toFloat())
                            setPadding(dp(5), 0, dp(5), 0)
                            maxLines = 2
                            ellipsize = android.text.TextUtils.TruncateAt.END
                        }
                        node.addView(caption, LinearLayout.LayoutParams(wrap, wrap).apply {
                            gravity = Gravity.CENTER_HORIZONTAL
                            setMargins(dp(4), 0, dp(4), 0)
                        })
                    }
                    node.action(item.title, graphNode = true) {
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
                for (i in nodes.indices) {
                    val child = getChildAt(i)
                    child.layout(0,0,child.measuredWidth,child.measuredHeight)
                }
                project()
            }
            private fun radius(i: Int) = (if (i == nearby.size) 25f else 13f * depth[i]) * density
            private fun markRadius(i: Int) = if (symbols[nodes[i].id] == null) 0f else radius(i) * 1.2f
            override fun onDraw(canvas: Canvas) {
                val focus = points.last()
                val start = markRadius(nearby.size)
                for ((i, item) in nearby.withIndex()) {
                    val point = points[i]
                    paint.color = if (item.id == center.parent || item.parent == center.id) this@GardenTrial.style.active else this@GardenTrial.style.quiet
                    // Keep the links outside the artwork even as the camera turns.
                    val end = markRadius(i)
                    val dx = point.x - focus.x
                    val dy = point.y - focus.y
                    val length = hypot(dx, dy)
                    if (length <= start + end) continue
                    canvas.drawLine(focus.x + dx * start / length, focus.y + dy * start / length,
                        point.x - dx * end / length, point.y - dy * end / length, paint)
                }
                for ((i, point) in points.withIndex()) {
                    val symbol = symbols[nodes[i].id]
                    if (symbol == null) Plasma.pearl(canvas,point.x,point.y,radius(i),nodes[i].id)
                    else marks.draw(canvas, symbol, this@GardenTrial.style, point.x, point.y, markRadius(i) * 2)
                }
            }
        }

        fun tool(title: String, name: String = title, run: () -> Unit) {
            val button = pill(title, run = run).apply {
                setPadding(0,0,0,0)
                contentDescription = name
            }
            tools.addView(button,LinearLayout.LayoutParams(0,dp(48),1f))
        }
        fun mode(useDepth: Boolean) {
            spatial = useDepth
            prefs.edit().putBoolean("atlasSpatial",spatial).apply()
            for (i in 0..1) {
                val button = tools.getChildAt(i)
                button.isSelected = (i == 1) == spatial
            }
            map.project()
        }
        tool("2D") { mode(false) }
        tool("3D") { mode(true) }
        tool("−","Zoom out") { map.adjust(.8f) }
        tool("+","Zoom in") { map.adjust(1.25f) }
        tool("↺","Reset graph") {
            panX = 0f
            panY = 0f
            zoom = 1f
            turn = 0f
            tilt = .42f
            map.project()
        }
        mode(spatial)
        return column().apply {
            addView(tools,full,wrap)
            addView(map,LinearLayout.LayoutParams(full,0,1f))
        }
    }
}
