import Network
import SwiftUI
import UniformTypeIdentifiers
import WebKit

private func privateFile(_ url: URL) throws -> Data {
  let scoped = url.startAccessingSecurityScopedResource()
  defer { if scoped { url.stopAccessingSecurityScopedResource() } }
  guard url.isFileURL else { throw VisitFailure.invalid }
  let info = try url.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey])
  guard info.isRegularFile == true, let size = info.fileSize, (1...4096).contains(size)
  else { throw VisitFailure.invalid }
  let input = try FileHandle(forReadingFrom: url)
  defer { try? input.close() }
  guard let data = try input.read(upToCount: 4097), data.count == size else {
    throw VisitFailure.invalid
  }
  return data
}

private struct VisitApproval {
  let relay: VisitRelay?
  let listen: VisitPath?
}

private struct ProfileReview: View {
  let profile: VisitMeetingProfile
  let decide: (VisitApproval?) -> Void
  @State private var picking = false
  @State private var invalid = false
  @State private var relay: VisitRelay?
  @State private var route: VisitPath = .direct
  var body: some View {
    NavigationStack {
      Form {
        Section {
          Text(profile.family).font(.headline)
          Text(profile.seat.map { "Seat \($0 + 1) of 3" } ?? "Two people")
        } header: {
          Text("Meeting service")
        } footer: {
          Text(
            "This service sees network addresses and invitations. Continue only if you trust the file and recognize the service. Closing the visit or switching apps ends it."
          )
        }
        Section {
          if let discovery = profile.discovery {
            Text("Optional address lookup at \(discovery)")
          }
          if let relay {
            Text(relay.address)
            Button("Remove relay pass", role: .destructive) {
              self.relay = nil
              if route == .relay { route = .direct }
            }
          } else {
            Button("Add a relay pass…", systemImage: "doc.badge.plus") { picking = true }
          }
        } header: {
          Text("Optional routes")
        } footer: {
          Text(
            "Try Direct first. If you both choose Family relay, it forwards encrypted traffic and sees addresses and timing. A pass stays in memory for this visit only."
          )
        }
        Section {
          Button(profile.seat == nil ? "Open visit" : "Open group visit") {
            decide(VisitApproval(relay: relay, listen: nil))
          }
        } footer: {
          Text("Choose your route on the next screen.")
        }
        if profile.seat == nil {
          Section {
            Picker("Listen via", selection: $route) {
              ForEach(
                VisitPath.allCases.filter {
                  ($0 != .lookup || profile.discovery != nil) && ($0 != .relay || relay != nil)
                }, id: \.self
              ) { path in Text(path.rawValue).tag(path) }
            }
            Button("Listen for five minutes", systemImage: "bell") {
              decide(VisitApproval(relay: route == .relay ? relay : nil, listen: route))
            }
          } header: {
            Text("While browsing")
          } footer: {
            Text(
              "Keep the app open for one invitation. Other callers wait until you stop listening. You choose whether to join. Camera and microphone stay off."
            )
          }
        }
      }
      .navigationTitle("Review visit")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button("Cancel") { decide(nil) }
        }
      }
      .fileImporter(
        isPresented: $picking, allowedContentTypes: [.json], allowsMultipleSelection: false,
        onCompletion: { result in
          do {
            guard let url = try result.get().first else { throw VisitFailure.invalid }
            relay = try VisitRelay(privateFile(url))
          } catch { invalid = true }
        }, onCancellation: {}
      )
      .alert("Couldn’t use this relay pass", isPresented: $invalid) {
        Button("OK", role: .cancel) {}
      } message: {
        Text("Choose a current family relay pass, or use Direct.")
      }
    }
  }
}

struct VisitPresenter: ViewModifier {
  @ObservedObject var visits: VisitExchange
  var enabled = true
  @State private var loadFailed = false
  private struct Review: Identifiable {
    let id: UUID
    let profile: VisitMeetingProfile
  }
  @State private var reviewing: Review?
  @State private var reviewID: UUID?
  @State private var approval: VisitApproval?

  private func loadProfile(_ result: Result<URL, Error>, for id: UUID) {
    guard enabled, visits.visitID == id else { return }
    guard case .success(let url) = result else {
      visits.close()
      return
    }
    do {
      try visits.reviewProfile(privateFile(url), for: id)
    } catch {
      visits.close()
      loadFailed = true
    }
  }

