import XCTest

final class NavigationTests: XCTestCase {
  @MainActor func testVisitWait() {
    let app = XCUIApplication()
    app.launchArguments = ["--visit-wait"]
    app.launch()
    app.buttons["Review test invitation"].tap()
    XCTAssertTrue(app.buttons["Add a relay pass…"].waitForExistence(timeout: 6))
    let listen = app.buttons["Listen for five minutes"]
    if !listen.isHittable { app.swipeUp() }
    listen.tap()
    let stop = app.buttons["Stop"]
    XCTAssertTrue(stop.waitForExistence(timeout: 6))
    XCTAssertFalse(app.webViews.firstMatch.exists)
    stop.tap()
    XCTAssertTrue(stop.waitForNonExistence(timeout: 6))
    app.buttons["Review test invitation"].tap()
    app.buttons["Open visit"].tap()
    XCTAssertTrue(app.webViews.buttons["Wait for invitation"].waitForExistence(timeout: 10))
    app.buttons["Close"].tap()
    XCTAssertTrue(app.buttons["Review test invitation"].waitForExistence(timeout: 5))
  }

  @MainActor func testPreview() {
    let app = XCUIApplication()
    app.launchArguments = ["--preview"]
    app.launch()
    app.buttons["Preview"].tap()
    let excerpt = app.staticTexts["Private excerpt"]
    XCTAssertTrue(excerpt.waitForExistence(timeout: 5))
    XCTAssertTrue(app.staticTexts["Excerpt"].exists)
    XCTAssertTrue(excerpt.waitForNonExistence(timeout: 15))
    let denial = app.staticTexts.matching(NSPredicate(format:"label CONTAINS %@", "Allow previews"))
    XCTAssertTrue(denial.firstMatch.waitForExistence(timeout: 2))
    XCTAssertTrue(app.buttons["Preview"].exists)
  }
  @MainActor func testRevokedNoteCopy() {
    let app = XCUIApplication()
    app.launchArguments = ["--note-copy","--note-revoked"]
    app.launch()
    app.buttons["Read note"].tap()
    app.buttons["Save a copy"].tap()
    XCTAssertTrue(app.alerts["Couldn’t verify this note"].waitForExistence(timeout: 8))
  }
  @MainActor func testNoteCopy() {
    let app = XCUIApplication()
    app.launchArguments = ["--note-copy"]
    app.launch()
    app.buttons["Read note"].tap()
    let save = app.buttons["Save a copy"]
    XCTAssertTrue(save.waitForExistence(timeout: 6))
    save.tap()
    // The Files picker can reopen inside a folder with a Back arrow in
    // place of Cancel. No personal account or file is needed for this check.
    XCTAssertTrue(app.buttons["Save"].firstMatch.waitForExistence(timeout: 10))
    app.swipeDown(velocity: .fast)
    let done = app.buttons["Done"].firstMatch
    XCTAssertTrue(done.waitForExistence(timeout: 5))
    done.tap()
    XCTAssertTrue(app.buttons["Read note"].waitForExistence(timeout: 4))
  }

  // A successful response can still show a pending timer if Home's clock
  // trails the phone. Read it again before the next 15-second poll.
  @MainActor func testPendingDeadline() { checkDeadlineRead("--pending") }

  @MainActor func testManualRefreshTimeoutCrossesDeadline() { checkDeadlineRead("--manual-refresh") }

  @MainActor private func checkDeadlineRead(_ mode: String) {
    let manual = mode == "--manual-refresh"
    let timeout: TimeInterval = manual ? 12 : 8
    continueAfterFailure = false
    for outcome in ["--due", "--denied"] {
      let app = XCUIApplication()
      app.launchArguments = ["--deadline", mode, outcome]
      app.launch()
      defer { app.terminate() }
      XCTAssertTrue(app.staticTexts["timerCountdown"].waitForExistence(timeout: 5))
      if manual { app.buttons["Refresh Calendar"].tap() }
      if outcome == "--due" {
        XCTAssertTrue(app.buttons["Dismiss"].waitForExistence(timeout: timeout))
        XCTAssertTrue(app.buttons["Show due (1)"].exists)
      } else {
        let notice = app.staticTexts["calendarNotice"]
        XCTAssertTrue(notice.waitForExistence(timeout: timeout))
        XCTAssertTrue(notice.label.contains("allow Calendar"))
        XCTAssertFalse(app.staticTexts["Garden timer"].exists)
        XCTAssertFalse(app.buttons["Dismiss"].exists)
      }
      XCTAssertFalse(app.staticTexts["timerCountdown"].exists)
    }
  }

