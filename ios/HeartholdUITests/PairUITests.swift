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
        // On a slow machine the keyboard may come long after the tap.
        for _ in 0..<6 {
            field.tap()
            let ready = XCTNSPredicateExpectation(predicate: NSPredicate(format: "hasKeyboardFocus == true"), object: field)
            if XCTWaiter.wait(for: [ready], timeout: 10) == .completed { break }
        }
        field.typeText(link + "\n")
    }

    private var page: XCUIElement { app.webViews.firstMatch }
    private var house: XCUIElement { page.links["Maison"] }   // the last tab
    private var leave: XCUIElement { page.buttons["Ne plus relier cet appareil"] }
    private func reach(_ e: XCUIElement, _ what: String) {
        XCTAssertTrue(e.waitForExistence(timeout: 40), what)
        for _ in 0..<8 where !e.isHittable { app.swipeUp() }
    }

    func testConnectsStaysConnectedAndLeaves() throws {
        XCTAssertTrue(app.staticTexts["Reliez votre box"].waitForExistence(timeout: 20))
        picture("1-connect")
        try connect(link())
        XCTAssertTrue(house.waitForExistence(timeout: 120), "the page of the box, with this phone connected")
        picture("2-home")

        app.terminate()
        app.launchArguments.removeAll { $0 == "-forget" }
        app.launch()
        XCTAssertTrue(house.waitForExistence(timeout: 120), "still connected after closing the application")
        house.tap()
        reach(leave, "the end of the last tab")
        picture("3-house")
        leave.tap()
        let sure = page.buttons["Toucher encore pour confirmer"]
        XCTAssertTrue(sure.waitForExistence(timeout: 5))
        sure.tap()
        XCTAssertTrue(app.textFields["link"].waitForExistence(timeout: 20), "disconnected: a new code is asked for")
    }

    /// What the box keeps about the notifications of the phones connected in these tests.
    private func told() -> [[String: Any]] {
        let push = URL(fileURLWithPath: folder + "/state/push")
        return ((try? FileManager.default.contentsOfDirectory(at: push, includingPropertiesForKeys: nil)) ?? []).filter { $0.pathExtension == "json" && $0.lastPathComponent != "keys.json" }
            .compactMap { (try? Data(contentsOf: $0)).flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] } }
    }
    private func until(_ what: String, _ ok: () -> Bool) {
        for _ in 0..<40 { if ok() { return }; Thread.sleep(forTimeInterval: 0.5) }
        XCTFail(what)
    }

    /// The application open; being woken by iOS cannot be tried in the simulator.
    func testNotifications() throws {
        try connect(link())
        XCTAssertTrue(house.waitForExistence(timeout: 120))
        house.tap()
        let on = page.links["Activer sur cet appareil"]
        reach(on, "the page knows it is in the application")
        on.tap()
        let system = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        let allow = system.buttons.matching(NSPredicate(format: "label IN {'Allow', 'Autoriser'}")).firstMatch
        if allow.waitForExistence(timeout: 20) { allow.tap() }   // asked once only
        let said = app.alerts["Les notifications sont activées"]
        XCTAssertTrue(said.waitForExistence(timeout: 20))
        picture("5-notifications-on")
        XCTAssertEqual(told().count, 1, "the box knows")
        said.buttons["OK"].tap()
        let banner = system.otherElements.matching(NSPredicate(format: "label CONTAINS 'échéance'")).firstMatch
        XCTAssertTrue(banner.waitForExistence(timeout: 20), "the message of the box")
        picture("6-message")
        until("the box is told that it was shown") { !((told().first?["sent"] as? [String: Any]) ?? [:]).isEmpty }

        let change = page.links["Modifier"]
        reach(change, "the page says that they are on")
        until("the banner is gone") { !banner.exists }
        change.tap()
        let off = app.buttons["Couper"].firstMatch
        XCTAssertTrue(off.waitForExistence(timeout: 10))
        picture("7-change")
        off.tap()
        XCTAssertTrue(on.waitForExistence(timeout: 20), "the page says that they are off")
        XCTAssertEqual(told().count, 0, "the box forgets")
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
