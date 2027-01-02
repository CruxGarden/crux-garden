import SwiftUI

@main
struct GardenTrial: App {
    @StateObject private var visits = VisitExchange(permitted: false)
    @Environment(\.scenePhase) private var phase
    var body: some Scene {
        WindowGroup {
            if let sample = try? Sample() {
                Explorer(sample: sample)
                    .environmentObject(visits)
                    .preferredColorScheme(.dark)
            } else {
                ContentUnavailableView("Sample unavailable", systemImage: "folder.badge.questionmark")
            }
        }
        .onChange(of: phase, initial: true) { _, next in
            if next != .inactive { visits.foreground(next == .active) }
        }
    }
}

private struct Sample {
    struct Entry: Decodable {
        let title: String
        let parent: Int
        let garden: Bool?
        let uses: [Int]?
        let type: String?
        let description: String?
    }
    let details: [String: Entry]
    let items: [GardenItem]
    let initial: GardenNavigation

    init() throws {
        guard let url = Bundle.main.url(forResource: "sample", withExtension: "json")
        else { throw CocoaError(.fileNoSuchFile) }
        let entries = try JSONDecoder().decode([Entry].self, from: Data(contentsOf: url))
        details = Dictionary(uniqueKeysWithValues: entries.enumerated().map { (String($0), $1) })
        items = entries.enumerated().map { id, entry in
            GardenItem(id: String(id), title: entry.title,
                       parent: entry.parent == -1 ? nil : String(entry.parent),
                       garden: entry.garden ?? false, links: (entry.uses ?? []).map(String.init),
                       text: entry.description, modifiable: entry.parent != -1, canCreate: entry.garden ?? false)
        }
        guard let model = GardenNavigation(items) else { throw CocoaError(.fileReadCorruptFile) }
        initial = model
    }
}

// The standalone artwork keeps its night swatches. Controls and panels
// follow the same stored lighting and weather as paired Home.
private let ink = LightingStyle.night.color(\.ink)
private let well = LightingStyle.night.color(\.field)

let plasmaHues = [
    Color(red: 0.56, green: 0.91, blue: 0.85), Color(red: 0.59, green: 0.73, blue: 0.98),
    Color(red: 0.98, green: 0.81, blue: 0.53), Color(red: 0.84, green: 0.71, blue: 0.99),
    Color(red: 0.91, green: 0.60, blue: 0.56), Color(red: 0.67, green: 0.89, blue: 0.61)
]

struct Pearl: View {
    static let markScale: CGFloat = 1.32
    let item: GardenItem
    let diameter: CGFloat

    var style: LightingStyle = .night

    var body: some View {
        if let symbol = item.symbol {
            PlasmaMark(symbol: symbol, folder: item.garden, style: style)
                .frame(width: diameter * Pearl.markScale, height: diameter * Pearl.markScale)
                .frame(width: diameter, height: diameter)
                .accessibilityHidden(true)
        } else {
            samplePearl
        }
    }

    private var samplePearl: some View {
        let key = Int(item.id).map { abs($0 % plasmaHues.count) } ?? 0
        let tint = plasmaHues[key]
        return Circle()
            .fill(RadialGradient(stops: [
                .init(color: .white, location: 0), .init(color: tint, location: 0.33),
                .init(color: Color(red: 0.16, green: 0.33, blue: 0.39), location: 0.78),
                .init(color: tint, location: 0.94), .init(color: ink, location: 1)
            ], center: .init(x: 0.33, y: 0.30), startRadius: 0, endRadius: diameter * 0.77))
            .frame(width: diameter, height: diameter)
            .shadow(color: tint.opacity(0.4), radius: diameter * 0.6)
            .shadow(color: tint.opacity(0.28), radius: diameter * 0.18)
    }
}

/// Both browsers report layout to one persistent Metal renderer.
struct HomeSceneLayout: PreferenceKey, Equatable {
    var hero = false
    var center: CGFloat = 0
    var orbit = false

    static let defaultValue = HomeSceneLayout()
    static func reduce(value: inout Self, nextValue: () -> Self) { value = nextValue() }
}

struct ToolbarIcon: View {
    let name, symbol: String
    init(_ name: String, _ symbol: String) {
        self.name = name
        self.symbol = symbol
    }