  private enum Replacement { case review, refresh, resume, staleStop }

  @MainActor func testReviewInterruptsRetryAfterResume() {
    checkHeldDeadline(.review, interruptRetry: true)
  }

  @MainActor func testRefreshInterruptsRetryAfterResume() {
    checkHeldDeadline(.refresh, interruptRetry: true)
  }

  @MainActor func testReviewReplacesDeadlineRead() { checkHeldDeadline(.review) }

  @MainActor func testRefreshReplacesDeadlineRead() { checkHeldDeadline(.refresh) }

  @MainActor func testResumeReplacesDeadlineRead() { checkHeldDeadline(.resume) }

  @MainActor func testRejectedStopReplacesDeadlineRead() { checkHeldDeadline(.staleStop) }

  @MainActor private func checkHeldDeadline(_ action: Replacement, interruptRetry: Bool = false) {
    continueAfterFailure = false
    let outcomes = interruptRetry ? ["--twice", "--due", "--denied"] :
      action == .review ? ["--due", "--denied", "--cancel-pending"] : ["--due", "--denied"]
    for outcome in outcomes {
      let app = XCUIApplication()
      app.launchArguments = ["--deadline", "--held-deadline", outcome]
      if interruptRetry { app.launchArguments.append("--resume-retry") }
      else if action == .refresh { app.launchArguments.append("--replace-refresh") }
      else if action == .staleStop { app.launchArguments.append("--stale-stop") }
      app.launch()
      defer { app.terminate() }
      if interruptRetry {
        XCTAssertTrue(app.staticTexts["No upcoming schedules."].waitForExistence(timeout: 5))
        XCUIDevice.shared.press(.home)
        app.activate()
      }
      XCTAssertTrue(app.staticTexts["timerCountdown"].waitForExistence(timeout: 5))
      // Wait for the two-second timer's automatic read or its one-second retry.
      Thread.sleep(forTimeInterval: interruptRetry ? 4.2 : 3.2)
      switch action {
      case .review:
        app.buttons["Ask Gyro"].tap()
        let field = app.textFields.firstMatch
        field.tap()
        field.typeText("Set a one hour timer\n")
        app.buttons["Review"].tap()
        if outcome == "--cancel-pending" {
          app.buttons["Cancel"].tap()
        } else if outcome == "--due" {
          XCTAssertTrue(app.buttons["Confirm timer"].waitForExistence(timeout: 3))
          app.buttons["Cancel"].tap()
        }
      case .refresh:
        app.buttons["Refresh Calendar"].tap()
      case .staleStop:
        app.buttons["Stop Garden timer"].tap()
        if outcome == "--denied" {
          XCTAssertTrue(app.staticTexts["Garden timer"].waitForNonExistence(timeout: 3))
        }
      case .resume:
        XCUIDevice.shared.press(.home)
        app.activate()
      }
      if outcome != "--denied" && outcome != "--twice" {
        XCTAssertTrue(app.buttons["Show due (1)"].waitForExistence(timeout: 3))
        XCTAssertTrue(app.buttons["Dismiss"].exists)
      } else {
        let notice = app.staticTexts["calendarNotice"]
        XCTAssertTrue(notice.waitForExistence(timeout: 3))
        XCTAssertTrue(notice.label.contains(outcome == "--denied" ? "allow Calendar" : "unavailable"))
        XCTAssertFalse(app.staticTexts["Garden timer"].exists)
      }
      XCTAssertFalse(app.buttons["Confirm timer"].exists)
      XCTAssertFalse(app.staticTexts["timerCountdown"].exists)
    }
  }

