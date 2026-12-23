import AVFoundation
import Speech
import SwiftUI

// The tap can outlive a stop request. Close the input before asking for a
// final result and never forward a late buffer into another utterance.
private final class SpeechInput: @unchecked Sendable {
  let request = SFSpeechAudioBufferRecognitionRequest()
  private let lock = NSLock()
  private var open = true

  func append(_ buffer: AVAudioPCMBuffer) {
    lock.withLock { if open { request.append(buffer) } }
  }

  func finish() {
    lock.withLock {
      guard open else { return }
      open = false
      request.endAudio()
    }
  }
}

@MainActor final class GyroSpeech: ObservableObject {
  @Published var text = ""
  @Published private(set) var status = ""
  @Published private(set) var listening = false
  var active: Bool { session != nil }
  private var session: UUID?
  private var engine: AVAudioEngine?
  private var input: SpeechInput?
  private var task: SFSpeechRecognitionTask?
  private var recognizer: SFSpeechRecognizer?
  private var interruption: NSObjectProtocol?
  private var deadline: Task<Void, Never>?
  private let unavailable = "On-device English speech is unavailable. Type your request instead."

  func reset() {
    cancel()
    text = ""
  }

  func cancel(_ message: String = "") {
    session = nil
    deadline?.cancel()
    deadline = nil
    if let interruption { NotificationCenter.default.removeObserver(interruption) }
    interruption = nil
    stopInput()
    task?.cancel()
    task = nil
    recognizer = nil
    status = message
  }

  private func stopInput() {
    listening = false
    guard let engine else { return }
    engine.stop()
    engine.inputNode.removeTap(onBus: 0)
    self.engine = nil
    input?.finish()
    input = nil
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
  }

  func finish() {
    guard listening else { return }
    stopInput()
    status = "Finishing on this iPhone…"
  }

  func start() {
    guard session == nil else { return }
    guard let local = SFSpeechRecognizer(locale: Locale(identifier: "en-US")),
      local.supportsOnDeviceRecognition else { status = unavailable; return }

    // Permission sheets can deactivate the app. Granting permission never
    // starts recording on its own, even if a late callback arrives.
    if SFSpeechRecognizer.authorizationStatus() == .notDetermined {
      status = "Allow speech recognition, then tap Speak again."
      SFSpeechRecognizer.requestAuthorization { _ in }
      return
    }
    guard SFSpeechRecognizer.authorizationStatus() == .authorized else {
      status = "Speech access is off. Type your request or allow Speech Recognition in Settings."
      return
    }
    if AVAudioApplication.shared.recordPermission == .undetermined {
      status = "Allow microphone access, then tap Speak again."
      AVAudioApplication.requestRecordPermission { _ in }
      return
    }
    guard AVAudioApplication.shared.recordPermission == .granted else {
      status = "Microphone access is off. Type your request or allow the microphone in Settings."
      return
    }
    guard local.isAvailable, local.supportsOnDeviceRecognition else { status = unavailable; return }
    let audio = AVAudioSession.sharedInstance()
    let engine = AVAudioEngine()
    let feed = SpeechInput()
    feed.request.requiresOnDeviceRecognition = true
    feed.request.shouldReportPartialResults = false
    feed.request.taskHint = .confirmation
    let id = UUID()
    session = id
    do {
      try audio.setCategory(.record, mode: .measurement)
      try audio.setActive(true)
      let node = engine.inputNode
      let format = node.outputFormat(forBus: 0)
      guard format.channelCount > 0, format.sampleRate > 0,
        local.supportsOnDeviceRecognition, feed.request.requiresOnDeviceRecognition
      else { throw CancellationError() }
      node.installTap(onBus: 0, bufferSize: 1024, format: nil) { @Sendable buffer, _ in
        feed.append(buffer)
      }
      self.engine = engine
      input = feed
      recognizer = local
      interruption = NotificationCenter.default.addObserver(
        forName: AVAudioSession.interruptionNotification, object: audio, queue: .main
      ) { [weak self] _ in
        Task { @MainActor in
          if self?.session == id { self?.cancel("Recording interrupted. Type or speak again.") }
        }
      }
      task = local.recognitionTask(with: feed.request) { [weak self] result, error in
        let final = result?.isFinal == true ? result?.bestTranscription.formattedString : nil
        let failed = error != nil
        Task { @MainActor in
          guard let self, self.session == id else { return }
          guard SFSpeechRecognizer.authorizationStatus() == .authorized,
            AVAudioApplication.shared.recordPermission == .granted else {
            self.cancel("Speech or microphone access ended. Type your request instead.")
            return
          }
          if failed { self.cancel(self.unavailable) }
          else if let final, !final.isEmpty {
            self.cancel("Check the words before sending them to Home.")
            self.text = final
          }
        }
      }
      engine.prepare()
      try engine.start()
      listening = true
      status = "Listening in English on this iPhone…"
      deadline = Task { [weak self] in
        do {
          try await Task.sleep(for: .seconds(7))
          guard self?.session == id else { return }
          self?.finish()
          try await Task.sleep(for: .seconds(4))
          if self?.session == id { self?.cancel("No speech recognized. Type or speak again.") }
        } catch {}
      }
    } catch {
      if self.engine == nil { try? audio.setActive(false, options: .notifyOthersOnDeactivation) }
      cancel(unavailable)
    }
  }
}

// Speaking only fills the field. A separate tap on Review sends the text.
struct GyroRequestEditor: View {
  let style: LightingStyle
  @ObservedObject var speech: GyroSpeech
  let prompt: String
  let example: String
  let speak, review: () -> Void
  let cancel: (() -> Void)?

  var body: some View {
    Text("Ask Gyro").font(.headline)
    PlasmaInput(prompt, text: $speech.text, style: style)
      .submitLabel(.done).autocorrectionDisabled().disabled(speech.active)
    if speech.text.utf16.count > 240 { Text("Use up to 240 characters.").font(.footnote).foregroundStyle(style.color(\.quiet)) }
    Text(speech.status.isEmpty
      ? "Try “" + example + "” Only text goes to Home when you tap Review."
      : speech.status).font(.footnote).foregroundStyle(style.color(\.quiet))
    HStack {
      if speech.listening {
        Button("Finish") { speech.finish() }
      } else if !speech.active {
        Button("Speak", action: speak)
        Button("Review", action: review)
          .disabled(speech.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            || speech.text.utf16.count > 240)
      }
      if let cancel { Button("Cancel", action: cancel) }
    }
  }
}