    var body: some View {
        Image(systemName: symbol).frame(width: 44, height: 44).contentShape(Rectangle())
            .accessibilityLabel(Text(verbatim: name))
    }
}

struct ViewSelector: View {
    let style: LightingStyle
    let choices: [HomeView]
    let selection: HomeView?
    let select: (HomeView) -> Void

    private func symbol(_ choice: HomeView) -> String {
        switch choice {
        case .files: "folder"
        case .graph: "point.3.connected.trianglepath.dotted"
        case .meta: "info.circle"
        case .orbit: "circle.dotted"
        case .browse: "square.grid.2x2"
        case .atlas: "globe"
        }
    }

    var body: some View {
        HStack(spacing: 0) {
            ForEach(choices, id: \.self) { choice in
                let selected = choice == selection
                Button { select(choice) } label: {
                    ViewThatFits(in: .horizontal) {
                        if selected {
                            HStack(spacing: 6) {
                                Image(systemName: symbol(choice))
                                Text(choice.title).font(.subheadline.weight(.medium))
                            }.padding(.horizontal, 8).fixedSize()
                        }
                        Image(systemName: symbol(choice))
                    }
                    .frame(minWidth: 44, maxWidth: selected ? .infinity : 65, minHeight: 44)
                    .contentShape(Rectangle())
                }
                .buttonStyle(PlasmaButton(style: style, compact: true, chosen: selected, flat: true))
                .accessibilityLabel(Text(verbatim: choice.title))
                .accessibilityIdentifier(choice.title)
                .accessibilityAddTraits(selected ? .isSelected : [])
            }
        }.padding(4).background(style.color(\.field), in: Capsule())
    }
}

/// The transition host itself is discarded at a permission boundary.
struct RouteMotion: ViewModifier {
    let page: String
    var authorized = true
    @Environment(\.accessibilityReduceMotion) private var reduced
    @Environment(\.scenePhase) private var phase
    private static let timing = Animation.easeInOut(duration: 0.26)

    private struct PageTransition: Transition {
        private static let lift: CGFloat = 9
        func body(content: Content, phase: TransitionPhase) -> some View {
            content.opacity(phase.isIdentity ? 1 : 0)
                .offset(y: -CGFloat(phase.value) * Self.lift)
                .allowsHitTesting(phase.isIdentity)
                .accessibilityHidden(!phase.isIdentity)
        }
    }

    func body(content: Content) -> some View {
        let animate = authorized && !reduced && phase == .active
        ZStack(alignment: .topLeading) {
            content.id(page).transition(PageTransition())
        }
        .animation(animate ? Self.timing : nil, value: page)
        .id(authorized)
        .transaction { transaction in
            if !animate {
                transaction.animation = nil
                transaction.disablesAnimations = true
            }
        }
    }
}

private struct Explorer: View {
    let sample: Sample
    @AppStorage("home.light") private var storedMood = "night"
    @AppStorage("home.weather") private var storedWeather = GardenWeather.clear
    @State private var profile: PhoneProfile? = LinkedHome.initialProfile
    private var mood: String { profile.map { $0.mood.light ?? "night" } ?? storedMood }
    private var weather: GardenWeather {
      guard let profile else { return storedWeather }
      return GardenWeather.allCases.first { $0.rawValue.lowercased() == profile.mood.weather } ?? .clear
    }
    @State private var localHour = LightingStyle.clockHour()
    private var style: LightingStyle { LightingStyle.resolve(mood, weather, localHour: localHour) }
    private var quiet: Color { style.color(\.quiet) }
    private var panel: Color { style.color(\.panel) }
    @State private var nav: GardenNavigation
    @State private var map = false
    @State private var searching = false
    @State private var query = ""
    @State private var tagging = false
    @State private var tagDraft = ""
    @State private var tagError = false
    @EnvironmentObject private var visits: VisitExchange
    @State private var connected = LinkedHome.paired
    @State private var startChat: ChatChoice?
    @State private var confirmTrash = false
    @State private var scene = HomeSceneLayout.defaultValue

    init(sample: Sample) {
        self.sample = sample
        _nav = State(initialValue: sample.initial)
    }

    private var neighbors: [GardenItem] { nav.neighborhood }

