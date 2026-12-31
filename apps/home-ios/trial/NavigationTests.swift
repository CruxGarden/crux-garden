import XCTest

final class NavigationTests: XCTestCase {
    @MainActor func testVisitLauncher() throws {
        let app = XCUIApplication()
        app.launch()
        func tap(_ label: String) throws {
            let match = app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", label)).firstMatch
            guard match.waitForExistence(timeout: 10) else { throw MissingControl(name: label) }
            match.tap()
        }
        try tap("File actions")
        try tap("Use a visit file…")
        try tap("Cancel")
        try tap("File actions")
        try tap("Visit family")
        XCTAssertTrue(app.webViews.buttons["Direct visit"].waitForExistence(timeout: 15))
        XCTAssertFalse(app.webViews.buttons["Start together"].exists)
        XCTAssertFalse(app.webViews.buttons["Wait for invitation"].exists)
        try tap("Close")
        XCTAssertTrue(app.buttons["File actions"].waitForExistence(timeout: 5))
    }

    @MainActor func testNavigation() throws {
        let app = XCUIApplication()
        app.launch()

        func tap(_ name: String) throws {
            let button = app.buttons[name]
            guard button.waitForExistence(timeout: 5), button.isHittable else {
                throw MissingControl(name: name)
            }
            button.tap()
        }

        func capture(_ stage: String, _ title: String) {
            let expected = NSPredicate(format: "label == %@", title)
            let ready = XCTNSPredicateExpectation(predicate: expected, object: app.staticTexts["heading"])
            XCTAssertEqual(XCTWaiter.wait(for: [ready], timeout: 5), .completed)
            // The departing page must disappear from accessibility navigation.
            XCTAssertEqual(app.staticTexts.matching(identifier: "heading").count, 1)
            let image = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
            image.name = stage
            image.lifetime = .keepAlways
            add(image)
        }

        XCTAssertTrue(app.buttons["back"].waitForExistence(timeout: 10))
        XCTAssertFalse(app.buttons["back"].isEnabled)
        XCTAssertEqual(app.buttons["back"].label, "Back")
        XCTAssertTrue(app.buttons["File actions"].isHittable)
        capture("home", "Home")
        try tap("row-1")
        capture("films", "Films")
        try tap("row-2")
        let film = "Across the Stillwater"
        capture("film", film)
        try tap("open")
        XCTAssertTrue(app.staticTexts["description"].waitForExistence(timeout: 4))
        capture("preview", film)
        try tap("back")
        XCTAssertTrue(app.buttons["open"].waitForExistence(timeout: 4))
        capture("returned", film)
        try tap("Atlas")
        XCTAssertTrue(app.buttons["Atlas"].isSelected)
        try tap("Details")
        XCTAssertTrue(app.buttons["Details"].isSelected)
        XCTAssertTrue(app.staticTexts["meta-title"].waitForExistence(timeout: 4))
        XCTAssertEqual(app.staticTexts["meta-title"].label,film)
        capture("meta", film)
        try tap("Graph")
        XCTAssertTrue(app.buttons["pearl-7"].waitForExistence(timeout: 4))
        capture("map", film)
        // Starting a drag on a pearl must turn the view without opening it.
        let pearl = app.buttons["pearl-7"]
        let before = pearl.frame
        let source = pearl.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        let dx: CGFloat = before.midX < app.frame.midX ? 65 : -65
        source.press(forDuration: 0.12, thenDragTo: source.withOffset(CGVector(dx: dx, dy: 0)))
        XCTAssertGreaterThan(hypot(pearl.frame.midX - before.midX, pearl.frame.midY - before.midY), 12)
        try tap("Reset graph")
        XCTAssertEqual(pearl.frame.midX, before.midX, accuracy: 2)
        try tap("pearl-7")
        capture("score", "Tidal Forms")
        XCTAssertEqual(app.staticTexts["breadcrumb"].label, "Home   ›   Music")
        try tap("open")
        capture("waves", "Tidal Forms")
        XCTAssertTrue(app.staticTexts["description"].label.contains("field recordings"))
        try tap("back")
        XCTAssertTrue(app.buttons["pearl-6"].waitForExistence(timeout: 4))
        try tap("back")
        XCTAssertTrue(app.buttons["Atlas"].isSelected)
        XCTAssertTrue(app.buttons["pearl-7"].waitForExistence(timeout: 4))
        capture("restored", film)
        XCTAssertEqual(app.staticTexts["breadcrumb"].label, "Home   ›   Films")
        try tap("Browse")
        XCTAssertTrue(app.buttons["row-7"].waitForExistence(timeout: 4))
        XCTAssertEqual(app.staticTexts["heading"].label, film)

        func action(_ label: String) throws {
            let match = app.descendants(matching: .any).matching(NSPredicate(format:"label == %@",label)).firstMatch
            guard match.waitForExistence(timeout:5) else { throw MissingControl(name:label) }
            match.tap()
        }
        try action("File actions")
        try action("Move to")
        try action("Home › Music")
        XCTAssertEqual(app.staticTexts["breadcrumb"].label, "Home   ›   Music")
        try action("File actions")
        try action("Move to Trash")
        try action("Move to Trash")
        capture("trashed", "Music")
        try action("File actions")
        try action("Restore")
        try action(film)
        capture("recovered", film)
        try action("File actions")
        try action("Tags")
        let input = app.textFields.firstMatch
        XCTAssertTrue(input.waitForExistence(timeout: 5))
        input.tap()
        input.typeText("dawn")
        try action("Save")
        try tap("Atlas")
        try tap("Details")
        XCTAssertTrue(app.buttons["#dawn"].waitForExistence(timeout: 5))
        capture("tagged", film)
        XCTAssertEqual(app.staticTexts["breadcrumb"].label, "Home   ›   Music")
    }

    private struct MissingControl: Error {
        let name: String
    }
}