  func body(content: Content) -> some View {
    let id = visits.visitID
    content
      .onChange(of: id) {
        reviewing = nil
        approval = nil
      }
      .onChange(of: visits.review != nil) { _, visible in
        guard enabled, visible, let profile = visits.review else { return }
        reviewID = id
        approval = nil
        reviewing = Review(id: id, profile: profile)
      }
      .safeAreaInset(edge: .top) {
        if enabled, let waiting = visits.waiting {
          VStack(spacing: 6) {
            HStack {
              Label(waiting.incoming ? "Visit invitation" : "Listening", systemImage: "bell")
                .font(.headline)
              Spacer()
              Text(waiting.until, style: .timer).monospacedDigit().fixedSize()
              if !waiting.incoming {
                Button("Stop") { visits.close(ifCurrent: id) }.buttonStyle(.bordered)
              }
            }
            if waiting.incoming {
              Text(waiting.family)
              Text(waiting.route.rawValue + (waiting.endpoint.map { " · " + $0 } ?? ""))
                .font(.footnote)
              Text("Camera and microphone are off.").font(.footnote)
              HStack {
                Button("Decline", role: .cancel) { visits.close(ifCurrent: id) }
                Button("Join") { visits.acceptInvitation(for: id) }
              }.buttonStyle(.bordered)
            }
          }.padding().background(.regularMaterial, in: RoundedRectangle(cornerRadius: 22))
        }
      }
      .overlay(alignment: .top) {
        if enabled, !visits.presented, let contact = visits.incoming {
          VStack {
            Text("Visit from \(contact.label)").font(.headline)
            HStack {
              Button("Decline", role: .cancel) { visits.close() }
              Button("Review") { visits.open() }
            }.buttonStyle(.bordered)
          }.padding().background(.regularMaterial, in: RoundedRectangle(cornerRadius: 22))
        }
      }
      .fileImporter(
        isPresented: Binding(
          get: { enabled && visits.selectingProfile },
          set: { if enabled && visits.visitID == id { visits.selectingProfile = $0 } }),
        allowedContentTypes: [.json], allowsMultipleSelection: false,
        onCompletion: { result in
          loadProfile(
            result.flatMap { $0.first.map(Result.success) ?? .failure(VisitFailure.invalid) },
            for: id)
        },
        onCancellation: { visits.close(ifCurrent: id) }
      )
      .alert("Couldn’t open this visit file", isPresented: $loadFailed) {
        Button("OK", role: .cancel) {}
      } message: {
        Text("Choose your private family.json file for two or three people.")
      }
      .alert(
        "Couldn’t verify the invitation",
        isPresented: Binding(
          get: { enabled && visits.waitFailed },
          set: { if enabled { visits.waitFailed = $0 } })
      ) {
        Button("OK", role: .cancel) {}
      } message: {
        Text("Listening stopped. Check the service and route before trying again.")
      }
      .sheet(
        item: $reviewing,
        onDismiss: {
          guard let reviewID, reviewID == visits.visitID else { return }
          if enabled, let approval {
            visits.approveProfile(for: reviewID, relay: approval.relay, listen: approval.listen)
          } else {
            visits.close(ifCurrent: reviewID)
          }
          self.reviewID = nil
          self.approval = nil
        }
      ) { prompt in
        ProfileReview(profile: prompt.profile) { choice in
          guard prompt.id == visits.visitID else { return }
          approval = choice
          reviewing = nil
        }
      }
      .fullScreenCover(
        isPresented: Binding(
          get: { enabled && visits.presented && !visits.inChat }, set: { if !$0 { visits.close(ifCurrent: id) } })
      ) {
        VisitSheet(visits: visits, id: id).preferredColorScheme(.dark)
      }
  }
}

struct VisitSheet: View {
  @ObservedObject var visits: VisitExchange
  let id: UUID
  @State private var download: URL?
  @State private var failure = false
  var body: some View {
    NavigationStack {
      VStack(spacing: 0) {
        Text(
          visits.assisted
            ? "This visit uses your file once. Closing it or switching apps ends the call."
            : "Saved contacts can ring while the app is open. Closing the visit or switching apps ends the call."
        )
        .font(.footnote).foregroundStyle(.secondary).padding(.horizontal)
        VisitPage(visits: visits, id: id, download: $download, failure: $failure)
        if let download {
          ShareLink(item: download) {
            Label("Save or share \(download.lastPathComponent)", systemImage: "square.and.arrow.up")
              .lineLimit(1)
          }.padding()
        }
      }
      .navigationTitle("Visit family")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button("Close") { visits.close(ifCurrent: id) }
        }
      }
      .alert("Couldn’t open the visit or save the file.", isPresented: $failure) {
        Button("OK", role: .cancel) {}
      }
    }
  }
}