    private var inspector: some View {
        let info = nav.metadata
        return VStack(alignment:.leading,spacing:17) {
            HStack(spacing:14) {
                Pearl(item: info.item, diameter:34)
                Text(info.item.title).font(.title3.weight(.medium))
                    .accessibilityIdentifier("meta-title")
            }
            Divider()
            LabeledContent("Kind", value:sample.details[info.item.id]?.type ?? "Folder")
            if let parent=info.parent {
                LabeledContent("Location") {
                    Button(parent.title) { nav.select(parent.id) }
                }
            }
            LabeledContent("Connections",value:String(info.connections))
            ForEach(info.item.tags,id: \.self) { label in
                Button("#"+label) { query="#"+label; searching=true }
            }
            if let text=info.item.text, !text.isEmpty { Text(text).foregroundStyle(quiet) }
        }.padding(21).frame(maxWidth:.infinity,alignment:.leading)
         .background(panel, in:RoundedRectangle(cornerRadius:27))
    }

    var body: some View {
        ZStack {
            if connected {
                LinkedHome(profile: $profile, startChat: startChat) {
                    profile = nil
                    visits.bind(scope: nil, permitted: false)
                    connected = false
                    startChat = nil
                }
            } else {
                browser.onAppear { visits.bind(scope: nil, permitted: !LinkedHome.paired) }
            }
        }
        .onPreferenceChange(HomeSceneLayout.self) { scene = $0 }
        .background {
            ZStack {
                GardenSky()
                Understory(hero: scene.hero, center: scene.center, lighting: style, weather: weather,
                           orbit: scene.orbit, still: profile?.mood.still == true, soft: profile?.mood.soft == true,
                           slowGyro: profile?.mood.slowGyro == true, pearl: profile?.mood.pearl == true)
            }.ignoresSafeArea().allowsHitTesting(false)
        }
        .modifier(LocalLightingClock(mood: mood, hour: $localHour))
        .modifier(VisitPresenter(visits: visits))
    }

