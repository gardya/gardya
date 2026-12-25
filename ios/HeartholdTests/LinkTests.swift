import XCTest
@testable import Hearthold

/// The same cases as LinkTest.kt of the Android application: one QR code for both.
final class LinkTests: XCTestCase {
    private let print = String(repeating: "A", count: 42) + "_"

    func testReads() throws {
        let l = try XCTUnwrap(Link(" https://192.168.1.20:8444/home/#ABCDE-23456.\(print)\n"))
        XCTAssertEqual(l.origin, "https://192.168.1.20:8444")
        XCTAssertEqual(l.host, "192.168.1.20")
        XCTAssertEqual(l.code, "ABCDE-23456")
        XCTAssertEqual(l.fingerprint, print)
        let d = try XCTUnwrap(Link("https://Hearthold.example.org/home/#ABCDE-23456"))
        XCTAssertEqual(d.origin, "https://hearthold.example.org")
        XCTAssertNil(d.fingerprint)
    }

    func testRefuses() {
        for s in ["", "hello", "http://192.168.1.20:8444/home/#ABCDE-23456.\(print)", "https://192.168.1.20:8444/home/", "https://192.168.1.20:8444/#ABCDE-23456",
                  "https://a@192.168.1.20/home/#ABCDE-23456", "https://192.168.1.20/home/?x=1#ABCDE-23456", "https://192.168.1.20/home/#ABCDE-23456.\(print)A",
                  "https://192.168.1.20/home/#ABCDE-23456.short", "javascript:alert(1)", "https:///home/#ABCDE-23456"] { XCTAssertNil(Link(s), s) }
    }
}