  @MainActor func testPollTimeoutCrossesDeadline() {
    continueAfterFailure = false
    let app = XCUIApplication()
    app.launchArguments = ["--deadline", "--crossed-poll"]
    app.launch()
    defer { app.terminate() }
    XCTAssertTrue(app.staticTexts["timerCountdown"].waitForExistence(timeout: 5))
    XCTAssertTrue(app.buttons["Dismiss"].waitForExistence(timeout: 25))
    XCTAssertFalse(app.staticTexts["timerCountdown"].exists)
    XCTAssertTrue(app.buttons["Show due (1)"].exists)
  }

  @MainActor func testDeadlineTimeoutCrossesReminder() {
    continueAfterFailure = false
    let app = XCUIApplication()
    app.launchArguments = ["--deadline", "--second-reminder"]
    app.launch()
    defer { app.terminate() }
    XCTAssertTrue(app.staticTexts["timerCountdown"].waitForExistence(timeout: 5))
    // The first timer's retry window has closed, but the reminder became
    // due during that request. A single fresh list should resolve both.
    XCTAssertTrue(app.buttons["Show due (2)"].waitForExistence(timeout: 26))
    XCTAssertTrue(app.staticTexts["Water fern"].exists)
    XCTAssertFalse(app.staticTexts["timerCountdown"].exists)
  }

  @MainActor func testCalendarDeadlineRecovery() {
    continueAfterFailure = false
    for outcome in ["--due", "--removed", "--denied", "--twice"] {
      let app = XCUIApplication()
      app.launchArguments = ["--deadline", outcome]
      app.launch()
      defer { app.terminate() }
      let countdown = app.staticTexts["timerCountdown"]
      XCTAssertTrue(countdown.waitForExistence(timeout: 5))
      if outcome == "--due" {
        XCTAssertTrue(app.buttons["Dismiss"].waitForExistence(timeout: 7))
        XCTAssertTrue(app.staticTexts["Garden timer"].exists)
      } else {
        if outcome == "--removed" {
          XCTAssertTrue(app.staticTexts["No upcoming schedules."].waitForExistence(timeout: 7))
        } else {
          let notice = app.staticTexts["calendarNotice"]
          XCTAssertTrue(notice.waitForExistence(timeout: 7))
          XCTAssertTrue(notice.label.contains(outcome == "--denied" ? "allow Calendar" : "unavailable"))
        }
        XCTAssertFalse(app.staticTexts["Garden timer"].exists)
        XCTAssertFalse(app.buttons["Dismiss"].exists)
      }
      XCTAssertFalse(countdown.exists)
    }
  }

  @MainActor func testSnoozeAcrossMonth() throws {
    continueAfterFailure = false
    let app = XCUIApplication()
    app.launchArguments = ["--month-end"]
    app.launch()
    defer { app.terminate() }
    let delivery = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Timer · ")).firstMatch
    XCTAssertTrue(delivery.waitForExistence(timeout: 8))
    let first = delivery.label
    XCTAssertFalse(app.staticTexts["timerCountdown"].exists)
    app.buttons["Month"].tap()
    let day = app.buttons.matching(NSPredicate(format: "value == %@", "1 item")).element
    XCTAssertTrue(day.waitForExistence(timeout: 8))
    let priorDate = day.label
    day.tap()
    let snooze = app.buttons["Snooze 10 min"]
    if !snooze.isHittable { app.swipeUp() }
    snooze.tap()
    XCTAssertTrue(app.staticTexts["Snoozed"].waitForExistence(timeout: 8))
    XCTAssertFalse(snooze.exists)
    XCTAssertTrue(app.staticTexts["timerCountdown"].exists)
    XCTAssertNotEqual(delivery.label, first)
    app.swipeDown()
    XCTAssertTrue(day.isSelected)
    XCTAssertNotEqual(day.label, priorDate)
  }