    private var browser: some View {
        GeometryReader { viewport in
            let hero = !map && !nav.canGoBack && !nav.previewing && viewport.size.height > 585
            VStack(alignment: .leading, spacing: 22) {
                HStack {
                    Button { nav.back() } label: {
                        ToolbarIcon("Back", "arrow.backward")
                    }
                    .buttonStyle(PlasmaButton(style: style, compact: true))
                    .accessibilityIdentifier("back")
                    .disabled(!nav.canGoBack)
                    Spacer()
                    Menu {
                        Button("Agent", systemImage: "sparkles") { startChat = .agent(cloud: nil); connected = true }
                        Button(ChatChoice.nearby.title, systemImage: "person.2") { startChat = .nearby; connected = true }
                        if visits.permitted {
                            Button(ChatChoice.connected.title, systemImage: "video") { visits.open() }
                                .disabled(visits.waiting != nil)
                        }
                    } label: { ToolbarIcon("Gyro", "bubble.left.and.bubble.right") }
                    .buttonStyle(PlasmaButton(style: style, compact: true))
                    if !nav.previewing {
                        Menu {
                            if visits.waiting != nil {
                              Button("Stop listening", systemImage: "bell.slash") { visits.close() }
                            } else if visits.permitted {
                              Button("Visit family",systemImage:"video"){visits.open()}
                              Button("Use a visit file…", systemImage: "doc.badge.plus") { visits.selectProfile() }
                            }
                            Button("Connect to Home",systemImage:"house"){connected=true}
                            Button("Search Files", systemImage: "magnifyingglass") { searching = true }
                            if nav.current.modifiable {
                                Button("Tags",systemImage:"tag") {
                                    tagDraft=nav.current.tags.joined(separator:", ")
                                    tagError=false
                                    tagging=true
                                }
                                Menu("Move to", systemImage: "folder") {
                                    ForEach(nav.entries.filter { nav.propose("move",id:nav.selection,destination:$0.id) != nil }) { item in
                                        Button(nav.path(to:item.id).map(\.title).joined(separator:" › ")) {
                                            nav.move(nav.selection, into:item.id)
                                        }
                                    }
                                }
                                Button("Move to Trash", systemImage:"trash",role:.destructive) { confirmTrash = true }
                            }
                            if !nav.recoverable.isEmpty {
                                Menu("Restore", systemImage:"arrow.uturn.backward") {
                                    ForEach(nav.recoverable) { item in Button(item.title) { nav.restore(item.id) } }
                                }
                            }
                        } label: {
                            ToolbarIcon("File actions", "ellipsis")
                        }.buttonStyle(PlasmaButton(style: style, compact: true))
                        ViewSelector(style: style, choices: [.browse, .atlas], selection: map ? .atlas : .browse) {
                            map = $0 == .atlas
                        }.frame(maxWidth: 180)
                    }
                }
                .font(.subheadline.weight(.medium))
                ScrollView {
                    VStack(alignment: .leading, spacing: 20) {
                        VStack(alignment: .leading, spacing: 8) {
                            let path = nav.path(to: nav.selection).dropLast()
                            if !path.isEmpty {
                                Text(path.map(\.title).joined(separator: "   ›   "))
                                    .font(.subheadline).foregroundStyle(quiet)
                                    .accessibilityIdentifier("breadcrumb")
                            }
                            Text(nav.current.title)
                                .font(.largeTitle.weight(.medium))
                                .accessibilityIdentifier("heading")
                        }
                        if nav.previewing {
                            preview
                        } else {
                            if !nav.current.garden {
                                Button { nav.openPreview() } label: {
                                    Label("Open", systemImage: "arrow.up.right")
                                        .frame(height: 46).padding(.horizontal, 22)
                                }.buttonStyle(PlasmaButton(style: style, compact: true, chosen: true))
                                .accessibilityIdentifier("open")
                            }
                            if map {
                                ViewSelector(style: style, choices: [.graph, .meta],
                                             selection: nav.atlasMode == .graph ? .graph : .meta) {
                                    nav.atlasMode = $0 == .graph ? .graph : .meta
                                }
                                if nav.atlasMode == .meta {
                                    inspector
                                } else {
                                    graph.frame(height: max(355, viewport.size.height * 0.50))
                                }
                            } else {
                                rows
                            }
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.top, hero ? 146 : 12)
                    .padding(.bottom, 32)
                }.modifier(RouteMotion(page: "\(nav.selection)-\(nav.previewing)-\(map)-\(nav.atlasMode)"))
            }
            .padding(.horizontal, 19).padding(.top, 10)
            .preference(key: HomeSceneLayout.self,
                        value: HomeSceneLayout(hero: hero, center: viewport.safeAreaInsets.top + 143))
        }
        .confirmationDialog("Move to Trash?", isPresented: $confirmTrash) {
            Button("Move to Trash", role:.destructive) { nav.trashCurrent() }
        }
        .sheet(isPresented:$tagging) {
            NavigationStack {
                Form {
                    PlasmaInput("Tags, separated by commas", text: $tagDraft, style: style)
                        .textInputAutocapitalization(.never).autocorrectionDisabled()
                        .listRowBackground(style.color(\.field))
                    if tagError { Text("Use letters a–z, numbers or hyphens, up to 50 characters per tag.") }
                }
                .scrollContentBackground(.hidden).background(panel)
                .navigationTitle("Tags")
                .toolbar {
                    ToolbarItem(placement:.cancellationAction) { Button("Cancel") { tagging=false } }
                    ToolbarItem(placement:.confirmationAction) {
                        Button("Save") { tagError = !nav.updateTags(tagDraft); tagging=tagError }
                    }
                }
            }.presentationDetents([.medium,.large])
        }
        .sheet(isPresented:$searching, onDismiss:{query=""}) {
            NavigationStack {
                List(nav.matches(query)) { item in
                    Button(item.title) { nav.select(item.id); searching=false }
                        .listRowBackground(style.color(\.field))
                }.scrollContentBackground(.hidden).background(panel)
                .navigationTitle("Search Files")
                .searchable(text:$query, prompt:"Title, text or #tag")
                .toolbar { Button("Done") { searching=false } }
            }
        }
        .foregroundStyle(style.color(\.ink)).tint(style.color(\.ink))
        .buttonStyle(PlasmaButton(style: style, compact: true, flat: true))
    }

    @ViewBuilder private var rows: some View {
        let visible = neighbors.filter { $0.id != nav.current.parent }
        if !nav.current.garden && !visible.isEmpty {
            Text("Connections").font(.headline)
        }
        if visible.isEmpty {
            Text("No connections yet").font(.callout)
        } else {
            VStack(spacing: 0) {
                ForEach(visible) { item in
                    Button { nav.select(item.id) } label: {
                        HStack(spacing: 17) {
                            Pearl(item: item, diameter: 19)
                            VStack(alignment: .leading, spacing: 4) {
                                Text(item.title).font(.body.weight(.medium))
                                PlasmaButtonDetail(text: sample.details[item.id]?.type ?? (item.garden ? "Folder" : "File"))
                            }
                            Spacer()
                            Image(systemName: "chevron.right").font(.footnote)
                        }
                        .padding(.vertical, 17).padding(.horizontal, 20)
                        .contentShape(Rectangle())
                    }.accessibilityIdentifier("row-" + item.id)
                    if item.id != visible.last?.id { Divider().padding(.leading, 56) }
                }
            }.background(panel, in: RoundedRectangle(cornerRadius: 27))
        }
    }

    private var graph: some View {
        PearlGraph(current:nav.current,neighbors:neighbors,select:{nav.select($0)},inspect:{nav.atlasMode = .meta},style: style)
    }

    private var preview: some View {
        VStack(alignment: .leading, spacing: 20) {
            Group {
                if sample.details[nav.selection]?.type == "Film" {
                    Stillwater()
                } else {
                    Waves(seed: Int(nav.selection) ?? 0)
                }
            }
            .aspectRatio(1.35, contentMode: .fit)
            .clipShape(RoundedRectangle(cornerRadius: 26))
            Text(sample.details[nav.selection]?.description ?? "")
                .font(.system(.title3, design: .serif)).lineSpacing(5)
                .accessibilityIdentifier("description")
        }
    }
}

struct GardenSky: View {
    var body: some View {
        Canvas { context, size in
            let w = size.width, h = size.height
            for i in 1...97 {
                let x = (sin(Double(i * 37)) * 0.5 + 0.5) * w
                let y = Double(i * 73 % 97) / 97 * h
                let r = 0.6 + 0.35 * sin(Double(i))
                context.fill(Path(ellipseIn: CGRect(x: x, y: y, width: r * 2, height: r * 2)),
                             with: .color(ink.opacity(0.25)))
            }
            for i in 0...45 {
                let u = CGFloat(i) / 45
                var path = Path()
                path.move(to: CGPoint(x: w * 0.42, y: h * 1.08))
                path.addCurve(to: CGPoint(x: w * 1.12, y: h * (0.61 + u * 0.23)),
                              control1: CGPoint(x: w * (1.25 - u), y: h * 0.98),
                              control2: CGPoint(x: w * (0.07 + u), y: h * (0.61 + sin(u * 5) * 0.14)))
                context.stroke(path, with: .color(Color.mint.opacity(0.06)), lineWidth: 0.7)
            }
        }
        .background(RadialGradient(colors: [Color(red: 0.09, green: 0.26, blue: 0.23), well,
                                            Color(red: 0.012, green: 0.046, blue: 0.05)],
                                   center: .init(x: 0.88, y: 0.28), startRadius: 0, endRadius: 560))
    }
}

private struct Stillwater: View {
    var body: some View {
        Canvas { context, size in
            let w = size.width, h = size.height
            let sun = CGPoint(x: w * 0.61, y: h * 0.41)
            let light = Color(red: 1, green: 0.89, blue: 0.72)
            context.fill(Path(ellipseIn: CGRect(x: sun.x - 17, y: sun.y - 17, width: 34, height: 34)),
                         with: .color(light))
            for layer in 0...3 {
                var hill = Path()
                hill.move(to: CGPoint(x: 0, y: h * 0.64))
                for i in 0...200 {
                    let t = Double(i) / 200
                    let ridge = sin(t * 9 + Double(layer)) * 0.055 + cos(t * 19) * 0.02
                    let height = 0.49 + 0.04 * Double(layer) + ridge - pow(t - 0.55, 2) * 0.52
                    hill.addLine(to: CGPoint(x: t * w, y: min(0.64, height) * h))
                }
                hill.addLine(to: CGPoint(x: w, y: h * 0.64))
                hill.closeSubpath()
                context.fill(hill, with: .color(well.opacity(0.31 + 0.16 * Double(layer))))
            }
            for i in 0..<70 {
                let y = h * (0.64 + Double(i) * 0.005)
                let x = sun.x + sin(Double(i * 77)) * Double(i) * 0.38
                let reflection = CGRect(x: x - 10, y: y, width: 12 + 10 * cos(Double(i)), height: 0.9)
                context.fill(Path(reflection), with: .color(light.opacity(0.65 - Double(i) * 0.009)))
            }
        }
        .background(LinearGradient(stops: [
            .init(color: Color(red: 0.17, green: 0.29, blue: 0.37), location: 0),
            .init(color: Color(red: 0.58, green: 0.72, blue: 0.71), location: 0.3),
            .init(color: Color(red: 1, green: 0.69, blue: 0.51), location: 0.56),
            .init(color: Color(red: 0.39, green: 0.61, blue: 0.62), location: 0.64),
            .init(color: well, location: 1)
        ], startPoint: .top, endPoint: .bottom))
    }
}

private struct Waves: View {
    let seed: Int

