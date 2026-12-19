import SwiftUI

@main
struct GardenTrial: App {
    var body: some Scene {
        WindowGroup {
            if let sample = try? Sample() {
                Explorer(sample: sample)
                    .preferredColorScheme(.dark)
            } else {
                ContentUnavailableView("Missing Garden sample", systemImage: "leaf")
            }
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

let ink = Color(red: 0.89, green: 0.98, blue: 0.95)
let well = Color(red: 0.035, green: 0.109, blue: 0.11)
let glass = Color(red: 0.13, green: 0.251, blue: 0.237).opacity(0.75)
let active = Color(red: 0.247, green: 0.404, blue: 0.37)

private let hues = [
    Color(red: 0.56, green: 0.91, blue: 0.85), Color(red: 0.59, green: 0.73, blue: 0.98),
    Color(red: 0.98, green: 0.81, blue: 0.53), Color(red: 0.84, green: 0.71, blue: 0.99),
    Color(red: 0.91, green: 0.60, blue: 0.56), Color(red: 0.67, green: 0.89, blue: 0.61)
]

struct Pearl: View {
    let item: GardenItem
    let diameter: CGFloat

    var body: some View {
        // Keep the sample swatches. Paired Cruxes use the Plasma pearl.
        let key = Int(item.id).map { abs($0 % hues.count) } ?? 0
        let tint = hues[key]
        Circle()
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

private struct Explorer: View {
    let sample: Sample
    @State private var nav: GardenNavigation
    @State private var map = false
    @State private var searching = false
    @State private var query = ""
    @State private var tagging = false
    @State private var tagDraft = ""
    @State private var tagError = false
    @State private var connected = LinkedHome.paired
    @State private var confirmTrash = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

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
            if let text=info.item.text, !text.isEmpty { Text(text).foregroundStyle(ink.opacity(0.8)) }
        }.padding(21).frame(maxWidth:.infinity,alignment:.leading)
         .background(glass, in:RoundedRectangle(cornerRadius:27))
    }

    var body: some View {
        GeometryReader { viewport in
            let hero = !map && !nav.canGoBack && !nav.previewing && viewport.size.height > 585
            VStack(alignment: .leading, spacing: 22) {
                HStack {
                    Button { nav.back() } label: {
                        Label("Back", systemImage: "chevron.left")
                            .frame(height: 46).padding(.horizontal, 15)
                            .background(glass, in: Capsule())
                    }
                    .accessibilityIdentifier("back")
                    .disabled(!nav.canGoBack)
                    Spacer()
                    if !nav.previewing {
                        Menu {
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
                            Image(systemName:"ellipsis.circle").frame(width:44,height:46)
                        }.accessibilityLabel("File actions")
                        HStack(spacing: 0) {
                            mode("Browse", isMap: false)
                            mode("Atlas", isMap: true)
                        }.padding(4).background(well, in: Capsule())
                    }
                }
                .font(.subheadline.weight(.medium))
                ScrollView {
                    VStack(alignment: .leading, spacing: 20) {
                        VStack(alignment: .leading, spacing: 8) {
                            let path = nav.path(to: nav.selection).dropLast()
                            if !path.isEmpty {
                                Text(path.map(\.title).joined(separator: "   ›   "))
                                    .font(.subheadline).foregroundStyle(ink.opacity(0.78))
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
                                        .background(active, in: Capsule())
                                }.accessibilityIdentifier("open")
                            }
                            if map {
                                Picker("Atlas view", selection:$nav.atlasMode) {
                                    Text("Graph").tag(GardenNavigation.AtlasMode.graph)
                                    Text("Meta").tag(GardenNavigation.AtlasMode.meta)
                                }.pickerStyle(.segmented)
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
                }.id(nav.selection)
            }
            .padding(.horizontal, 19).padding(.top, 10)
            .background {
                if !connected {
                    Understory(hero:hero,center:viewport.safeAreaInsets.top+143)
                        .ignoresSafeArea().allowsHitTesting(false)
                }
            }
        }
        .fullScreenCover(isPresented:$connected){LinkedHome().preferredColorScheme(.dark)}
        .confirmationDialog("Move to Trash?", isPresented: $confirmTrash) {
            Button("Move to Trash", role:.destructive) { nav.trashCurrent() }
        }
        .sheet(isPresented:$tagging) {
            NavigationStack {
                Form {
                    TextField("Tags, separated by commas",text:$tagDraft)
                        .textInputAutocapitalization(.never).autocorrectionDisabled()
                    if tagError { Text("Use letters a–z, numbers or hyphens, up to 50 characters per tag.") }
                }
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
                }
                .navigationTitle("Search Files")
                .searchable(text:$query, prompt:"Title, text or #tag")
                .toolbar { Button("Done") { searching=false } }
            }
        }
        .background(GardenSky().ignoresSafeArea())
        .foregroundStyle(ink).buttonStyle(.plain)
        .animation(reduceMotion ? nil : .easeInOut(duration: 0.26), value: nav.selection)
        .animation(reduceMotion ? nil : .easeInOut(duration: 0.26), value: nav.previewing)
        .animation(reduceMotion ? nil : .easeInOut(duration: 0.26), value: map)
        .animation(reduceMotion ? nil : .easeInOut(duration: 0.22), value: nav.atlasMode)
    }

    private func mode(_ title: String, isMap: Bool) -> some View {
        Button { map = isMap } label: {
            Text(title).frame(minWidth: 60, minHeight: 44).padding(.horizontal, 9)
                .background(map == isMap ? active : .clear, in: Capsule())
        }
        .accessibilityIdentifier(title)
        .accessibilityAddTraits(map == isMap ? .isSelected : [])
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
                                Text(sample.details[item.id]?.type ?? "Garden")
                                    .font(.footnote).foregroundStyle(ink.opacity(0.75))
                            }
                            Spacer()
                            Image(systemName: "chevron.right").font(.footnote)
                        }
                        .padding(.vertical, 17).padding(.horizontal, 20)
                        .contentShape(Rectangle())
                    }.accessibilityIdentifier("row-" + item.id)
                    if item.id != visible.last?.id { Divider().padding(.leading, 56) }
                }
            }.background(glass, in: RoundedRectangle(cornerRadius: 27))
        }
    }

    private var graph: some View {
        PearlGraph(current:nav.current,neighbors:neighbors,select:{nav.select($0)})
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
                let tint = hues[seed % hues.count]
                context.stroke(path, with: .color(tint.opacity(0.22 + t * 0.52)), lineWidth: 0.75)
            }
        }.background(well)
    }
}