  @MainActor func testHeldCalendarRefresh() { checkHeldRefresh(smart: false) }

  @MainActor func testCalendarDenialAfterRefresh() {
    checkHeldRefresh(smart: false, lateDenial: true)
  }

  @MainActor func testCalendarDenialAfterTimerReview() {
    continueAfterFailure = false
    let app = XCUIApplication()
    app.launchArguments = ["--late-access"]
    app.launch()
    defer { app.terminate() }
    let ask = app.buttons["Ask Gyro"]
    XCTAssertTrue(ask.waitForExistence(timeout: 8))
    ask.tap()
    let field = app.textFields.firstMatch
    field.tap()
    field.typeText("Set a one hour timer\n")
    app.buttons["Review"].tap()
    let notice = app.staticTexts["calendarNotice"]
    XCTAssertTrue(notice.waitForExistence(timeout: 21))
    XCTAssertTrue(notice.label.contains("allow Calendar"))
    XCTAssertFalse(app.buttons["Confirm timer"].exists)
    XCTAssertFalse(app.staticTexts["Calendar secret"].exists)
    XCTAssertFalse(ask.exists)
  }

  @MainActor func testHeldSmartHomeRefresh() { checkHeldRefresh(smart: true) }

  @MainActor func testManualTemperature() {
    continueAfterFailure = false
    let app = XCUIApplication()
    app.launchArguments = ["--smart", "--manual-temperature", "-AppleLocale", "en_US"]
    app.launch()
    defer { app.terminate() }
    let enter = app.buttons["Enter target for Hall"]
    XCTAssertTrue(enter.waitForExistence(timeout: 8))
    app.buttons["Raise Hall"].tap()
    XCTAssertTrue(app.buttons["Set 65.01°F"].exists)
    enter.tap()
    let field = app.textFields.firstMatch
    field.tap()
    field.typeText("69.536\n")
    XCTAssertFalse(app.buttons["Set target"].isEnabled)
    app.buttons["Cancel"].tap()
    XCTAssertTrue(app.buttons["Set 65.01°F"].exists)
    enter.tap()
    field.tap()
    field.typeText("68\n")
    XCTAssertTrue(app.buttons["Set 68°F"].isEnabled)
    app.buttons["Refresh Smart Home"].tap()
    XCTAssertTrue(enter.waitForExistence(timeout: 5))
    XCTAssertFalse(app.buttons["Set 68°F"].exists)
    XCTAssertFalse(app.buttons["Set 65°F"].isEnabled)
    enter.tap()
    field.tap()
    field.typeText("69,5\n")
    let set = app.buttons["Set 69.5°F"]
    XCTAssertTrue(set.isEnabled)
    XCTAssertFalse(app.staticTexts["applianceNotice"].exists)
    set.tap()
    XCTAssertTrue(app.staticTexts["Target verified at 69.5°F."].waitForExistence(timeout: 5))
    XCTAssertFalse(field.exists)
    XCTAssertFalse(set.isEnabled)
  }

  @MainActor func testSmartHomeDenialAfterRefresh() {
    checkHeldRefresh(smart: true, lateDenial: true)
  }

  // A light changing state while the manual refresh is in progress
  // changes the revision, even though the same grant remains valid.
  @MainActor func testChangedLightDuringRefresh() {
    continueAfterFailure = false
    let app = XCUIApplication()
    app.launchArguments = ["--changed-refresh", "--smart"]
    app.launch()
    defer { app.terminate() }
    XCTAssertTrue(app.buttons["Turn on Study"].waitForExistence(timeout: 8))
    app.buttons["Refresh Smart Home"].tap()
    let updated = app.buttons["Turn off Study"]
    XCTAssertTrue(updated.waitForExistence(timeout: 22))
    XCTAssertTrue(updated.isEnabled)
    XCTAssertFalse(app.staticTexts["applianceNotice"].exists)
  }

  @MainActor func testChangedLightDuringReview() { checkChangedLight(late: false) }
  @MainActor func testChangedLightAfterReview() { checkChangedLight(late: true) }

