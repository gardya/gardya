import XCTest

/// The whole way, against ios/ci/box.mjs: the code, the page of the box, and what must be refused. The pictures come out of the CI.
final class PairUITests: XCTestCase {
    private let app = XCUIApplication()
    private var folder = ""

    override func setUpWithError() throws {
        continueAfterFailure = false
        folder = try XCTUnwrap(ProcessInfo.processInfo.environment["BOX_FOLDER"])
        app.launchArguments = ["-forget", "-AppleLanguages", "(fr)", "-AppleLocale", "fr_FR"]
        app.launch()
    }

    override func tearDown() { picture("end-\(name.filter { $0.isLetter })") }

    private func link() throws -> String { try String(contentsOfFile: folder + "/link.txt", encoding: .utf8) }

    private func picture(_ name: String) {
        let a = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        a.name = name
        a.lifetime = .keepAlways
        add(a)
    }

    private func connect(_ link: String) {
        let field = app.textFields["link"]
        XCTAssertTrue(field.waitForExistence(timeout: 20))
        field.tap()
        field.typeText(link + "\n")
    }

    private var leave: XCUIElement { app.webViews.buttons["Ne plus relier cet appareil"] }

    func testConnectsStaysConnectedAndLeaves() throws {
        XCTAssertTrue(app.staticTexts["Reliez votre box"].waitForExistence(timeout: 20))
        picture("1-connect")
        try connect(link())
        XCTAssertTrue(leave.waitForExistence(timeout: 40), "the page of the box, with this phone connected")
        picture("2-home")

        app.terminate()
        app.launchArguments.removeAll { $0 == "-forget" }
        app.launch()
        XCTAssertTrue(leave.waitForExistence(timeout: 40), "still connected after closing the application")

        for _ in 0..<8 where !leave.isHittable { app.swipeUp() }
        picture("3-home-end")
        leave.tap()
        let sure = app.webViews.buttons["Toucher encore pour confirmer"]
        XCTAssertTrue(sure.waitForExistence(timeout: 5))
        sure.tap()
        XCTAssertTrue(app.textFields["link"].waitForExistence(timeout: 20), "disconnected: a new code is asked for")
    }

    func testAnotherBoxGetsNothing() throws {
        let link = try link()
        connect(link.replacingOccurrences(of: ":8444", with: ":8445"))
        XCTAssertTrue(app.staticTexts["error"].waitForExistence(timeout: 40))
        XCTAssertTrue(app.staticTexts["error"].label.contains("n’est pas la box"), app.staticTexts["error"].label)
        XCTAssertEqual(try self.link(), link, "the code was not used")
        picture("4-refused")
    }
}