struct PearlGraph: View {
    let current:GardenItem
    let neighbors:[GardenItem]
    let select:(String)->Void
    var body: some View {
        GeometryReader { proxy in
            let size = proxy.size
            let center = CGPoint(x: size.width / 2, y: size.height * 0.46)
            let nodes = neighbors
            let points = nodes.indices.map { index in
                let angle = 2 * CGFloat.pi * CGFloat(index) / CGFloat(nodes.count) - .pi / 2
                let scale = 1 / (1 - 0.13 * sin(angle))
                return CGPoint(x: center.x + cos(angle) * size.width * 0.32 * scale,
                               y: center.y + sin(angle) * size.height * 0.336 * scale)
            }
            Path { path in
                for point in points {
                    path.move(to: center)
                    path.addLine(to: point)
                }
            }.stroke(ink.opacity(0.26), lineWidth: 1)
            Pearl(item: current, diameter: 49).position(center)
                .accessibilityHidden(true)
            ForEach(nodes.indices, id: \.self) { index in
                let point = points[index]
                let node = nodes[index]
                Button { select(node.id) } label: {
                    Pearl(item: node, diameter: 26)
                        .frame(width: 52, height: 52).contentShape(Circle())
                        .overlay {
                            Text(node.title).lineLimit(2).font(.footnote.weight(.medium))
                                .multilineTextAlignment(.center).frame(width: size.width * 0.33)
                                .fixedSize(horizontal: false, vertical: true)
                                .offset(y: point.y < center.y - 1 ? -42 : 42)
                        }
                }
                .accessibilityLabel(node.title)
                .accessibilityIdentifier("pearl-" + node.id)
                .position(point)
            }
        }
    }

}