private struct VisitPage: UIViewRepresentable {
  let visits: VisitExchange
  let id: UUID
  @Binding var download: URL?
  @Binding var failure: Bool

  func makeCoordinator() -> Coordinator { Coordinator(self) }
  func makeUIView(context: Context) -> WKWebView {
    let config = WKWebViewConfiguration()
    config.websiteDataStore = .nonPersistent()
    config.allowsInlineMediaPlayback = true
    config.mediaTypesRequiringUserActionForPlayback = []
    config.userContentController.addScriptMessageHandler(
      context.coordinator, contentWorld: .page, name: "exchange")
    let page = WKWebView(frame: .zero, configuration: config)
    page.navigationDelegate = context.coordinator
    page.uiDelegate = context.coordinator
    page.isOpaque = false
    page.allowsBackForwardNavigationGestures = false
    context.coordinator.load(page)
    return page
  }
  func updateUIView(_ page: WKWebView, context: Context) {}
  static func dismantleUIView(_ page: WKWebView, coordinator: Coordinator) {
    page.configuration.userContentController.removeScriptMessageHandler(
      forName: "exchange", contentWorld: .page)
    page.stopLoading()
    page.setCameraCaptureState(.none)
    page.setMicrophoneCaptureState(.none)
    page.loadHTMLString("", baseURL: nil)
    coordinator.end()
  }