    var body: some View {
        Canvas { context, size in
            for line in 0..<50 {
                let t = Double(line) / 50
                var path = Path()
                for x in 0...180 {
                    let u = Double(x) / 180
                    let phase = u * 9 + Double(seed) + 4 * t
                    let wave = sin(phase) * sin(.pi * u) * 0.28 + 0.23 * (t - 0.5)
                    let point = CGPoint(x: u * size.width, y: (0.5 + wave) * size.height)
                    if x == 0 { path.move(to: point) } else { path.addLine(to: point) }
                }
                let tint = plasmaHues[seed % plasmaHues.count]
                context.stroke(path, with: .color(tint.opacity(0.22 + t * 0.52)), lineWidth: 0.75)
            }
        }.background(well)
    }
}

private struct AtlasCamera {
  var x: CGFloat = 0
  var y: CGFloat = 0
  var zoom: CGFloat = 1
  var turn: CGFloat = 0
  var tilt: CGFloat = 0.42

  mutating func pan(_ dx: CGFloat, _ dy: CGFloat) {
    x = max(-0.44, min(0.44, x + dx))
    y = max(-0.40, min(0.40, y + dy))
  }

  mutating func scale(_ ratio: CGFloat, around point: UnitPoint = UnitPoint(x: 0.5, y: 0.46)) {
    let next = max(0.7, min(3, zoom * ratio))
    pan((x + 0.5 - point.x) * (next / zoom - 1), (y + 0.46 - point.y) * (next / zoom - 1))
    zoom = next
  }
}

struct PearlGraph: View {
  let current: GardenItem
  let neighbors: [GardenItem]
  let select: (String) -> Void
  let inspect: () -> Void
  var style: LightingStyle = .night
  @AppStorage("atlas.spatial") private var spatial = true
  @State private var camera = AtlasCamera()
  @GestureState private var dragging: CGSize = .zero
  @GestureState private var pinch: MagnifyGesture.Value?
  @Environment(\.accessibilityReduceMotion) private var reduce