  @MainActor private func checkChangedLight(late: Bool) {
    continueAfterFailure = false
    let app = XCUIApplication()
    app.launchArguments = ["--smart", "--changed-review"]
    if late { app.launchArguments.append("--late-access") }
    app.launch()
    defer { app.terminate() }
    let ask = app.buttons["Ask Gyro"]
    XCTAssertTrue(ask.waitForExistence(timeout: 8))
    ask.tap()
    let field = app.textFields.firstMatch
    field.tap()
    field.typeText("Turn on the Study light\n")
    app.buttons["Review"].tap()
    let notice = app.staticTexts["applianceNotice"]
    XCTAssertTrue(notice.waitForExistence(timeout: 21))
    XCTAssertTrue(notice.label.contains("Refresh Smart Home"), notice.label)
    XCTAssertFalse(app.buttons["Confirm Study On"].exists)
    XCTAssertFalse(app.buttons["Turn on Study"].exists)
    XCTAssertFalse(field.exists)
    app.buttons["Refresh Smart Home"].tap()
    XCTAssertTrue(app.buttons["Turn off Study"].waitForExistence(timeout: 8))
    XCTAssertFalse(app.buttons["Confirm Study On"].exists)
  }

  @MainActor private func checkHeldRefresh(smart: Bool, lateDenial: Bool = false) {
    continueAfterFailure = false
    let app = XCUIApplication()
    app.launchArguments = smart ? ["--held-refresh", "--smart"] : ["--held-refresh"]
    if lateDenial { app.launchArguments.append("--late-access") }
    app.launch()
    defer { app.terminate() }
    let title = app.staticTexts[smart ? "Study" : "Calendar secret"]
    XCTAssertTrue(title.waitForExistence(timeout: 8))
    app.buttons[smart ? "Refresh Smart Home" : "Refresh Calendar"].tap()
    let denied = app.staticTexts[smart ? "applianceNotice" : "calendarNotice"]
    XCTAssertTrue(denied.waitForExistence(timeout: 21))
    XCTAssertTrue(denied.label.contains("allow "))
    XCTAssertFalse(denied.label.contains("unconfirmed"))
    XCTAssertFalse(title.exists)
    XCTAssertFalse(app.buttons["Ask Gyro"].exists)
    XCTAssertFalse(app.buttons[smart ? "Turn on Study" : "Complete"].exists)
  }

  @MainActor func testHome() throws {
    continueAfterFailure = false
    for smart in [false, true] {
      for write in [false, true] {
        let app = XCUIApplication()
        if smart { app.launchArguments = ["--smart"] }
        app.launch()
        let ask = app.buttons["Ask Gyro"]
        XCTAssertTrue(ask.waitForExistence(timeout: 8))
        if smart {
          XCUIDevice.shared.press(.home)
          app.activate()
          XCTAssertTrue(ask.waitForExistence(timeout: 8))
        }
        if write {
          app.buttons[smart ? "Turn on Study" : "Complete"].tap()
        } else {
          ask.tap()
          let field = app.textFields.firstMatch
          field.tap()
          field.typeText(smart ? "Turn on the Study light\n" : "Set a one hour timer\n")
          app.buttons["Review"].tap()
        }
        let denied = app.staticTexts[smart ? "applianceNotice" : "calendarNotice"]
        XCTAssertTrue(
          denied.waitForExistence(timeout: 21), "Expected denial for smart=\(smart) write=\(write)")
        XCTAssertTrue(denied.label.contains("allow "))
        XCTAssertFalse(app.staticTexts[smart ? "Study" : "Calendar secret"].exists)
        XCTAssertEqual(app.textFields.count, 0)
        XCTAssertFalse(app.buttons["Review"].exists)
        XCTAssertFalse(app.buttons["Confirm Study On"].exists)
        XCTAssertFalse(app.buttons["Confirm timer"].exists)
        XCTAssertFalse(ask.exists)
        if denied.exists && write { XCTAssertTrue(denied.label.contains("unconfirmed")) }
        app.terminate()
      }
    }
  }
}