  @MainActor
  final class Coordinator: NSObject, WKScriptMessageHandlerWithReply, WKNavigationDelegate,
    WKUIDelegate, WKDownloadDelegate
  {
    private let owner: VisitPage
    private var current: Bool { owner.visits.presented && owner.id == owner.visits.visitID }
    private var expected: URL?
    private var listener: NWListener?
    private var title: NSKeyValueObservation?
    private var files: [ObjectIdentifier: URL] = [:]
    private let folder = FileManager.default.temporaryDirectory.appendingPathComponent(
      UUID().uuidString)
    init(_ owner: VisitPage) { self.owner = owner }

    func end() {
      title?.invalidate()
      expected = nil
      listener?.cancel()
      listener = nil
      files.removeAll()
      try? FileManager.default.removeItem(at: folder)
    }

    // WKWebView needs a real secure context for camera/mic. Serve only the
    // bundled HTML once on loopback. The native RPC is never an HTTP endpoint.
    func load(_ page: WKWebView) {
      title = page.observe(\.title, options: .new) { [weak self] page, _ in
        if page.title == "Visit ended" {
          DispatchQueue.main.async {
            if let self, self.current, self.expected != nil { self.owner.visits.close() }
          }
        }
      }
      do {
        guard let url = Bundle.main.url(forResource: "visit", withExtension: "html") else {
          throw VisitFailure.unavailable
        }
        let body = try Data(contentsOf: url)
        let parameters = NWParameters.tcp
        parameters.requiredLocalEndpoint = .hostPort(host: .ipv4(.loopback), port: .any)
        let service = try NWListener(using: parameters)
        listener = service
        service.stateUpdateHandler = { [weak self, weak service, weak page] state in
          MainActor.assumeIsolated {
            guard let self, let service, self.listener === service else { return }
            if case .ready = state, let port = service.port,
              let endpoint = URL(string: "http://127.0.0.1:\(port.rawValue)/\(UUID().uuidString)")
            {
              self.expected = endpoint
              page?.load(
                URLRequest(
                  url: endpoint, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 10))
            }
            if case .failed = state { self.owner.failure = true }
          }
        }
        service.newConnectionHandler = { [weak self, weak service] request in
          request.start(queue: .main)
          DispatchQueue.main.asyncAfter(deadline: .now() + 4) { request.cancel() }
          request.receive(minimumIncompleteLength: 52, maximumLength: 8192) { data, _, _, _ in
            MainActor.assumeIsolated {
              guard let self, let service, self.listener === service, let url = self.expected,
                let data, data.starts(with: Data("GET \(url.path) HTTP/1.1\r\n".utf8))
              else {
                request.cancel()
                return
              }
              service.cancel()
              self.listener = nil
              let headers =
                "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nCache-Control: no-store\r\nConnection: close\r\nContent-Length: \(body.count)\r\n\r\n"
              request.send(
                content: Data(headers.utf8) + body,
                completion: .contentProcessed { _ in request.cancel() })
            }
          }
        }
        service.start(queue: .main)
      } catch { DispatchQueue.main.async { self.owner.failure = true } }
    }
    func userContentController(
      _ controller: WKUserContentController, didReceive message: WKScriptMessage,
      replyHandler: @escaping (Any?, String?) -> Void
    ) {
      guard current, let expected, message.frameInfo.isMainFrame, message.webView?.url == expected,
        let data = message.body as? VisitExchange.Object
      else {
        replyHandler(nil, "Unavailable")
        return
      }
      if data["action"] as? String == "visit-archive" {
        guard UIApplication.shared.applicationState == .active,
          let input = try? JSONSerialization.data(withJSONObject: data, options: .withoutEscapingSlashes)
        else {
          replyHandler(nil, "Unavailable")
          return
        }
        Task { @MainActor [weak self] in
          guard let self, self.current else { replyHandler(nil, "Unavailable"); return }
          let (status, output) = await self.owner.visits.archive.handle(input)
          guard self.current, UIApplication.shared.applicationState == .active,
            let result = try? JSONSerialization.jsonObject(with: output)
          else {
            replyHandler(nil, "Unavailable")
            return
          }
          replyHandler(["status": status, "data": result], nil)
        }
        return
      }
      owner.visits.handle(data) { status, body in
        replyHandler(["status": status, "data": body], nil)
      }
    }
    func webView(
      _ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String,
      defaultText: String?, initiatedByFrame frame: WKFrameInfo,
      completionHandler: @escaping (String?) -> Void
    ) {
      guard current, let expected, frame.isMainFrame, frame.request.url == expected,
        webView.url == expected, prompt == "TV family relay", let address = defaultText
      else {
        completionHandler(nil)
        return
      }
      completionHandler(owner.visits.grant(address, for: owner.id))
    }
    func webView(
      _ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin,
      initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
      decisionHandler: @escaping (WKPermissionDecision) -> Void
    ) {
      guard current, let expected, webView.url == expected, origin.host == "127.0.0.1",
        origin.port == expected.port,
        frame.isMainFrame, type == .camera || type == .microphone
      else {
        decisionHandler(.deny)
        return
      }
      decisionHandler(.prompt)
    }
    func webView(
      _ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
      decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
      guard current, let expected, let url = navigationAction.request.url else {
        decisionHandler(.cancel)
        return
      }
      if navigationAction.shouldPerformDownload, url.scheme == "blob", webView.url == expected,
        navigationAction.sourceFrame.isMainFrame
      {
        decisionHandler(.download)
      } else if url == expected, navigationAction.targetFrame?.isMainFrame == true, listener != nil
      {
        decisionHandler(.allow)
      } else {
        decisionHandler(.cancel)
      }
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
      owner.visits.close(ifCurrent: owner.id)
    }
    func webView(
      _ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!,
      withError error: Error
    ) {
      if expected != nil && (error as NSError).code != NSURLErrorCancelled { owner.failure = true }
    }
    func webView(
      _ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload
    ) {
      download.delegate = self
    }
    func download(
      _ download: WKDownload, decideDestinationUsing response: URLResponse,
      suggestedFilename: String,
      completionHandler: @escaping (URL?) -> Void
    ) {
      let name = (suggestedFilename as NSString).lastPathComponent
      guard current, expected != nil, response.url?.scheme == "blob",
        !["", ".", "..", "/"].contains(name),
        !name.hasPrefix("."), !name.contains("/"), name.utf8.count <= 255
      else {
        completionHandler(nil)
        return
      }
      let dir = folder.appendingPathComponent(UUID().uuidString)
      do {
        try FileManager.default.createDirectory(
          at: dir, withIntermediateDirectories: true,
          attributes: [.protectionKey: FileProtectionType.complete])
        let target = dir.appendingPathComponent(name)
        files[ObjectIdentifier(download)] = target
        completionHandler(target)
      } catch {
        completionHandler(nil)
        owner.failure = true
      }
    }
    func downloadDidFinish(_ download: WKDownload) {
      if let url = files.removeValue(forKey: ObjectIdentifier(download)) { owner.download = url }
    }
    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
      if files.removeValue(forKey: ObjectIdentifier(download)) != nil { owner.failure = true }
    }
  }
}
