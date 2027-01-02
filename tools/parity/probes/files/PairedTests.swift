import XCTest

final class NavigationTests: XCTestCase {
  private func step(_ action: String) async throws -> String {
    let url = URL(string: "http://127.0.0.1:FIXTURE_PORT/" + action)!
    var request = URLRequest(url: url, timeoutInterval: 20)
    request.httpMethod = "POST"
    request.setValue("Bearer FIXTURE_KEY", forHTTPHeaderField: "Authorization")
    let session = URLSession(configuration: .ephemeral)
    defer { session.invalidateAndCancel() }
    let (bytes, reply) = try await session.data(for: request)
    guard (reply as? HTTPURLResponse)?.statusCode == 200 else {
      throw NSError(domain: "Fixture " + action, code: 1)
    }
    return String(decoding: bytes, as: UTF8.self)
  }

  @MainActor func testHome() async throws {
    let app = XCUIApplication()
    let calendarOnly = "FIXTURE_CALENDAR" == "1"
    let repeatedHour = "FIXTURE_HOUR" == "1"
    if repeatedHour {
      app.launchEnvironment["TZ"] = "America/Los_Angeles"
      app.launchEnvironment["TRIAL_NOW"] = "1730619000"
    }
    if calendarOnly { app.launchEnvironment["TZ"] = "UTC" }
    app.launch()
    func tap(_ label: String) throws {
      let button = app.buttons[label].firstMatch
      guard button.waitForExistence(timeout: 26) else { throw NSError(domain: label, code: 1) }
      button.tap()
    }
    try tap("File actions")
    try tap("Connect to Home")
    func pair(_ action: String) async throws {
      let code = app.secureTextFields.firstMatch
      XCTAssertTrue(code.waitForExistence(timeout: 8))
      code.tap()
      let invitation = try await step(action)
      code.typeText(invitation)
      try tap("Pair device")
      // Cold simulator startup can overlap the first TLS connection. Wait for
      // a visible owner-backed row, without replaying the single-use invite.
      guard app.buttons["Next step"].waitForExistence(timeout: 90) else {
        throw NSError(domain: "Paired guide", code: 1)
      }
      if "FIXTURE_ACCESS" == "1", action == "invite" {
        try tap("Learn more")
        try tap("Close help")
        try tap("Next step")
        XCTAssertTrue(app.buttons["Skip"].waitForExistence(timeout: 8))
        try tap("Back one step")
        try tap("Continue later")
        try tap("Home options")
        try tap("Resume guide")
        let back = app.buttons["Back one step"].firstMatch
        XCTAssertTrue(back.waitForExistence(timeout: 8))
        XCTAssertFalse(back.isEnabled)
      }
      try tap("Continue later")
      guard app.buttons["Dewdrop"].waitForExistence(timeout: 15) else {
        throw NSError(domain: "Initial paired shelf", code: 1)
      }
    }
    try await pair("invite")
    if "FIXTURE_APPS" == "1" {
      let appPath = try await step("allow-versions")
      try tap("Orbit")
      let list = app.buttons["collection-toggle"]
      XCTAssertTrue(list.waitForExistence(timeout: 8))
      try tap("collection-toggle")
      try tap("Dewdrop")
      try tap("#mist")
      XCTAssertTrue(app.buttons["Show matches in Files"].waitForExistence(timeout: 8))
      XCTAssertTrue(app.buttons["Dewdrop"].exists)
      XCTAssertTrue(app.buttons["Observatory"].exists)
      XCTAssertFalse(app.buttons["Night sky"].exists)
      try tap("linkedBack")
      try tap("Save version")
      let versionName = app.textFields["Version name"]
      XCTAssertTrue(versionName.waitForExistence(timeout: 8))
      versionName.tap()
      versionName.typeText("Morning")
      try tap("Save version")
      try tap("View current")
      XCTAssertTrue(app.buttons["Morning"].waitForExistence(timeout: 8))
      try tap("Early light")
      XCTAssertTrue(app.staticTexts["Saved version"].waitForExistence(timeout: 8))
      XCTAssertFalse(app.buttons["Open in Files"].exists)
      XCTAssertFalse(app.buttons["Show in folder"].exists)
      try tap("Compare with current")
      XCTAssertTrue(app.staticTexts["Silver"].waitForExistence(timeout: 8))
      XCTAssertTrue(app.staticTexts["Blue"].exists)
      try tap("Restore this version")
      try tap("Restore")
      XCTAssertTrue(app.buttons["Early light"].waitForExistence(timeout: 8))
      try tap("Show in folder")
      let selected = app.buttons["Dewdrop"]
      XCTAssertTrue(selected.waitForExistence(timeout: 8))
      XCTAssertTrue(selected.isSelected)
      try tap("linkedBack")
      try tap("Open in Files")
      try tap("Edit note")
      try tap("Add link")
      let query = app.textFields["Find in Atlas or paste an address"]
      XCTAssertTrue(query.waitForExistence(timeout: 8))
      query.tap()
      query.typeText("Settings")
      try tap("Find")
      let match = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Settings")).firstMatch
      XCTAssertTrue(match.waitForExistence(timeout: 8))
      match.tap()
      XCTAssertTrue(app.buttons["Remove link to Settings"].waitForExistence(timeout: 8))
      try tap("Save")
      XCTAssertTrue(app.buttons["Settings"].waitForExistence(timeout: 8))
      let linked = XCTAttachment(screenshot: app.screenshot())
      linked.name = "note-history"
      linked.lifetime = .keepAlways
      add(linked)
      try tap("Settings")
      XCTAssertTrue(app.staticTexts["Settings"].firstMatch.waitForExistence(timeout: 8))
      XCTAssertTrue(app.buttons["Phone settings"].waitForExistence(timeout: 8))
      try tap("Go to")
      try tap("Find in Atlas")
      XCTAssertTrue(query.waitForExistence(timeout: 8))
      query.tap()
      query.typeText("Gyro")
      try tap("Find")
      try tap("Gyro · Home")
      XCTAssertTrue(app.buttons["Ask about a timer"].waitForExistence(timeout: 8))
      XCTAssertFalse(app.textFields["Timer request"].exists)
      try tap("linkedBack")
      XCTAssertTrue(app.buttons["Phone settings"].waitForExistence(timeout: 8))
      try tap("linkedForward")
      XCTAssertTrue(app.buttons["Ask about a timer"].waitForExistence(timeout: 8))
      try tap("linkedBack")
      XCTAssertTrue(app.buttons["Phone settings"].waitForExistence(timeout: 8))
      try tap("Graph")
      try tap("Go to")
      try tap("atlas-home")
      try tap("Gyro")
      try tap("Details")
      try tap("Ask about a timer")
      XCTAssertTrue(app.textFields["Timer request"].waitForExistence(timeout: 8))
      try tap("Cancel")
      try tap("Done")
      try tap("Ask about Smart Home")
      let light = app.textFields["Smart Home request"]
      XCTAssertTrue(light.waitForExistence(timeout: 8))
      light.tap()
      light.typeText("Turn on the Study light\n")
      try tap("Review")
      XCTAssertTrue(app.staticTexts["Turn Study on?"].waitForExistence(timeout: 8))
      let review = XCTAttachment(screenshot: app.screenshot())
      review.name = "gyro-review"
      review.lifetime = .keepAlways
      add(review)
      try tap("Cancel")
      XCTAssertTrue(app.buttons["Turn on Study"].waitForExistence(timeout: 8))
      try tap("Done")
      XCTAssertTrue(app.buttons["Ask about Smart Home"].waitForExistence(timeout: 8))
      try tap("Talk to Gyro")
      let prompt = app.descendants(matching: .any).matching(identifier: "gyro-message").firstMatch
      XCTAssertTrue(prompt.waitForExistence(timeout: 8))
      prompt.tap()
      prompt.typeText("Forecast")
      try tap("Send")
      XCTAssertTrue(app.staticTexts["Clear skies"].waitForExistence(timeout: 10))
      try tap("History")
      try tap("Forecast")
      XCTAssertTrue(app.staticTexts["Clear skies"].waitForExistence(timeout: 8))
      let chat = XCTAttachment(screenshot: app.screenshot())
      chat.name = "gyro-chat"
      chat.lifetime = .keepAlways
      add(chat)
      try tap("Save reply as note")
      try tap("Confirm change")
      XCTAssertTrue(app.staticTexts["Library updated."].waitForExistence(timeout: 8))
      try tap("Open in Atlas")
      XCTAssertTrue(app.buttons["readerDone"].waitForNonExistence(timeout: 8))
      XCTAssertTrue(app.staticTexts["Gyro reply"].firstMatch.waitForExistence(timeout: 8))
      XCTAssertTrue(app.buttons["Show in folder"].waitForExistence(timeout: 8))
      let savedReply = XCTAttachment(screenshot: app.screenshot())
      savedReply.name = "gyro-note"
      savedReply.lifetime = .keepAlways
      add(savedReply)
      try tap("linkedBack")
      XCTAssertTrue(app.buttons["Talk to Gyro"].waitForExistence(timeout: 8))
      try tap("Offline Wikipedia")
      let search = app.textFields["Search Wikipedia"]
      XCTAssertTrue(search.waitForExistence(timeout: 8))
      search.tap()
      search.typeText("Lake")
      try tap("Search")
      try tap("Mountain lake")
      XCTAssertTrue(app.staticTexts["Page 1 of 2"].waitForExistence(timeout: 8))
      func turnPage() throws {
        let next = app.buttons["Next page"]
        for _ in 0..<16 {
          if next.exists && next.isHittable { break }
          app.swipeUp(velocity: .fast)
        }
        try tap("Next page")
      }
      try turnPage()
      XCTAssertTrue(app.staticTexts["Page 2 of 2"].waitForExistence(timeout: 8))
      let secondShore = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Second shore")).firstMatch
      XCTAssertTrue(secondShore.waitForExistence(timeout: 8))
      let article = XCTAttachment(screenshot: app.screenshot())
      article.name = "offline-reading"
      article.lifetime = .keepAlways
      add(article)
      try tap("Previous page")
      XCTAssertTrue(app.staticTexts["Page 1 of 2"].waitForExistence(timeout: 8))
      try tap("Back to results")
      XCTAssertTrue(search.waitForExistence(timeout: 8))
      XCTAssertEqual(search.value as? String, "Lake")
      try tap("Mountain lake")
      XCTAssertTrue(app.staticTexts["Page 1 of 2"].waitForExistence(timeout: 8))
      _ = try await step("replace-books")
      try turnPage()
      let changed = app.staticTexts["That edition changed. Search again to use an available edition."]
      XCTAssertTrue(changed.waitForExistence(timeout: 8))
      XCTAssertFalse(app.buttons["Back to results"].exists)
      XCTAssertFalse(app.buttons["Mountain lake"].exists)
      XCTAssertEqual(search.value as? String, "Lake")
      try tap("Search")
      try tap("New mountain lake")
      XCTAssertTrue(app.staticTexts["Page 1 of 2"].waitForExistence(timeout: 8))
      _ = try await step("revoke-books")
      try turnPage()
      XCTAssertTrue(app.staticTexts["Ask the owner to share Wikipedia in Devices on Home."].waitForExistence(timeout: 8))
      XCTAssertFalse(app.buttons["Back to results"].exists)
      XCTAssertFalse(app.buttons["Mountain lake"].exists)
      XCTAssertFalse(app.buttons["New mountain lake"].exists)
      XCTAssertTrue(search.waitForExistence(timeout: 8))
      XCTAssertNotEqual(search.value as? String, "Lake")
      try tap("readerDone")
      XCTAssertTrue(app.buttons["readerDone"].waitForNonExistence(timeout: 8))
      try tap("Go to")
      try tap("Open address")
      let path = app.alerts.textFields.firstMatch
      XCTAssertTrue(path.waitForExistence(timeout: 8))
      path.tap()
      path.typeText(appPath)
      app.alerts.buttons["Open"].tap()
      XCTAssertTrue(app.buttons["Via Apps"].waitForExistence(timeout: 8))
      XCTAssertTrue(app.buttons["Run app"].exists)
      XCTAssertFalse(app.buttons["Increase Stars"].exists)
      try tap("linkedBack")
      XCTAssertTrue(app.buttons["Ask about Smart Home"].waitForExistence(timeout: 8))
      try tap("linkedForward")
      XCTAssertTrue(app.buttons["Via Apps"].waitForExistence(timeout: 8))
      XCTAssertFalse(app.buttons["Increase Stars"].exists)
      try tap("linkedBack")
      XCTAssertTrue(app.buttons["Ask about Smart Home"].waitForExistence(timeout: 8))
      try tap("Graph")
      try tap("Go to")
      try tap("Apps")
      XCTAssertTrue(app.staticTexts["Apps"].waitForExistence(timeout: 8))
      try tap("Go to")
      try tap("Night sky")
      XCTAssertTrue(app.buttons["Via Apps"].waitForExistence(timeout: 8))
      try tap("Details")
      try tap("Via Apps")
      try tap("atlas-library")
      XCTAssertTrue(app.staticTexts["Library"].waitForExistence(timeout: 8))
      try tap("linkedBack")
      XCTAssertTrue(app.buttons["Via Apps"].waitForExistence(timeout: 8))
      try tap("Run app")
      let counter = app.staticTexts["app-counter-0"]
      try tap("Increase Stars")
      try tap("Rules")
      try tap("Previous page")
      XCTAssertTrue(counter.waitForExistence(timeout: 5))
      XCTAssertEqual(counter.label, "1")
      let shot = XCTAttachment(screenshot: app.screenshot())
      shot.name = "app-player"
      shot.lifetime = .keepAlways
      add(shot)
      try tap("Done")
      try tap("Run app")
      XCTAssertTrue(counter.waitForExistence(timeout: 5))
      XCTAssertEqual(counter.label, "0")
      try tap("Done")

      // Author a separate project, then follow its shortcut and remove only
      // that shortcut. Home checks the retained source independently.
      try tap("Via Apps")
      try tap("atlas-library")
      XCTAssertTrue(app.staticTexts["Library"].waitForExistence(timeout: 8))
      try tap("New app")
      let name = app.textFields["App name"]
      XCTAssertTrue(name.waitForExistence(timeout: 8))
      let saveApp = app.buttons["Save to Library"].firstMatch
      XCTAssertTrue(saveApp.waitForExistence(timeout: 8))
      XCTAssertFalse(saveApp.isEnabled)
      name.tap()
      name.typeText("Lanterns")
      try tap("Preview")
      try tap("Increase Stars")
      XCTAssertEqual(counter.label, "1")
      try tap("Done")
      try tap("Save to Library")
      try tap("Edit app")
      XCTAssertTrue(saveApp.waitForExistence(timeout: 8))
      XCTAssertFalse(saveApp.isEnabled)
      try tap("Add line")
      try tap("Task")
      let task = app.alerts.textFields.firstMatch
      XCTAssertTrue(task.waitForExistence(timeout: 8))
      task.tap()
      task.typeText("Pack binoculars")
      app.alerts.buttons["Insert"].tap()
      let author = XCTAttachment(screenshot: app.screenshot())
      author.name = "app-author"
      author.lifetime = .keepAlways
      add(author)
      try tap("Save to Library")
      try tap("Add to Apps")
      XCTAssertTrue(app.buttons["Remove from Apps"].waitForExistence(timeout: 8))
      try tap("Go to")
      try tap("Apps")
      XCTAssertTrue(app.staticTexts["Apps"].waitForExistence(timeout: 8))
      try tap("Go to")
      try tap("Lanterns")
      XCTAssertTrue(app.buttons["Via Apps"].waitForExistence(timeout: 8))
      try tap("Run app")
      try tap("Field guide")
      XCTAssertTrue(app.switches["Pack binoculars"].firstMatch.waitForExistence(timeout: 8))
      try tap("Done")
      try tap("Remove from Apps")
      XCTAssertTrue(app.buttons["Add to Apps"].waitForExistence(timeout: 8))
      XCTAssertFalse(app.buttons["Via Apps"].exists)
      XCTAssertTrue(app.buttons["Run app"].exists)
      return
    }
    if "FIXTURE_PREVIEW" == "1" {
      try tap("Cloud.txt")
      try tap("Preview")
      let denial = app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "Allow previews")).firstMatch
      guard denial.waitForExistence(timeout: 8) else { throw NSError(domain: "No permission prompt", code: 1) }
      _ = try await step("allow-previews")
      try tap("Preview")
      let excerpt = app.staticTexts["Garden field notes"]
      let text = excerpt.waitForExistence(timeout: 8)
      XCTAssertTrue(text)
      try tap("linkedBack")
      try tap("Orbit")
      try tap("Go to")
      try tap("Apps")
      try tap("collection-toggle")
      let categories = [("Music", "Sky.wav"), ("Films", "Lake.mp4"), ("Books", "Fern.pdf"), ("Photos", "Leaf.png")]
      for (section, file) in categories {
        try tap(section)
        try tap("Browse in Library")
        XCTAssertTrue(app.buttons["Clear filter"].waitForExistence(timeout: 8))
        XCTAssertTrue(app.buttons[file].waitForExistence(timeout: 8))
        for (_, other) in categories where other != file {
          XCTAssertFalse(app.buttons[other].exists)
        }
        if section == "Music" {
          try tap("Find")
          let field = app.textFields["Search Music"]
          XCTAssertTrue(field.waitForExistence(timeout: 8))
          field.tap()
          field.typeText("Lake")
          try tap("Search")
          XCTAssertTrue(app.staticTexts["No matches"].waitForExistence(timeout: 8))
          XCTAssertFalse(app.buttons["Lake.mp4"].exists)
          try tap("linkedBack")
          XCTAssertTrue(app.buttons[file].waitForExistence(timeout: 8))

          // Preview permission alone must not unlock playback. Each open
          // below goes through the paired reader and a fresh Home check.
          try tap(file)
          let denied = app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "Allow originals")).firstMatch
          let done = app.navigationBars.buttons["Done"].firstMatch
          func closeOriginal() throws {
            guard done.waitForExistence(timeout: 8) else { throw NSError(domain: "Original reader", code: 1) }
            done.tap()
            XCTAssertTrue(done.waitForNonExistence(timeout: 8))
          }
          try tap("Open original")
          guard denied.waitForExistence(timeout: 8) else { throw NSError(domain: "Original access prompt", code: 1) }
          let refused = denied.exists
          try closeOriginal()
          _ = try await step("allow-originals")
          try tap("Open original")
          let audio = app.otherElements["Audio"].firstMatch
          let play = app.buttons["Play"].firstMatch
          let pause = app.buttons["Pause"].firstMatch
          let restart = app.buttons["Start over"].firstMatch
          func capturePlayer(_ name: String) {
            let frame = XCTAttachment(screenshot: app.screenshot())
            frame.name = name
            frame.lifetime = .keepAlways
            add(frame)
          }
          guard audio.waitForExistence(timeout: 15) else { throw NSError(domain: "AVKit audio", code: 1) }
          XCTAssertFalse(restart.exists || pause.exists)
          // When AVKit hides the transport, activating Audio starts playback.
          // Tapping it a second time can immediately pause it again.
          if play.exists { play.tap() } else { audio.tap() }
          try await Task.sleep(for: .seconds(1))
          capturePlayer("media-playing")
          try closeOriginal()
          try tap("Open original")
          // Start over appears only after a new, successful nonzero seek.
          let playing = restart.waitForExistence(timeout: 15)
          guard playing, audio.waitForExistence(timeout: 8) else {
            throw NSError(domain: "Playback position missing", code: 1)
          }
          if !play.exists && !pause.exists {
            // Reveal the transport on the artwork, away from the center
            // Play button. Never activate Audio on the resumed player.
            audio.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.25)).tap()
          }
          // AVKit can expose only a volume slider. Require Play at both
          // observations after the seek and retain the elapsed-time frames.
          let canPlay = play.waitForExistence(timeout: 2)
          capturePlayer("media-resume")
          try await Task.sleep(for: .seconds(1.5))
          capturePlayer("media-held")
          let paused = restart.exists && canPlay && play.exists && !pause.exists
          XCTAssertTrue(paused, "The resumed player must remain paused")
          _ = try await step("stop-originals")
          XCTAssertTrue(denied.waitForExistence(timeout: 18))
          XCTAssertFalse(restart.exists || play.exists || pause.exists || audio.exists)
          let cleared = denied.exists && !restart.exists && !play.exists && !pause.exists && !audio.exists
          let playback = XCTAttachment(string: "[\(refused),\(playing),\(paused),\(cleared)]")
          playback.name = "file-playback"
          playback.lifetime = .keepAlways
          add(playback)
          try closeOriginal()
          try tap("linkedBack")
          XCTAssertTrue(app.buttons[file].waitForExistence(timeout: 8))
        }
        if section != "Photos" {
          try tap("linkedBack")
          XCTAssertTrue(app.buttons["Browse in Library"].waitForExistence(timeout: 8))
          try tap("linkedBack")
        }
      }
      try tap("Leaf.png")
      try tap("Preview")
      let photo = app.images["Photo preview"]
      let image = photo.waitForExistence(timeout: 8)
      XCTAssertTrue(image)
      try tap("Details")
      XCTAssertTrue(app.buttons["Open in Files"].waitForExistence(timeout: 8))
      XCTAssertFalse(photo.exists)
      _ = try await step("at-meta")
      try tap("Preview")
      let metaImage = photo.waitForExistence(timeout: 8)
      XCTAssertTrue(metaImage)
      _ = try await step("stop-previews")
      let withdrawn = denial.waitForExistence(timeout: 16) && !photo.exists
      XCTAssertTrue(withdrawn)
      try tap("Files")
      try tap("linkedBack")
      XCTAssertTrue(app.buttons["Clear filter"].waitForExistence(timeout: 8))
      XCTAssertTrue(app.buttons["Leaf.png"].exists)
      try tap("linkedBack")
      XCTAssertTrue(app.buttons["Browse in Library"].waitForExistence(timeout: 8))
      try tap("linkedForward")
      try tap("Clear filter")
      XCTAssertTrue(app.buttons["Dewdrop"].waitForExistence(timeout: 8))
      let evidence = XCTAttachment(string: "[\(text),\(image),\(withdrawn),\(metaImage)]")
      evidence.name = "file-preview"
      evidence.lifetime = .keepAlways
      add(evidence)
      return
    }
    if repeatedHour {
      _ = try await step("hour-start")
      for title in ["Early fern", "Late fern"] {
        if title == "Late fern" {
          app.terminate()
          app.launchEnvironment["TRIAL_NOW"] = "1730622600"
          app.launch()
          XCTAssertTrue(app.buttons["Dewdrop"].waitForExistence(timeout: 12))
        }
        try tap("Calendar")
        try tap("Month")
        try tap("Today")
        try tap("New schedule")
        let time = app.descendants(matching: .any).matching(
          NSPredicate(format: "label CONTAINS %@ OR value CONTAINS %@", "1:30", "1:30")).firstMatch
        XCTAssertTrue(time.waitForExistence(timeout: 6))
        let titleField = app.textFields["Title"]
        titleField.tap()
        titleField.typeText(title + "\n")
        try tap("Save schedule")
        XCTAssertTrue(app.buttons["Today"].waitForExistence(timeout: 8))
        if !app.staticTexts[title].isHittable { app.swipeUp() }
        XCTAssertTrue(app.staticTexts[title].waitForExistence(timeout: 8))
      }
      return
    }
    func checkFileReplay() throws {
      try tap("Dewdrop")
      XCTAssertTrue(app.buttons["Edit note"].waitForExistence(timeout: 10))
      XCTAssertFalse(app.buttons["linkedForward"].exists)
      try tap("Edit note")
      let edit = app.descendants(matching: .any)["liveDraft"].firstMatch
      XCTAssertTrue(edit.waitForExistence(timeout: 5))
      // Require the typed value before backgrounding, then resolve the
      // field again after activation. Never retype a missing draft.
      func requireDraft(_ value: String, stage: String) throws {
        let field = app.descendants(matching: .any).matching(
          NSPredicate(format: "identifier == %@ AND value == %@", "liveDraft", value)).firstMatch
        guard field.waitForExistence(timeout: 5) else {
          throw NSError(domain: stage, code: 1)
        }
      }
      func prepend(_ prefix: String, to original: String) throws {
        try requireDraft(original, stage: "Loaded note")
        // The centre of the three-line editor can put the caret after
        // the text. Choose the start of the first line, then type once.
        edit.coordinate(withNormalizedOffset: CGVector(dx: 0.01, dy: 0.15)).tap()
        edit.typeText(prefix)
      }
      try prepend("Fog", to: "Silver")
      try requireDraft("FogSilver", stage: "Entered draft")
      XCUIDevice.shared.press(.home)
      app.activate()
      try requireDraft("FogSilver", stage: "Resumed draft")
      XCTAssertEqual(edit.value as? String, "FogSilver")
      try tap("Save")
      let warning = app.staticTexts.matching(
        NSPredicate(format: "label BEGINSWITH %@", "Files changed.")).firstMatch
      XCTAssertTrue(warning.waitForExistence(timeout: 10))
      XCTAssertEqual(edit.value as? String, "FogSilver")
      try tap("Cancel")
      try tap("Home options")
      try tap("Refresh")
      XCTAssertTrue(app.staticTexts["Golden"].waitForExistence(timeout: 10))
      try tap("Edit note")
      XCTAssertTrue(edit.waitForExistence(timeout: 5))
      try prepend("Forest", to: "Golden")
      try requireDraft("ForestGolden", stage: "Updated draft")
      try tap("Save")
      XCTAssertTrue(app.staticTexts["ForestGolden"].waitForExistence(timeout: 18))
      let undoEdit = app.buttons["Undo note edit"]
      let redoEdit = app.buttons["Redo note edit"]
      XCTAssertTrue(undoEdit.waitForExistence(timeout: 8))
      XCTAssertFalse(redoEdit.exists)
      try tap("Edit note")
      XCTAssertTrue(edit.waitForExistence(timeout: 5))
      XCTAssertFalse(undoEdit.exists)
      XCTAssertEqual(edit.value as? String, "ForestGolden")
      try tap("Cancel")
      try tap("Undo note edit")
      let undone = app.staticTexts["Golden"].waitForExistence(timeout: 18)
        && redoEdit.waitForExistence(timeout: 8) && !undoEdit.exists
      XCTAssertTrue(undone)
      try tap("Redo note edit")
      let redone = app.staticTexts["ForestGolden"].waitForExistence(timeout: 18)
        && undoEdit.waitForExistence(timeout: 8) && !redoEdit.exists
      XCTAssertTrue(redone)
      app.terminate()
      app.launch()
      try tap("Dewdrop")
      XCTAssertTrue(app.staticTexts["ForestGolden"].waitForExistence(timeout: 18))
      let reset = !undoEdit.exists && !redoEdit.exists
      XCTAssertTrue(reset)
      let replay = XCTAttachment(string: "[\(undone),\(redone),\(reset)]")
      replay.name = "file-replay"
      replay.lifetime = .keepAlways
      add(replay)
    }
    func checkFileAccess() async throws {
      try tap("Home options")
      try tap("Forget on this phone")
      try await pair("second")
      XCTAssertFalse(app.buttons["linkedForward"].exists)
      try tap("Dewdrop")
      try tap("Edit note")
      let edit = app.descendants(matching: .any)["liveDraft"].firstMatch
      XCTAssertTrue(edit.waitForExistence(timeout: 5))
      edit.tap()
      edit.typeText("Mist")
      let localDraft = try XCTUnwrap(edit.value as? String)
      XCTAssertTrue(localDraft.contains("Mist"))
      _ = try await step("revoke")
      try tap("Save")
      XCTAssertTrue(app.staticTexts["Access revoked"].waitForExistence(timeout: 12))
      let retained = app.staticTexts[localDraft].exists && !app.buttons["Save"].exists
      XCTAssertTrue(retained)
      try tap("Discard draft")
      XCTAssertFalse(app.buttons["Dewdrop"].exists)
      let revoked = XCTAttachment(screenshot: app.screenshot())
      revoked.name = "revoked"
      revoked.lifetime = .keepAlways
      add(revoked)
      try tap("Pair again")
      try await pair("reader")
      XCTAssertFalse(app.buttons["linkedBack"].exists)
      try tap("Dewdrop")
      XCTAssertTrue(app.staticTexts["ForestGolden"].waitForExistence(timeout: 10))
      let readOnly = ["Edit note", "File options", "Tags", "Undo note edit", "Redo note edit"]
        .allSatisfy { !app.buttons[$0].exists }
      XCTAssertTrue(readOnly)

      func checkRevoked() -> Bool {
        let hidden = app.staticTexts["Access revoked"].waitForExistence(timeout: 12)
          && !app.staticTexts["ForestGolden"].exists && !app.staticTexts["Dewdrop"].exists
          && ["Dewdrop", "linkedBack", "linkedForward", "Open in Files", "Retry connection"]
            .allSatisfy { !app.buttons[$0].exists }
        XCTAssertTrue(hidden)
        return hidden
      }
      _ = try await step("inspect")
      try tap("Details")
      let inspection = checkRevoked()
      try tap("Pair again")
      try await pair("history")
      XCTAssertFalse(app.buttons["linkedBack"].exists)
      try tap("Dewdrop")
      XCTAssertTrue(app.staticTexts["ForestGolden"].waitForExistence(timeout: 10))
      try tap("Details")
      XCTAssertTrue(app.buttons["Open in Files"].waitForExistence(timeout: 10))
      _ = try await step("revoke-history")
      try tap("linkedBack")
      let history = checkRevoked()
      let access = XCTAttachment(string: "[\(retained),\(readOnly),\(inspection),\(history)]")
      access.name = "file-access"
      access.lifetime = .keepAlways
      add(access)
    }
    if "FIXTURE_ACCESS" == "1" {
      try checkFileReplay()
      try await checkFileAccess()
      return
    }
    if "FIXTURE_REPLAY" == "1" {
      try checkFileReplay()
      return
    }
    func chooseLighting(_ choice: String) async throws {
      try tap("Home options")
      try tap("Lighting")
      try tap(choice)
      try await Task.sleep(for: .milliseconds(850))
    }
    // The Library behind the sheet shares its palette. Only count pixels
    // from the visible heading or control being checked.
    func capture(_ element: XCUIElement, as name: String) {
      XCTAssertTrue(element.isHittable)
      let image = XCTAttachment(screenshot: element.screenshot())
      image.name = name
      image.lifetime = .keepAlways
      add(image)
    }
    func captureAgenda(_ suffix: String = "") throws {
      try tap("Calendar")
      let agenda = app.buttons["Agenda"]
      XCTAssertTrue(agenda.waitForExistence(timeout: 8))
      XCTAssertTrue(agenda.isSelected)
      capture(app.staticTexts["Calendar"], as: "calendar-title" + suffix)
      capture(agenda, as: "calendar-agenda" + suffix)
    }
    func captureSmartHome(_ suffix: String) throws {
      try tap("Home options")
      try tap("Smart Home")
      let lamp = app.buttons["Turn on Study"]
      XCTAssertTrue(lamp.waitForExistence(timeout: 10))
      // Observe the resting control without ever issuing a device command.
      capture(app.staticTexts["Smart Home"], as: "smart-title" + suffix)
      capture(app.staticTexts["Study"], as: "smart-study" + suffix)
      capture(lamp, as: "smart-button" + suffix)
    }
    if calendarOnly {
      try await chooseLighting("Daylight")
      _ = try await step("calendar-view")
      try captureAgenda()
      try tap("Month")
      func days(_ value: String) -> XCUIElementQuery {
        app.buttons.matching(NSPredicate(format: "value == %@", value))
      }
      func selectedCount(_ cell: XCUIElement) throws -> Int {
        guard cell.isSelected, let value = cell.value as? String,
          let first = value.split(separator: " ").first, let count = Int(first)
        else { throw NSError(domain: "Selected calendar count missing", code: 1) }
        return count
      }
      let empty = days("0 items")
      func selectedDate() throws -> String {
        guard let day = empty.allElementsBoundByIndex.first(where: { $0.isSelected })
        else { throw NSError(domain: "Selected calendar date missing", code: 1) }
        return day.label
      }
      XCTAssertTrue(empty.firstMatch.waitForExistence(timeout: 8))
      let initial = try selectedDate()
      let pairDay = days("2 items").element
      pairDay.tap()
      let first = try selectedCount(pairDay)
      XCTAssertTrue(app.staticTexts["Prepare lanterns"].waitForExistence(timeout: 8))
      if !app.staticTexts["Light lanterns"].isHittable { app.swipeUp() }
      XCTAssertTrue(app.staticTexts["Light lanterns"].waitForExistence(timeout: 8))
      XCTAssertFalse(app.staticTexts["Collect lanterns"].exists)
      if !app.buttons["Next month"].isHittable { app.swipeDown() }
      try tap("Next month")
      let one = days("1 item").element
      one.tap()
      let second = try selectedCount(one)
      XCTAssertTrue(app.staticTexts["Collect lanterns"].waitForExistence(timeout: 8))
      XCTAssertFalse(app.staticTexts["Prepare lanterns"].exists)
      let vacant = empty.element(boundBy: 2)
      vacant.tap()
      let third = try selectedCount(vacant)
      XCTAssertTrue(app.staticTexts["No items on this day in the current agenda."].waitForExistence(timeout: 8))
      XCTAssertFalse(app.staticTexts["Collect lanterns"].exists)
      try tap("Today")
      let restored = try selectedDate() == initial
      let result = XCTAttachment(string: "[\(first),\(second),\(third),\(restored)]")
      result.name = "calendar-ui"
      result.lifetime = .keepAlways
      add(result)

      _ = try await step("skipped-start")
      try tap("Refresh Calendar")
      try tap("Activity")
      try tap("Show skipped (2)")
      XCTAssertTrue(app.buttons["Show all activity"].waitForExistence(timeout: 8))
      XCTAssertTrue(app.staticTexts["Return maps"].exists)
      XCTAssertTrue(app.staticTexts["Weekend walk"].exists)
      XCTAssertFalse(app.staticTexts["Collect lanterns"].exists)
      let skipped = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Skipped ·")).count
      let links = app.buttons.matching(NSPredicate(format: "label == %@", "View in Month")).count
      XCTAssertTrue(app.staticTexts.matching(
        NSPredicate(format: "label BEGINSWITH %@", "Next · Forest walk ·")).firstMatch.exists)
      try tap("View in Month")
      XCTAssertTrue(app.buttons["Today"].waitForExistence(timeout: 8))
      let markedDay = try XCTUnwrap(days("1 item").allElementsBoundByIndex.first { $0.isSelected })
      let selected = try selectedCount(markedDay)
      if !app.staticTexts["Forest walk"].isHittable { app.swipeUp() }
      XCTAssertTrue(app.staticTexts["Forest walk"].waitForExistence(timeout: 8))
      XCTAssertTrue(app.staticTexts["Weekly"].exists)
      XCTAssertTrue(app.staticTexts["Skip if more than a minute late"].exists)
      XCTAssertFalse(app.staticTexts["Weekend walk"].exists)
      let reviewed = XCTAttachment(string: "[\(skipped),\(links),\(selected)]")
      reviewed.name = "calendar-skipped"
      reviewed.lifetime = .keepAlways
      add(reviewed)
      try tap("Done")

      _ = try await step("due-start")
      try tap("Calendar")
      try tap("Show due (2)")
      XCTAssertTrue(app.buttons["Show all"].waitForExistence(timeout: 8))
      let dueTitles = ["Due fern", "Due moss"]
      for title in dueTitles { XCTAssertTrue(app.staticTexts[title].exists) }
      let visibleDue = app.staticTexts.matching(NSPredicate(format: "label IN %@", dueTitles)).count
      let seed = app.staticTexts.matching(NSPredicate(format: "label == %@", "Later seed"))
      let pendingInFilter = seed.count
      XCTAssertFalse(app.buttons["Edit Later seed"].exists)
      try tap("Show all")
      XCTAssertTrue(app.buttons["Show due (2)"].waitForExistence(timeout: 8))
      if !seed.firstMatch.isHittable { app.swipeUp() }
      XCTAssertTrue(seed.firstMatch.waitForExistence(timeout: 8))
      let restoredCount = seed.count
      XCTAssertEqual([visibleDue, pendingInFilter, restoredCount], [2, 0, 1])
      let due = XCTAttachment(string: "[\(visibleDue),\(pendingInFilter),\(restoredCount)]")
      due.name = "calendar-due"
      due.lifetime = .keepAlways
      add(due)

      let optIn = app.switches["Show due count in Files"].firstMatch
      func enableCount() throws {
        XCTAssertTrue(optIn.waitForExistence(timeout: 8))
        if !optIn.isHittable { app.swipeDown() }
        XCTAssertEqual(optIn.value as? String, "0")
        optIn.coordinate(withNormalizedOffset: CGVector(dx: 0.93, dy: 0.5)).tap()
        XCTAssertEqual(optIn.value as? String, "1")
        try tap("Done")
      }
      try enableCount()
      let badge = app.buttons.matching(
        NSPredicate(format: "label == %@ AND value == %@", "Calendar", "2 due")).firstMatch
      func displayedCount() throws -> Int {
        let button = app.buttons["Calendar"]
        XCTAssertTrue(button.isHittable)
        XCTAssertFalse(app.staticTexts["Later seed"].exists)
        for title in dueTitles { XCTAssertFalse(app.staticTexts[title].exists) }
        guard let value = button.value as? String, !value.isEmpty else { return 0 }
        return try XCTUnwrap(Int(value.split(separator: " ").first ?? ""))
      }
      XCTAssertTrue(app.buttons["Dewdrop"].waitForExistence(timeout: 8))
      XCTAssertTrue(badge.waitForExistence(timeout: 8))
      XCTAssertEqual(try displayedCount(), 2)
      // Leaving Files ends this opt-in without forgetting the pairing.
      try tap("Close")
      try tap("File actions")
      try tap("Connect to Home")
      XCTAssertTrue(app.buttons["Dewdrop"].waitForExistence(timeout: 8))
      XCTAssertEqual(try displayedCount(), 0)
      try tap("Calendar")
      try enableCount()
      XCTAssertTrue(badge.waitForExistence(timeout: 8))
      let filesCount = try displayedCount()
      try tap("Graph")
      XCTAssertTrue(app.buttons["Reset graph"].waitForExistence(timeout: 8))
      XCUIDevice.shared.press(.home)
      app.activate()
      XCTAssertTrue(badge.waitForExistence(timeout: 8))
      let atlasCount = try displayedCount()
      _ = try await step("count-revoke")
      XCTAssertTrue(badge.waitForNonExistence(timeout: 25))
      let afterDenial = try displayedCount()
      try tap("Files")
      XCTAssertTrue(app.buttons["Dewdrop"].waitForExistence(timeout: 8))
      _ = try await step("count-restore")
      try tap("Calendar")
      XCTAssertTrue(optIn.waitForExistence(timeout: 8))
      let reset = optIn.value as? String == "0"
      XCTAssertTrue(reset)
      XCTAssertEqual([filesCount, atlasCount, afterDenial], [2, 2, 0])
      let count = XCTAttachment(string: "[\(filesCount),\(atlasCount),\(afterDenial),\(reset)]")
      count.name = "calendar-count"
      count.lifetime = .keepAlways
      add(count)
      try tap("Done")
      _ = try await step("due-end")

      _ = try await step("series-start")
      try tap("Calendar")
      try tap("Show due (1)")
      XCTAssertTrue(app.staticTexts["Water seedlings"].waitForExistence(timeout: 8))
      XCTAssertTrue(app.staticTexts["Daily"].exists)
      try tap("Snooze 10 min")
      XCTAssertTrue(app.staticTexts["Nothing is due right now."].waitForExistence(timeout: 8))
      XCTAssertFalse(app.buttons["Snooze 10 min"].exists)
      XCTAssertFalse(app.buttons["Complete"].exists)
      try tap("Show all")
      XCTAssertFalse(app.buttons["Show due (0)"].exists)
      let original = app.staticTexts.matching(
        NSPredicate(format: "label BEGINSWITH %@", "Originally scheduled for ")).firstMatch
      XCTAssertTrue(original.waitForExistence(timeout: 8))
      let scheduled = String(original.label.dropFirst("Originally scheduled for ".count))
      XCTAssertFalse(scheduled.isEmpty)
      XCTAssertTrue(app.staticTexts["Snoozed"].exists)
      _ = try await step("series-snoozed")
      try tap("Edit Water seedlings")
      XCTAssertTrue(app.staticTexts["Changing the time replaces this snooze."].waitForExistence(timeout: 8))
      XCTAssertTrue(app.staticTexts["Changes apply to this and future occurrences."].exists)
      let title = app.textFields["Title"]
      title.tap()
      title.typeText(" today\n")
      try tap("Save changes")
      XCTAssertTrue(app.staticTexts["Water seedlings today"].waitForExistence(timeout: 8))
      XCTAssertTrue(app.staticTexts["Snoozed"].exists)
      _ = try await step("series-edited")
      try tap("Complete")
      XCTAssertTrue(original.waitForNonExistence(timeout: 8))
      XCTAssertFalse(app.staticTexts["Snoozed"].exists)
      XCTAssertTrue(app.staticTexts["Daily"].exists)
      try tap("Activity")
      XCTAssertTrue(app.staticTexts["Task · Scheduled for " + scheduled].waitForExistence(timeout: 8))
      XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Completed ·")).firstMatch.exists)
      try tap("Agenda")
      _ = try await step("retry-start")
      func submit(_ title: String) throws {
        try tap("New schedule")
        let field = app.textFields["Title"]
        XCTAssertTrue(field.waitForExistence(timeout: 8))
        field.tap()
        field.typeText(title + "\n")
        try tap("Save schedule")
        let warning = app.staticTexts["calendarNotice"]
        XCTAssertTrue(warning.waitForExistence(timeout: 14))
        XCTAssertTrue(warning.label.contains("unconfirmed"))
        XCTAssertFalse(app.buttons["Retry save"].exists)
        XCTAssertFalse(app.staticTexts[title].exists)
      }
      try submit("Pear tree")
      try tap("Refresh Calendar")
      XCTAssertTrue(app.buttons["Retry save"].waitForExistence(timeout: 8))
      _ = try await step("retry-review")
      try tap("Retry save")
      XCTAssertTrue(app.staticTexts["Pear tree"].waitForExistence(timeout: 8))
      XCTAssertFalse(app.buttons["Retry save"].exists)
      try submit("Plum tree")
      _ = try await step("retry-revoke")
      try tap("Refresh Calendar")
      let warning = app.staticTexts["calendarNotice"]
      XCTAssertTrue(warning.waitForExistence(timeout: 14))
      XCTAssertTrue(warning.label.contains("allow Calendar"))
      XCTAssertFalse(app.buttons["Retry save"].exists)
      XCTAssertFalse(optIn.exists)
      XCTAssertFalse(app.staticTexts["Pear tree"].exists)
      XCTAssertFalse(app.buttons["Show all"].exists)
      XCTAssertFalse(app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "Show due (")).firstMatch.exists)
      return
    }
    func revokedReview(timer: Bool) async throws -> [Int] {
      let name = timer ? "timer" : "light"
      let title = timer ? "Calendar" : "Smart Home"
      if !timer { try tap("Home options") }
      try tap(title)
      let denial = app.staticTexts.matching(
        NSPredicate(format: "label CONTAINS %@", "allow " + title)).firstMatch
      let forbidden = timer
        ? ["New timer", "New schedule", "Ask Gyro", "Confirm timer", "Review", "Speak", "Month"]
        : ["Ask Gyro", "Turn on Study", "Confirm Study On", "Confirm Study Off", "Review", "Speak"]
      func count() throws -> Int {
        guard denial.waitForExistence(timeout: 12) else { throw NSError(domain: "Missing denial " + name, code: 1) }
        let buttons = app.buttons.matching(NSPredicate(format: "label IN %@", forbidden)).count
        let details = app.staticTexts.matching(NSPredicate(
          format: "label IN %@", ["Study", "Turn Study on?", "Turn Study off?", "Start a timer for 1 hour?", "Start a timer for 2 hours?"])).count
        return buttons + details + app.textFields.count
      }
      let initial = try count()
      _ = try await step(timer ? "review-calendar" : "review-light")
      try tap("Refresh " + title)
      if !timer {
        XCTAssertTrue(app.buttons["Turn on Study"].waitForExistence(timeout: 8))
        XCTAssertFalse(app.staticTexts["Hall"].exists)
      }
      let words = app.textFields[timer ? "Timer request" : "Smart Home request"]
      let question = app.staticTexts[timer ? "Start a timer for 2 hours?" : "Turn Study off?"]
      let confirm = app.buttons[timer ? "Confirm timer" : "Confirm Study Off"]
      func enter(_ request: String) throws {
        try tap("Ask Gyro")
        XCTAssertTrue(words.waitForExistence(timeout: 8))
        words.tap()
        words.typeText(request + "\n")
        XCTAssertEqual(words.value as? String, request)
      }
      func interrupt() throws {
        XCUIDevice.shared.press(.home)
        app.activate()
        guard app.buttons["Ask Gyro"].waitForExistence(timeout: 12) else {
          throw NSError(domain: "Gyro did not reset after interruption " + name, code: 1)
        }
        XCTAssertFalse(words.exists)
        XCTAssertFalse(app.buttons["Review"].exists)
        XCTAssertFalse(question.exists)
        XCTAssertFalse(confirm.exists)
      }
      try enter("Fern")
      try interrupt()

      // These requests return immediately. Interrupt a usable confirmation before
      // exercising the separately held response during withdrawal below.
      try enter(timer ? "Set a two-hour timer" : "Turn off the Study light")
      try tap("Review")
      XCTAssertTrue(confirm.waitForExistence(timeout: 8))
      XCTAssertTrue(question.exists)
      XCTAssertTrue(confirm.isEnabled && confirm.isHittable)
      try interrupt()

      try enter(timer ? "Set a one-hour timer" : "Turn on the Study light")
      try tap("Review")
      _ = try await step(name + "-held")
      XCUIDevice.shared.press(.home)
      _ = try await step(name + "-revoke")
      app.activate()
      XCTAssertTrue(denial.waitForExistence(timeout: 12))
      _ = try await step(name + "-release")
      try await Task.sleep(for: .seconds(1))
      let after = try count()
      try tap("Done")
      return [initial, after]
    }
    if "FIXTURE_REVIEW" == "1" {
      let calAccess = try await revokedReview(timer: true)
      let lamps = try await revokedReview(timer: false)
      let files = app.buttons["Dewdrop"].waitForExistence(timeout: 10)
      _ = try await step("review-return")
      let access = XCTAttachment(string: "[\(calAccess[0]),\(lamps[0]),\(calAccess[1]),\(lamps[1]),\(files)]")
      access.name = "review-access"
      access.lifetime = .keepAlways
      add(access)
      return
    }
    func captureLibrary(_ name: String) {
      XCTAssertTrue(app.buttons["Dewdrop"].isHittable)
      let panel = XCTAttachment(screenshot: app.screenshot())
      panel.name = name
      panel.lifetime = .keepAlways
      add(panel)
    }
    var priorWeather = "Clear"
    func chooseWeather(_ choice: String) async throws {
      try tap("Home options")
      try tap("Weather · " + priorWeather)
      try tap(choice)
      try await Task.sleep(for: .milliseconds(1400))
      priorWeather = choice
    }
    if "FIXTURE_LIGHTING" == "1" {
      _ = try await step("lighting-calendar")
      for weather in ["Clear", "Rain", "Storm", "Snow"] {
        if weather != priorWeather { try await chooseWeather(weather) }
        for light in ["Dawn", "Daylight", "Twilight", "Evening", "Night", "Midnight"] {
          try await chooseLighting(light)
          let suffix = "-" + light + "-" + weather
          captureLibrary("lighting" + suffix)
          try captureAgenda(suffix)
          try tap("Done")
          try captureSmartHome(suffix)
          try tap("Done")
        }
      }
      return
    }
    captureLibrary("library")
    // Restore Night before the independent weather and household checks.
    for choice in ["Dawn", "Daylight", "Twilight", "Evening", "Midnight", "Local time", "Night"] {
      try await chooseLighting(choice)
      captureLibrary("lighting-" + choice)
    }
    for choice in ["Rain", "Storm", "Snow", "Clear"] {
      try await chooseWeather(choice)
      captureLibrary("weather-" + choice)
      if choice == "Snow" {
        app.terminate()
        app.launch()
        XCTAssertTrue(app.buttons["Dewdrop"].waitForExistence(timeout: 30))
      }
    }
    // Files access alone never authorizes Calendar. Exercise revocation
    // while Activity is open, then continue with the original Files grant.
    try tap("Calendar")
    let denied = app.staticTexts["calendarNotice"]
    XCTAssertTrue(denied.waitForExistence(timeout: 10))
    XCTAssertTrue(denied.label.contains("allow Calendar"))
    XCTAssertFalse(app.buttons["New schedule"].exists)
    XCTAssertFalse(app.buttons["New timer"].exists)
    XCTAssertFalse(app.buttons["Ask Gyro"].exists)
    _ = try await step("calendar")
    try tap("Refresh Calendar")
    let task = app.staticTexts["Water herbs"]
    XCTAssertTrue(task.waitForExistence(timeout: 10))
    XCTAssertTrue(app.buttons["Snooze 10 min"].exists)
    let calendar = XCTAttachment(screenshot: app.screenshot())
    calendar.name = "calendar"
    calendar.lifetime = .keepAlways
    add(calendar)
    try tap("Month")
    let marked = app.buttons.matching(NSPredicate(format: "value == %@", "1 item"))
    let emptyDay = app.staticTexts["No items on this day in the current agenda."]
    XCTAssertTrue(marked.firstMatch.waitForExistence(timeout: 8))
    let initialCount = marked.count
    XCTAssertEqual(initialCount, 1)
    let month = XCTAttachment(screenshot: app.screenshot())
    month.name = "calendar-month"
    month.lifetime = .keepAlways
    add(month)
    try tap("Next month")
    XCTAssertTrue(emptyDay.waitForExistence(timeout: 8))
    XCTAssertFalse(task.exists)
    let nextCount = marked.count
    XCTAssertEqual(nextCount, 0)
    try tap("Today")
    XCTAssertTrue(marked.firstMatch.waitForExistence(timeout: 8))
    XCTAssertTrue(marked.firstMatch.isSelected)
    let restoredCount = marked.count
    XCTAssertEqual(restoredCount, 1)
    marked.firstMatch.tap()
    XCTAssertTrue(task.waitForExistence(timeout: 8))
    let counts = XCTAttachment(string: "[\(initialCount),\(nextCount),\(restoredCount)]")
    counts.name = "calendar-counts"
    counts.lifetime = .keepAlways
    add(counts)
    try tap("Complete")
    XCTAssertTrue(emptyDay.waitForExistence(timeout: 8))
    XCTAssertFalse(marked.firstMatch.exists)
    try tap("Agenda")
    XCTAssertTrue(app.staticTexts["No upcoming schedules."].waitForExistence(timeout: 10))
    try tap("New schedule")
    let scheduleTitle = app.textFields["Title"]
    XCTAssertTrue(scheduleTitle.waitForExistence(timeout: 8))
    scheduleTitle.tap()
    scheduleTitle.typeText("Prune roses\n")
    try tap("Save schedule")
    let reminder = app.staticTexts["Prune roses"]
    XCTAssertTrue(reminder.waitForExistence(timeout: 8))
    try tap("Edit Prune roses")
    XCTAssertTrue(scheduleTitle.waitForExistence(timeout: 8))
    XCTAssertEqual(scheduleTitle.value as? String, "Prune roses")
    XCTAssertFalse(app.buttons["Task"].exists)
    scheduleTitle.tap()
    scheduleTitle.typeText(" today\n")
    try tap("Save changes")
    XCTAssertTrue(app.staticTexts["Prune roses today"].waitForExistence(timeout: 8))
    XCTAssertFalse(reminder.exists)
    try tap("Cancel Prune roses today")
    try tap("Cancel schedule")
    XCTAssertTrue(app.staticTexts["No upcoming schedules."].waitForExistence(timeout: 10))
    try tap("Ask Gyro")
    let timerWords = app.textFields["Timer request"]
    XCTAssertTrue(timerWords.waitForExistence(timeout: 8))
    XCTAssertTrue(app.buttons["Speak"].exists)
    timerWords.tap()
    timerWords.typeText("Gyro, set a one-hour timer\n")
    try tap("Review")
    XCTAssertTrue(app.staticTexts["Start a timer for 1 hour?"].waitForExistence(timeout: 10))
    let countdown = app.staticTexts["timerCountdown"].firstMatch
    XCTAssertFalse(countdown.exists)
    _ = try await step("timer-preview")
    try tap("Confirm timer")
    XCTAssertTrue(app.staticTexts["1-hour timer"].waitForExistence(timeout: 10))
    XCTAssertTrue(countdown.waitForExistence(timeout: 5))
    XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Timer · ")).firstMatch.exists)
    XCTAssertFalse(app.buttons["Edit 1-hour timer"].exists)
    let timer = XCTAttachment(screenshot: app.screenshot())
    timer.name = "timer"
    timer.lifetime = .keepAlways
    add(timer)
    try tap("Stop 1-hour timer")
    XCTAssertTrue(app.staticTexts["No upcoming schedules."].waitForExistence(timeout: 10))
    XCTAssertFalse(countdown.exists)
    // A short timer also checks delivery while the sheet stays open.
    try tap("New timer")
    try tap("Seconds")
    try tap("Start timer")
    XCTAssertTrue(app.staticTexts["1-second timer"].waitForExistence(timeout: 10))
    XCTAssertTrue(app.buttons["Dismiss"].waitForExistence(timeout: 20))
    XCTAssertFalse(countdown.exists)
    XCTAssertFalse(app.buttons["Stop 1-second timer"].exists)
    try tap("Dismiss")
    XCTAssertTrue(app.staticTexts["No upcoming schedules."].waitForExistence(timeout: 10))
    try tap("Activity")
    let completed = app.staticTexts.matching(
      NSPredicate(format: "label BEGINSWITH %@", "Completed ·")).firstMatch
    XCTAssertTrue(completed.waitForExistence(timeout: 8))
    XCTAssertTrue(task.exists)
    XCTAssertTrue(app.staticTexts["Prune roses today"].exists)
    XCTAssertTrue(app.staticTexts["1-hour timer"].exists)
    _ = try await step("unshare")
    try tap("Refresh Calendar")
    XCTAssertTrue(denied.waitForExistence(timeout: 10))
    XCTAssertTrue(denied.label.contains("allow Calendar"))
    XCTAssertFalse(task.exists)
    XCTAssertFalse(completed.exists)
    XCTAssertFalse(app.staticTexts["1-hour timer"].exists)
    XCTAssertFalse(app.buttons["New schedule"].exists)
    XCTAssertFalse(app.buttons["New timer"].exists)
    XCTAssertFalse(app.buttons["Ask Gyro"].exists)
    try tap("Done")
    XCTAssertTrue(app.buttons["Dewdrop"].waitForExistence(timeout: 8))
    // Appliance access is independent of both Files and Calendar. A target
    // draft is only a local preview until the user presses Set.
    try tap("Home options")
    try tap("Smart Home")
    let privateControls = app.staticTexts.matching(
      NSPredicate(format: "label CONTAINS %@", "allow Smart Home")).firstMatch
    XCTAssertTrue(privateControls.waitForExistence(timeout: 10))
    let study = app.staticTexts["Study"]
    let den = app.staticTexts["Den"]
    let hall = app.staticTexts["Hall"]
    XCTAssertFalse(study.exists)
    XCTAssertFalse(den.exists)
    XCTAssertFalse(hall.exists)
    XCTAssertFalse(app.buttons["Ask Gyro"].exists)
    _ = try await step("appliances")
    try tap("Refresh Smart Home")
    XCTAssertTrue(hall.waitForExistence(timeout: 10))
    XCTAssertTrue(study.exists)
    XCTAssertFalse(app.staticTexts["Private"].exists)
    XCTAssertFalse(app.buttons["Turn on Private"].exists)
    XCTAssertTrue(app.staticTexts["Target 68°F"].exists)
    // Leaving the app must discard an unconfirmed target. On resume the
    // phone reads a fresh grant instead of resubmitting a pending change.
    try tap("Raise Hall")
    XCTAssertTrue(app.buttons["Set 69°F"].waitForExistence(timeout: 5))
    XCUIDevice.shared.press(.home)
    app.activate()
    XCTAssertTrue(app.buttons["Set 68°F"].waitForExistence(timeout: 10))
    XCTAssertFalse(app.buttons["Set 69°F"].exists)
    XCTAssertTrue(app.buttons["Turn on Study"].isEnabled)
    try tap("Ask Gyro")
    let words = app.textFields["Smart Home request"]
    XCTAssertTrue(words.waitForExistence(timeout: 8))
    words.tap()
    words.typeText("Gyro, turn on the Study light\n")
    try tap("Review")
    XCTAssertTrue(app.staticTexts["Turn Study on?"].waitForExistence(timeout: 10))
    XCTAssertTrue(app.staticTexts["Currently Off"].exists)
    XCTAssertFalse(app.buttons["Turn off Study"].exists)
    _ = try await step("light-preview")
    try tap("Confirm Study On")
    XCTAssertTrue(app.buttons["Turn off Study"].waitForExistence(timeout: 10))
    XCTAssertEqual(app.staticTexts["applianceNotice"].label, "Light verified on.")
    // Typed review exercises the same grant-checked path as a transcript.
    // Never request microphone or speech permission in this test.
    try tap("Ask Gyro")
    XCTAssertTrue(words.waitForExistence(timeout: 8))
    XCTAssertTrue(app.buttons["Speak"].exists)
    words.tap()
    words.typeText("Gyro, set the temperature to 70 degrees\n")
    try tap("Review")
    XCTAssertTrue(app.staticTexts["Set Hall to 70°F?"].waitForExistence(timeout: 10))
    XCTAssertTrue(app.staticTexts["Target 68°F"].exists)
    XCTAssertFalse(app.staticTexts["Target 70°F"].exists)
    _ = try await step("preview")
    let smartHome = XCTAttachment(screenshot: app.screenshot())
    smartHome.name = "appliances"
    smartHome.lifetime = .keepAlways
    add(smartHome)
    try tap("Confirm Hall 70°F")
    XCTAssertTrue(app.staticTexts["Target 70°F"].waitForExistence(timeout: 10))
    XCTAssertEqual(app.staticTexts["applianceNotice"].label, "Target verified at 70°F.")
    // Den fails once. The fixture also checks the exact write sequence so
    // retrying the already-successful Study would fail the test.
    XCTAssertTrue(app.buttons["Turn on Den"].waitForExistence(timeout: 10))
    for name in ["Study", "Den"] {
      let toggle = app.switches["Include " + name + " in Evening"].firstMatch
      XCTAssertTrue(toggle.waitForExistence(timeout: 5))
      if !toggle.isHittable { app.swipeUp() }
      toggle.coordinate(withNormalizedOffset: CGVector(dx: 0.93, dy: 0.5)).tap()
    }
    let run = app.buttons["Run Evening (2)"]
    if !run.isHittable { app.swipeUp() }
    try tap("Run Evening (2)")
    let retry = app.buttons["Retry failed lights"]
    if !retry.waitForExistence(timeout: 3) || !retry.isHittable { app.swipeUp() }
    XCTAssertTrue(retry.waitForExistence(timeout: 10))
    XCTAssertTrue(app.buttons["Turn off Study"].exists)
    XCTAssertTrue(app.buttons["Turn on Den"].exists)
    try tap("Retry failed lights")
    XCTAssertTrue(app.buttons["Turn off Den"].waitForExistence(timeout: 10))
    XCTAssertFalse(retry.exists)
    if !app.staticTexts["applianceNotice"].isHittable { app.swipeDown() }
    XCTAssertEqual(app.staticTexts["applianceNotice"].label, "1 verified. 0 unconfirmed.")
    _ = try await step("expire")
    try tap("Refresh Smart Home")
    XCTAssertTrue(privateControls.waitForExistence(timeout: 10))
    XCTAssertFalse(study.exists)
    XCTAssertFalse(den.exists)
    XCTAssertFalse(hall.exists)
    XCTAssertFalse(app.buttons["Ask Gyro"].exists)
    XCTAssertFalse(app.buttons["Turn off Den"].exists)
    _ = try await step("regrant")
    try tap("Refresh Smart Home")
    XCTAssertTrue(app.staticTexts["Target 70°F"].waitForExistence(timeout: 10))
    XCTAssertTrue(app.buttons["Turn off Den"].exists)
    XCTAssertTrue(app.buttons["Turn off Study"].exists)
    _ = try await step("unplug")
    try tap("Refresh Smart Home")
    XCTAssertTrue(privateControls.waitForExistence(timeout: 10))
    XCTAssertFalse(study.exists)
    XCTAssertFalse(den.exists)
    XCTAssertFalse(hall.exists)
    XCTAssertFalse(app.buttons["Ask Gyro"].exists)
    XCTAssertFalse(app.staticTexts["Target 70°F"].exists)
    XCTAssertFalse(app.buttons["Turn off Study"].exists)
    try tap("Done")
    XCTAssertTrue(app.buttons["Dewdrop"].waitForExistence(timeout: 8))
    // Following a connection, even through Details, preserves the group.
    try tap("Observatory")
    try tap("Graph")
    try tap("Next group")
    try tap("Trail 7")
    try tap("Details")
    let parent = app.buttons["Browse Observatory in Atlas"]
    XCTAssertTrue(parent.waitForExistence(timeout: 10))
    XCTAssertTrue(app.buttons["Browse Library in Atlas"].exists)
    XCTAssertTrue(app.descendants(matching: .any)["atlas-Created"].exists)
    let noteMeta = XCTAttachment(screenshot: app.screenshot())
    noteMeta.name = "atlas-detail"
    noteMeta.lifetime = .keepAlways
    add(noteMeta)
    parent.tap()
    XCTAssertTrue(app.buttons["Trail 1"].waitForExistence(timeout: 10))
    try tap("Details")
    let contents = app.descendants(matching: .any)["atlas-Contents"]
    XCTAssertTrue(contents.waitForExistence(timeout: 10))
    XCTAssertEqual(contents.value as? String, "98")
    try tap("linkedBack")
    XCTAssertTrue(parent.waitForExistence(timeout: 10))
    XCTAssertTrue(app.staticTexts["Trail 7"].exists)
    try tap("Open in Files")
    try tap("#mist")
    try tap("Graph")
    XCTAssertFalse(app.buttons["Next"].exists)
    try tap("Jump to group")
    try tap("Last group")
    // Each boundary crossing can require an owner read. Don't send the
    // next gesture to a disabled pager while that read is still pending.
    func awaitGroup(_ name: String) throws {
      guard app.buttons[name].waitForExistence(timeout: 30) else {
        throw NSError(domain: "Atlas group did not contain " + name, code: 1)
      }
    }
    try awaitGroup("Wind 98")
    try tap("Previous group")
    try awaitGroup("Wind 96")
    try tap("Next group")
    try awaitGroup("Wind 98")
    try tap("linkedBack")
    try tap("linkedForward")
    try awaitGroup("Wind 98")
    XCTAssertFalse(app.buttons["linkedForward"].exists)
    // Resolve the containing folder from the second owner page. Back
    // returns to those same search hits without losing their graph group.
    try tap("Files")
    let hit = app.buttons["Wind 98"]
    XCTAssertTrue(hit.waitForExistence(timeout: 10))
    XCTAssertEqual(hit.value as? String, "Library › Observatory")
    let searchResults = XCTAttachment(screenshot: app.screenshot())
    searchResults.name = "search-folders"
    searchResults.lifetime = .keepAlways
    add(searchResults)
    try tap("Folders for Wind 98")
    try tap("Observatory")
    XCTAssertTrue(app.buttons["Trail 1"].waitForExistence(timeout: 10))
    XCTAssertFalse(app.buttons["Folders for Wind 98"].exists)
    try tap("linkedBack")
    XCTAssertTrue(hit.waitForExistence(timeout: 10))
    XCTAssertEqual(hit.value as? String, "Library › Observatory")
    try tap("Graph")
    XCTAssertTrue(app.buttons["Wind 98"].waitForExistence(timeout: 10))
    try tap("linkedBack")
    try tap("linkedBack")
    XCTAssertTrue(app.buttons["Open in Files"].waitForExistence(timeout: 10))
    try tap("linkedBack")
    XCTAssertTrue(app.buttons["Previous group"].waitForExistence(timeout: 10))
    XCTAssertTrue(app.buttons["Trail 7"].exists)
    try tap("linkedBack")
    XCTAssertTrue(app.buttons["Dewdrop"].waitForExistence(timeout: 10))
    XCTAssertTrue(app.buttons["linkedForward"].exists)
    try checkFileReplay()
    let image = XCTAttachment(screenshot: app.screenshot())
    image.name = "persist"
    image.lifetime = .keepAlways
    add(image)
    try tap("Graph")
    try tap("Details")
    try tap("Open in Files")
    try tap("File options")
    try tap("Move")
    try tap("Observatory")
    try tap("Move here")
    try tap("Details")
    XCTAssertTrue(app.buttons["Browse Observatory in Atlas"].waitForExistence(timeout: 8))
    try tap("Open in Files")
    try tap("File options")
    try tap("Move")
    try tap("Move here")
    try tap("File options")
    try tap("Move to Trash")
    try tap("Confirm trash")
    XCTAssertTrue(app.staticTexts["Library"].waitForExistence(timeout: 6))
    try tap("Home options")
    try tap("Trash")
    try tap("Restore")
    XCTAssertTrue(app.staticTexts["ForestGolden"].waitForExistence(timeout: 18))
    XCTAssertTrue(app.buttons["Undo restore"].exists)
    try tap("Tags")
    let tags = app.descendants(matching: .any)["liveDraft"].firstMatch
    XCTAssertTrue(tags.waitForExistence(timeout: 5))
    tags.tap()
    tags.typeText("Dawn")
    try tap("Save")
    XCTAssertTrue(app.buttons["Undo tag change"].waitForExistence(timeout: 10))
    try tap("#dawn")
    try tap("Graph")
    XCTAssertTrue(app.buttons["Dewdrop"].waitForExistence(timeout: 7))
    let match = app.buttons.matching(
      NSPredicate(format: "identifier BEGINSWITH %@ AND label == %@", "pearl-", "Dewdrop")
    ).firstMatch
    XCTAssertTrue(match.waitForExistence(timeout: 5))
    let start = match.frame.midY
    try tap("2D")
    XCTAssertTrue(app.buttons["2D"].isSelected)
    try tap("Zoom in")
    let deadline = Date().addingTimeInterval(4)
    while Date() < deadline && match.frame.midY >= start - 8 {
      try await Task.sleep(for: .milliseconds(100))
    }
    let zoom = XCTAttachment(screenshot: app.screenshot())
    zoom.name = "zoom"
    zoom.lifetime = .keepAlways
    add(zoom)
    XCTAssertLessThan(match.frame.midY, start - 8)
    try tap("Reset graph")
    try tap("3D")
    XCTAssertTrue(app.buttons["3D"].isSelected)
    XCTAssertEqual(match.frame.midY, start, accuracy: 2)
    XCTAssertLessThan(match.frame.height, app.frame.height / 8)
    XCTAssertTrue(match.isHittable)
    let graph = XCTAttachment(screenshot: app.screenshot())
    graph.name = "tags"
    graph.lifetime = .keepAlways
    add(graph)
    match.tap()
    try tap("Details")
    XCTAssertTrue(app.buttons["Browse Library in Atlas"].waitForExistence(timeout: 10))
    try tap("Open in Files")
    XCTAssertTrue(app.buttons["Edit note"].waitForExistence(timeout: 10))
    try tap("linkedBack")
    XCTAssertTrue(app.buttons["Open in Files"].waitForExistence(timeout: 10))
    try tap("linkedBack")
    XCTAssertTrue(app.staticTexts["#dawn"].waitForExistence(timeout: 10))
    XCTAssertTrue(match.waitForExistence(timeout: 8))
    try tap("Home options")
    try tap("Lighting")
    try tap("Dawn")
    try tap("Files")
    XCTAssertTrue(app.buttons["Clear"].waitForExistence(timeout: 10))
    let sunrise = XCTAttachment(screenshot: app.screenshot())
    sunrise.name = "dawn"
    sunrise.lifetime = .keepAlways
    add(sunrise)
    // An offline attempt must not consume Forward or cache a private page.
    _ = try await step("pause")
    try tap("linkedForward")
    XCTAssertTrue(app.buttons["Retry connection"].waitForExistence(timeout: 20))
    let offline = XCTAttachment(screenshot: app.screenshot())
    offline.name = "offline"
    offline.lifetime = .keepAlways
    add(offline)
    _ = try await step("resume")
    try tap("Retry connection")
    XCTAssertTrue(app.buttons["Clear"].waitForExistence(timeout: 10))
    XCTAssertTrue(app.buttons["Dewdrop"].exists)
    try tap("linkedForward")
    XCTAssertTrue(app.buttons["Open in Files"].waitForExistence(timeout: 10))
    XCTAssertTrue(app.buttons["Browse Library in Atlas"].exists)
    try tap("Open in Files")
    XCTAssertTrue(app.buttons["Edit note"].waitForExistence(timeout: 10))
    XCTAssertFalse(app.buttons["Undo tag change"].exists)
    try await checkFileAccess()
  }
}
