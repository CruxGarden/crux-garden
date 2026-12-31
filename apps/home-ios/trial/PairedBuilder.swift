import SwiftUI

enum BuilderIssue: Error { case invalid, conflict, permission, invalidReply }

enum BuilderAction: String {
  case read, preview, create, save, addToApps, removeFromApps

  var receipt: String {
    switch self {
    case .create, .save: "Saved in Library."
    case .addToApps: "Added to Apps."
    case .removeFromApps: "Removed from Apps. Your project is still in Library."
    default: ""
    }
  }
}

struct BuilderReply: Decodable {
  let id, title, body: String?
  let pinned: Bool?
  let pages: [AtlasPlace.App.Page]?
}

// The source stays in memory and is submitted to Home, including for Preview.
// A phone only renders the same closed set of blocks as the saved app player.
struct PairedBuilder: View {
  let appID: String?
  let pinned: Bool
  let revision: String
  let style: LightingStyle
  let send: ([String: String]) async throws -> BuilderReply
  let changed: (String?, BuilderAction) -> Void

  @State private var editing = false
  @State private var title = ""
  @State private var source = ""
  @State private var original = ""
  @State private var preview: AtlasPlace.App?
  @State private var busy = false
  @State private var pending: Task<Void, Never>?
  @State private var discard = false
  @State private var blocked = false
  @State private var notice = ""
  @State private var insertion: Control?
  @State private var label = ""
  @FocusState private var typing: Bool

  private enum Control: String, CaseIterable {
    case page = "Page", counter = "Counter", task = "Task", link = "Page link"

    var prefix: String {
      switch self {
      case .page: "# "
      case .counter: "= "
      case .task: "[ ] "
      case .link: "> "
      }
    }
  }

  private static let starter = """
    # Stargazing
    = Stars
    [ ] Spotted the moon
    > Field guide
    # Field guide
    Count the stars you can see.
    > Stargazing
    """
  private var name: String { title.trimmingCharacters(in: .whitespacesAndNewlines) }
  private var dirty: Bool { source != original || (appID == nil && !title.isEmpty) }
  private var canPreview: Bool {
    !blocked && source.utf16.count <= 12_000 && !source.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
  }

  private func open(_ name: String, _ design: String) {
    title = name
    source = design
    original = design
    blocked = false
    notice = ""
    editing = true
  }

  private func clear() {
    editing = false
    blocked = false
    discard = false
    title = ""
    source = ""
    original = ""
    label = ""
    notice = ""
    preview = nil
    insertion = nil
  }

  private func cancel() {
    let refresh = blocked
    clear()
    if refresh { changed(nil, .read) }
  }

  private var lineLabel: String { label.trimmingCharacters(in: .whitespacesAndNewlines) }
  private var canInsert: Bool {
    !lineLabel.isEmpty && lineLabel.utf16.count <= 80 && !lineLabel.contains(where: \.isNewline)
  }

  private func insert(_ control: Control) {
    // SwiftUI can retain the alert action from the first keystroke. Read
    // the binding here so the entire label reaches the saved design.
    guard canInsert else { return }
    if !source.isEmpty && !source.hasSuffix("\n") { source += "\n" }
    source += control.prefix + lineLabel
  }

  private func perform(_ action: BuilderAction) {
    guard !busy, !blocked else { return }
    var packet = ["action": action.rawValue, "revision": revision]
    switch action {
    case .create:
      packet["title"] = name
      packet["body"] = source
    case .preview: packet["body"] = source
    case .read, .save, .addToApps, .removeFromApps:
      guard let appID else { return }
      packet["id"] = appID
      if action == .save { packet["body"] = source }
    }
    busy = true
    typing = false
    notice = ""
    pending = Task { @MainActor in
      defer { busy = false; pending = nil }
      do {
        let response = try await send(packet)
        guard !Task.isCancelled else { return }
        switch action {
        case .preview:
          guard let pages = response.pages, !pages.isEmpty else { throw BuilderIssue.invalidReply }
          preview = AtlasPlace.App(pages: pages, pinned: nil)
        case .read:
          guard response.id == appID, let name = response.title, let body = response.body
          else { throw BuilderIssue.invalidReply }
          open(name, body)
        default:
          guard let id = response.id, !id.isEmpty, appID == nil || appID == id,
                action != .addToApps || response.pinned == true,
                action != .removeFromApps || response.pinned == false
          else { throw BuilderIssue.invalidReply }
          clear()
          changed(id, action)
        }
      } catch {
        guard !Task.isCancelled else { return }
        switch error {
        case BuilderIssue.permission:
          // The Builder grant is independent from access to the shelf.
          clear()
          changed(nil, action)
        case BuilderIssue.invalid:
          notice = "Check the name and design. Start with a named page, include a control and match links to page names."
        case BuilderIssue.conflict:
          if editing {
            blocked = true
            notice = "Library changed. Copy your draft and close this editor to refresh."
          } else { changed(nil, action) }
        default:
          if action == .read || action == .preview {
            notice = "Couldn’t reach Builder. Check Home and try again."
          } else if editing {
            blocked = true
            notice = "Save unconfirmed. Copy your draft, close and check Library before trying again."
          } else { changed(nil, action) }
        }
      }
    }
  }

