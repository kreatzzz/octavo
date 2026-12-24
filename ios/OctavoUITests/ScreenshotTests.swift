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

    /// Letters typed before the keyboard is ready get lost.
    private func type(_ text: String, in app: XCUIApplication) {
        _ = app.keyboards.firstMatch.waitForExistence(timeout: 15)
        Thread.sleep(forTimeInterval: 2)
        app.typeText(text)
    }

    /// Waits for the file to be open, or to have said why it can't be.
    private func outcome(_ app: XCUIApplication) -> String {
        // The first start on a fresh simulator can take more than a minute.
        let end = Date().addingTimeInterval(150)
        while Date() < end {
            for state in ["reader-ready", "reader-failed"] where app.descendants(matching: .any)[state].firstMatch.exists { return state }
            Thread.sleep(forTimeInterval: 0.2)
        }
        return "stuck"
    }

    func testEveryFile() throws {
        let broken: Set = ["damaged.docx", "locked.docx", "locked.xlsx", "locked.pdf", "locked-2007.pptx", "empty.txt", "mystery.qqq"]
        let names = try FileManager.default.contentsOfDirectory(atPath: XCTUnwrap(fixtures).path).filter { $0.contains(".") }.sorted()
        XCTAssertFalse(names.isEmpty)
        for name in names {
            let app = try open(name)
            let state = outcome(app)
            picture(name, wait: name.hasSuffix("pptx") || name.hasSuffix("epub") || name.hasPrefix("chart") ? 2.5 : 0.8)
            if name.hasPrefix("damaged") && !broken.contains(name) { XCTAssertNotEqual(state, "stuck", name) }
            else { XCTAssertEqual(state, broken.contains(name) ? "reader-failed" : "reader-ready", name) }
        }
    }

    func testHomeAndControls() throws {
        for name in ["photo.jpg", "clip.mp4", "bundle.zip", "book.epub", "slides.pptx", "budget.xlsx", "history.docx", "octavo.pdf"] {
            _ = outcome(try open(name))
            Thread.sleep(forTimeInterval: 2.5)
            // Leaving the app has to be enough to keep the place: opening the next file ends it.
            XCUIDevice.shared.press(.home)
            Thread.sleep(forTimeInterval: 1)
        }
        let home = XCUIApplication()
        home.launchArguments = []
        home.launch()
        XCTAssertTrue(home.buttons["Open a file"].waitForExistence(timeout: 20))
        for place in ["1 of 12", "1 of 4", "1 of 5"] {
            XCTAssertTrue(home.buttons.matching(NSPredicate(format: "label CONTAINS %@", place)).firstMatch.exists, "\(place) is remembered")
        }
        picture("home")
        home.buttons["Sheets"].tap()
        let line = { (name: String) in home.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", name)).firstMatch }
        XCTAssertTrue(line("octavo.pdf").waitForNonExistence(timeout: 5), "only sheets are left")
        XCTAssertTrue(line("budget.xlsx").exists)
        picture("home-sheets")
        home.buttons["All"].tap()
        XCTAssertTrue(line("octavo.pdf").waitForExistence(timeout: 5))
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
        type("octavo", in: search)
        XCTAssertTrue(search.staticTexts.matching(NSPredicate(format: "label BEGINSWITH '1 of '")).firstMatch.waitForExistence(timeout: 10))
        picture("pdf-search", wait: 1.5)
        search.buttons["Next"].firstMatch.tap()
        XCTAssertTrue(search.staticTexts.matching(NSPredicate(format: "label BEGINSWITH '2 of '")).firstMatch.waitForExistence(timeout: 5), "goes to the next match")
        picture("pdf-search-next", wait: 1)
        search.buttons["Close search"].firstMatch.tap()
        XCTAssertTrue(search.buttons["Edit"].firstMatch.waitForExistence(timeout: 5), "search closes")

        let sound = try open("tone.wav")
        XCTAssertEqual(outcome(sound), "reader-ready")
        // The sound may still be playing or be over already. Either way the button has to turn into the other one.
        for _ in 1...2 {
            let was = sound.buttons["Pause"].firstMatch.exists ? "Pause" : "Play"
            sound.buttons.matching(NSPredicate(format: "label IN {'Play', 'Pause'}")).firstMatch.tap()
            XCTAssertTrue(sound.buttons[was == "Play" ? "Pause" : "Play"].firstMatch.waitForExistence(timeout: 5), "\(was) works")
        }
        picture("sound")
        _ = sound.buttons["Play"].firstMatch.waitForExistence(timeout: 20)
        picture("sound-over")

        let edit = try open("octavo.pdf")
        XCTAssertEqual(outcome(edit), "reader-ready")
        edit.buttons["Edit"].firstMatch.tap()
        // The tools slide in, and a tap on something moving can miss.
        Thread.sleep(forTimeInterval: 1.5)
        edit.buttons["Draw"].firstMatch.tap()
        XCTAssertTrue(edit.buttons["Blue"].firstMatch.waitForExistence(timeout: 5), "the pen is picked")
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

    /// Opens a copy, changes it through the screen, writes it over the original and hands back what was saved.
    private func changed(_ name: String, _ change: (XCUIApplication) -> Void) throws -> (before: Data, after: Data) {
        let copy = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString).appending(path: name)
        try FileManager.default.createDirectory(at: copy.deletingLastPathComponent(), withIntermediateDirectories: true)
        let before = try Data(contentsOf: XCTUnwrap(fixtures).appending(path: name))
        try before.write(to: copy)
        let app = XCUIApplication()
        app.launchArguments = ["-open", copy.path]
        app.launch()
        XCTAssertEqual(outcome(app), "reader-ready", name)
        app.buttons["Edit"].firstMatch.tap()
        Thread.sleep(forTimeInterval: 1)
        change(app)
        picture("edit-\(name)")
        app.buttons["Done"].firstMatch.tap()
        let replace = app.buttons["Replace the original"].firstMatch
        XCTAssertTrue(replace.waitForExistence(timeout: 8), name)
        replace.tap()
        let end = Date().addingTimeInterval(15)
        while Date() < end, (try? Data(contentsOf: copy)) == before { Thread.sleep(forTimeInterval: 0.3) }
        Thread.sleep(forTimeInterval: 1)
        XCTAssertEqual(outcome(app), "reader-ready", "\(name) opens again after saving")
        picture("edited-\(name)", wait: 1)
        return (before, try Data(contentsOf: copy))
    }

    func testChangesText() throws {
        let (before, after) = try changed("notes.txt") { app in
            app.webViews.firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.3)).tap()
            type("Zebra", in: app)
        }
        let text = String(decoding: after, as: UTF8.self)
        XCTAssertTrue(text.contains("Zebra"))
        XCTAssertEqual(text.replacingOccurrences(of: "Zebra", with: ""), String(decoding: before, as: UTF8.self))
    }

    func testChangesWordAndSheet() throws {
        let word = try changed("history.docx") { app in
            app.webViews.staticTexts["Chapter 1"].firstMatch.tap()
            type("Zebra", in: app)
        }
        XCTAssertNotEqual(word.before, word.after)
        // CI opens this one with other software.
        if let screens { try word.after.write(to: screens.appending(path: "history-edited.docx")) }

        let sheet = try changed("formulas.xlsx") { app in
            app.webViews.descendants(matching: .any)["B1, 1200"].firstMatch.tap()
            app.webViews.buttons["Change"].firstMatch.tap()
            // The old value starts out selected. A busy simulator can drop the first keys, so look before pressing return.
            let field = app.webViews.textFields.firstMatch
            type("12", in: app)
            if field.value as? String != "12" { type(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 6) + "12", in: app) }
            XCTAssertEqual(field.value as? String, "12")
            app.typeText("\n")
            XCTAssertTrue(app.webViews.descendants(matching: .any)["B3, 30"].firstMatch.waitForExistence(timeout: 10), "the sum follows")
        }
        XCTAssertNotEqual(sheet.before, sheet.after)
        if let screens { try sheet.after.write(to: screens.appending(path: "formulas-edited.xlsx")) }
    }

    func testChangesSlides() throws {
        let slides = try changed("slides.pptx") { app in
            app.webViews.staticTexts["The octavo"].firstMatch.tap()
            type("Zebra", in: app)
            picture("slide-words")
            app.webViews.buttons["Done"].firstMatch.tap()
            Thread.sleep(forTimeInterval: 1.5)
        }
        XCTAssertNotEqual(slides.before, slides.after)
    }

    func testSharesSavesAndPrints() throws {
        let app = try open("budget.xlsx")
        XCTAssertEqual(outcome(app), "reader-ready")
        app.buttons["More"].firstMatch.tap()
        picture("more", wait: 1)
        app.buttons["Print"].firstMatch.tap()
        XCTAssertTrue(app.staticTexts["Printer"].firstMatch.waitForExistence(timeout: 30))
        picture("print", wait: 5)

        let copy = try open("readme.md")
        XCTAssertEqual(outcome(copy), "reader-ready")
        copy.buttons["More"].firstMatch.tap()
        copy.buttons["Save a copy"].firstMatch.tap()
        XCTAssertTrue(copy.buttons["Save"].firstMatch.waitForExistence(timeout: 30))
        picture("save-copy", wait: 2)

        let share = try open("photo.jpg")
        XCTAssertEqual(outcome(share), "reader-ready")
        share.buttons["Share"].firstMatch.tap()
        picture("share", wait: 4)
    }

    func testLinks() throws {
        // The way the Files app and the share sheet hand a file over.
        let given = XCUIApplication()
        given.launchArguments = []
        given.launch()
        XCTAssertTrue(given.buttons["Open a file"].waitForExistence(timeout: 150))
        given.open(try XCTUnwrap(fixtures).appending(path: "table.tsv"))
        XCTAssertEqual(outcome(given), "reader-ready", "a file from another app")
        picture("from-another-app")

        let word = try open("links.docx")
        XCTAssertEqual(outcome(word), "reader-ready")
        let asks = { (app: XCUIApplication) in app.alerts["Open this link?"] }
        word.webViews.links["Web link"].firstMatch.tap()
        XCTAssertTrue(asks(word).waitForExistence(timeout: 8), "asks before leaving")
        XCTAssertTrue(asks(word).staticTexts["https://example.com/paper?a=1&b=2"].exists)
        picture("link-asks")
        asks(word).buttons["Cancel"].tap()
        Thread.sleep(forTimeInterval: 1)
        word.webViews.links["Jump link"].firstMatch.tap()
        Thread.sleep(forTimeInterval: 1.5)
        picture("link-jumped")
        let heading = word.webViews.staticTexts["The far place"].firstMatch
        XCTAssertTrue(heading.exists, "the heading is there")
        XCTAssertTrue((60...260).contains(heading.frame.minY), "the heading comes to the top, not to \(heading.frame)")

        // Each link fills a good part of its half of the page, so one of these taps lands on it.
        let pdf = try open("links.pdf")
        XCTAssertEqual(outcome(pdf), "reader-ready")
        Thread.sleep(forTimeInterval: 1)
        let tap = { (y: Double) in pdf.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: y)).tap() }
        for y in [0.36, 0.3, 0.25] where !asks(pdf).waitForExistence(timeout: 1.5) { tap(y) }
        XCTAssertTrue(asks(pdf).waitForExistence(timeout: 5), "asks before leaving a PDF")
        asks(pdf).buttons["Cancel"].tap()
        Thread.sleep(forTimeInterval: 1)
        let last = pdf.buttons["9 of 9"].firstMatch
        for y in [0.6, 0.64, 0.68] where !last.waitForExistence(timeout: 1.5) { tap(y) }
        XCTAssertTrue(last.waitForExistence(timeout: 5), "goes to the last page")
        picture("link-pdf-jumped")
    }

    func testUnlocks() throws {
        for name in ["locked.pdf", "locked.docx", "locked-2007.pptx"] {
            let app = try open(name)
            XCTAssertEqual(outcome(app), "reader-failed", name)
            let field = app.secureTextFields["Password"].firstMatch
            field.tap()
            type("octavo\n", in: app)
            XCTAssertTrue(app.descendants(matching: .any)["reader-ready"].firstMatch.waitForExistence(timeout: 30), name)
            picture("unlocked-\(name)", wait: 1.5)
        }
    }

    func testLargeText() throws {
        for name in ["notes.txt", "octavo.pdf", "mystery.qqq"] {
            let app = try open(name, ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityL"])
            _ = outcome(app)
            picture("large-\(name)", wait: 1.2)
        }
        let home = XCUIApplication()
        home.launchArguments = ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityL"]
        home.launch()
        picture("large-home", wait: 2)
    }
}
