import XCTest

/// Opens the generated files and takes a picture of each. CI passes the folders in.
final class ScreenshotTests: XCTestCase {
    private let screens = ProcessInfo.processInfo.environment["OCTAVO_SCREENS"].map { URL(filePath: $0) }
    private let fixtures = ProcessInfo.processInfo.environment["OCTAVO_FIXTURES"].map { URL(filePath: $0) }

    override func setUp() { continueAfterFailure = true }

    private func picture(_ name: String, wait: TimeInterval = 0.8) {
        Thread.sleep(forTimeInterval: wait)
        let shot = XCUIScreen.main.screenshot()
        if let screens { try? shot.pngRepresentation.write(to: screens.appending(path: "\(name).png")) }
    }

    private func open(_ name: String, _ extra: [String] = []) throws -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["-open", try XCTUnwrap(fixtures).appending(path: name).path] + extra
        app.launch()
        return app
    }

    /// Waits for the file to be open, or to have said why it can't be.
    private func outcome(_ app: XCUIApplication) -> String {
        let end = Date().addingTimeInterval(25)
        while Date() < end {
            for state in ["reader-ready", "reader-failed"] where app.descendants(matching: .any)[state].firstMatch.exists { return state }
            Thread.sleep(forTimeInterval: 0.2)
        }
        return "stuck"
    }

    func testEveryFile() throws {
        let broken: Set = ["damaged.docx", "locked.docx", "locked.xlsx", "locked.pdf", "empty.txt", "mystery.qqq"]
        let names = try FileManager.default.contentsOfDirectory(atPath: XCTUnwrap(fixtures).path).filter { $0.contains(".") }.sorted()
        XCTAssertFalse(names.isEmpty)
        for name in names {
            let app = try open(name)
            let state = outcome(app)
            picture(name, wait: name.hasSuffix("pptx") || name.hasSuffix("epub") ? 2 : 0.8)
            if name.hasPrefix("damaged") && !broken.contains(name) { XCTAssertNotEqual(state, "stuck", name) }
            else { XCTAssertEqual(state, broken.contains(name) ? "reader-failed" : "reader-ready", name) }
        }
    }

    func testHomeAndControls() throws {
        for name in ["photo.jpg", "book.epub", "slides.pptx", "budget.xlsx", "history.docx", "octavo.pdf"] { _ = outcome(try open(name)) }
        let home = XCUIApplication()
        home.launchArguments = []
        home.launch()
        XCTAssertTrue(home.buttons["Open a file"].waitForExistence(timeout: 20))
        picture("home")
        home.buttons["Settings"].tap()
        picture("settings", wait: 1.2)

        let app = try open("octavo.pdf")
        XCTAssertEqual(outcome(app), "reader-ready")
        app.buttons["Contents"].firstMatch.tap()
        picture("pdf-contents", wait: 1.5)
        app.terminate()

        let search = try open("octavo.pdf")
        XCTAssertEqual(outcome(search), "reader-ready")
        search.buttons["Search"].firstMatch.tap()
        let field = search.textFields["Search"].firstMatch
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        field.typeText("octavo")
        XCTAssertTrue(search.staticTexts.matching(NSPredicate(format: "label CONTAINS ' of '")).firstMatch.waitForExistence(timeout: 10))
        picture("pdf-search", wait: 1.5)

        let edit = try open("octavo.pdf")
        XCTAssertEqual(outcome(edit), "reader-ready")
        edit.buttons["Edit"].firstMatch.tap()
        edit.buttons["Draw"].firstMatch.tap()
        let from = edit.coordinate(withNormalizedOffset: CGVector(dx: 0.3, dy: 0.4))
        from.press(forDuration: 0.05, thenDragTo: edit.coordinate(withNormalizedOffset: CGVector(dx: 0.7, dy: 0.5)))
        picture("pdf-draw", wait: 1.2)
        edit.buttons["Done"].firstMatch.tap()
        XCTAssertTrue(edit.buttons["Save a copy"].firstMatch.waitForExistence(timeout: 5))
        picture("pdf-save")
    }

    func testDark() throws {
        for name in ["octavo.pdf", "history.docx", "budget.xlsx", "fold.py", "bundle.zip"] {
            let app = try open(name, ["-appearance", "dark"])
            XCTAssertEqual(outcome(app), "reader-ready", name)
            picture("dark-\(name)", wait: 1.2)
        }
    }
}
