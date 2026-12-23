import XCTest

final class ScreenshotTests: XCTestCase {
    func testHome() {
        let app = XCUIApplication()
        app.launch()
        XCTAssertTrue(app.staticTexts["Octavo"].waitForExistence(timeout: 20))
    }
}