  @ViewBuilder private var actions: some View {
    Button("Preview") { perform(.preview) }.disabled(!canPreview)
    Button("Save to Library") { perform(appID == nil ? .create : .save) }
      .buttonStyle(PlasmaButton(style: style, chosen: true))
      .disabled(!canPreview || name.isEmpty || name.utf16.count > 120 || !dirty)
  }

  private var editor: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 14) {
          if appID == nil {
            PlasmaInput("App name", text: $title, style: style).autocorrectionDisabled()
          } else {
            Text(verbatim: title).font(.title2)
          }
          HStack {
            Text("App design").font(.headline)
            Spacer()
            Menu("Add line", systemImage: "plus") {
              ForEach(Control.allCases, id: \.self) { control in
                Button(control.rawValue) { label = ""; insertion = control }
              }
            }.disabled(blocked)
          }
          TextEditor(text: $source).focused($typing)
            .font(.body.monospaced()).autocorrectionDisabled().textInputAutocapitalization(.never)
            .scrollContentBackground(.hidden).frame(minHeight: 200).padding(8)
            .background(style.color(\.field), in: RoundedRectangle(cornerRadius: 18))
            .accessibilityLabel("App design")
          Text("# Page  ·  = Counter  ·  [ ] Task  ·  > Page link")
            .font(.footnote).foregroundStyle(style.color(\.quiet))
          if source.utf16.count > 12_000 || name.utf16.count > 120 {
            Text("Use up to 120 characters for the name and 12,000 for the design.")
          }
        }.padding()
      }
      .scrollDismissesKeyboard(.interactively)
      .navigationTitle(appID == nil ? "New app" : "Edit app")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button("Cancel") { if dirty { discard = true } else { cancel() } }
        }
      }
      .safeAreaInset(edge: .bottom) {
        VStack {
          if busy { ProgressView() }
          if !notice.isEmpty { Text(notice).font(.callout).accessibilityIdentifier("builder-notice") }
          ViewThatFits(in: .horizontal) {
            HStack { actions }
            VStack { actions }
          }.buttonStyle(PlasmaButton(style: style))
        }.padding().frame(maxWidth: .infinity).background(style.color(\.panel))
      }
      .background(style.color(\.panel)).foregroundStyle(style.color(\.ink))
      .disabled(busy)
      .confirmationDialog("Discard unsaved changes?", isPresented: $discard, titleVisibility: .visible) {
        Button("Discard changes", role: .destructive) { cancel() }
        Button("Keep editing", role: .cancel) {}
      }
      .alert("Add a line", isPresented: Binding(get: { insertion != nil }, set: { if !$0 { insertion = nil } }),
             presenting: insertion) { control in
        TextField(control == .link ? "Page name" : "Label", text: $label).autocorrectionDisabled()
        Button("Insert") { insert(control) }.disabled(!canInsert)
        Button("Cancel", role: .cancel) {}
      }
      .sheet(isPresented: Binding(get: { preview != nil }, set: { if !$0 { preview = nil } })) {
        if let preview { AppPlayer(app: preview, title: name.isEmpty ? "Preview" : name, style: style) }
      }
    }
    .interactiveDismissDisabled(busy || dirty || blocked)
  }

  @ViewBuilder private var controls: some View {
    if appID == nil {
      Button("New app", systemImage: "plus") { open("", Self.starter) }
    } else {
      Button("Edit app") { perform(.read) }
      Button(pinned ? "Remove from Apps" : "Add to Apps") {
        perform(pinned ? .removeFromApps : .addToApps)
      }
    }
  }

  var body: some View {
    VStack(alignment: .leading) {
      ViewThatFits(in: .horizontal) {
        HStack { controls }
        VStack(alignment: .leading) { controls }
      }.buttonStyle(PlasmaButton(style: style)).disabled(busy)
      if !editing && busy { ProgressView() }
      if !editing && !notice.isEmpty { Text(notice) }
    }
    .sheet(isPresented: $editing, onDismiss: clear) { editor }
    .onDisappear { pending?.cancel() }
  }
}