  private func offset(_ translation: CGSize, in size: CGSize, from camera: AtlasCamera)
    -> AtlasCamera
  {
    var result = camera
    let dx = translation.width / max(1, size.width)
    let dy = translation.height / max(1, size.height)
    if spatial {
      result.turn += dx * 2 * .pi
      result.tilt = min(0.96, max(-0.96, camera.tilt + dy * .pi))
    } else {
      result.pan(dx, dy)
    }
    return result
  }

  private func live(_ size: CGSize) -> AtlasCamera {
    var result = offset(dragging, in: size, from: camera)
    if let pinch { result.scale(pinch.magnification, around: pinch.startAnchor) }
    return result
  }

  private func control(_ title: String, _ icon: String, _ change: @escaping () -> Void) -> some View
  {
    Button {
      withAnimation(reduce ? nil : .easeOut(duration: 0.22)) { change() }
    } label: {
      Image(systemName: icon).frame(width: 44, height: 44).contentShape(Circle())
    }.accessibilityLabel(title)
  }

  var body: some View {
    VStack(spacing: 4) {
      HStack(spacing: 4) {
        ForEach([false, true], id: \.self) { is3D in
          Button {
            withAnimation(reduce ? nil : .easeOut(duration: 0.22)) { spatial = is3D }
          } label: {
            Text(is3D ? "3D" : "2D").frame(minWidth: 44, minHeight: 44)
          }.buttonStyle(PlasmaButton(style: style, compact: true, chosen: spatial == is3D, flat: true))
            .accessibilityAddTraits(spatial == is3D ? .isSelected : [])
        }
        control("Zoom out", "minus") { camera.scale(0.8) }.disabled(camera.zoom <= 0.7)
        control("Zoom in", "plus") { camera.scale(1.25) }.disabled(camera.zoom >= 3)
        control("Reset graph", "arrow.counterclockwise") { camera = AtlasCamera() }
      }.padding(4).background(style.color(\.field), in: Capsule()).foregroundStyle(
        style.color(\.ink))
      GeometryReader { proxy in
        let size = proxy.size
        let view = live(size)
        let center = CGPoint(x: size.width * (0.5 + view.x), y: size.height * (0.46 + view.y))
        let points = neighbors.indices.map { index -> (CGPoint, CGFloat) in
          let angle =
            2 * CGFloat.pi * CGFloat(index) / CGFloat(neighbors.count) - .pi / 2
            + (spatial ? view.turn : 0)
          let tilt = spatial ? view.tilt : 0
          let depth = 1 / (1 - 0.3 * sin(angle) * sin(tilt))
          let radius = 0.32 * depth * view.zoom
          return (
            CGPoint(
              x: center.x + cos(angle) * size.width * radius,
              y: center.y + sin(angle) * cos(tilt) * size.height * radius), depth
          )
        }
        ZStack(alignment: .topLeading) {
          let focusDiameter: CGFloat = 49
          let neighborDiameter: CGFloat = 26
          Path { path in
            // Stop outside the translucent silhouettes, even when zoomed out.
            let start = current.symbol == nil ? 0 : focusDiameter * Pearl.markScale / 2
            for (index, (point, depth)) in points.enumerated() {
              let end = neighbors[index].symbol == nil ? 0 : neighborDiameter * depth * Pearl.markScale / 2
              let dx = point.x - center.x
              let dy = point.y - center.y
              let length = hypot(dx, dy)
              guard length > start + end else { continue }
              path.move(to: CGPoint(x: center.x + dx * start / length, y: center.y + dy * start / length))
              path.addLine(to: CGPoint(x: point.x - dx * end / length, y: point.y - dy * end / length))
            }
          }.stroke(style.color(\.rest), lineWidth: 1)
          // Give the center its own target so a single linked pearl never
          // inherits the whole graph as its VoiceOver activation area.
          Button(action: inspect) {
            Pearl(item: current, diameter: focusDiameter, style: style)
              .frame(width: 52, height: 52).contentShape(Circle())
          }.accessibilityLabel(current.id == "search" ? "Show matches in Files" : "Inspect " + current.title)
            .offset(x: center.x - 26, y: center.y - 26)
          ForEach(neighbors.indices, id: \.self) { index in
            let point = points[index].0
            let node = neighbors[index]
            Button {
              select(node.id)
            } label: {
              Pearl(item: node, diameter: neighborDiameter * points[index].1, style: style)
                .frame(width: 52, height: 52).contentShape(Circle())
                .overlay {
                  Text(node.title).lineLimit(1).truncationMode(.middle).font(
                    .footnote.weight(.medium)
                  )
                  .foregroundStyle(style.color(GardenPalette.atlasCaption.ink))
                  .padding(.horizontal, 4)
                  .background(style.color(GardenPalette.atlasCaption.fill), in: RoundedRectangle(cornerRadius: 8))
                  .multilineTextAlignment(.center).frame(width: size.width * 0.33)
                  .fixedSize(horizontal: false, vertical: true)
                  .offset(y: 39)
                  .allowsHitTesting(false)
                }
            }.accessibilityLabel(node.title).accessibilityIdentifier("pearl-" + node.id)
              .offset(x: point.x - 26, y: point.y - 26)
          }
        }.frame(width: size.width, height: size.height).clipped().contentShape(Rectangle())
          .highPriorityGesture(
            DragGesture(minimumDistance: 9)
              .updating($dragging) { value, state, _ in state = value.translation }
              .onEnded { camera = offset($0.translation, in: size, from: camera) }
          )
          .simultaneousGesture(
            MagnifyGesture()
              .updating($pinch) { value, state, _ in state = value }
              .onEnded { camera.scale($0.magnification, around: $0.startAnchor) })
          .accessibilityElement(children: .contain)
      }
    }.buttonStyle(PlasmaButton(style: style, compact: true, flat: true))
  }
}
