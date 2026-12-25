import XCTest
@testable import Hearthold

/// With the certificates made by ios/ci/box.mjs, read from the Mac that runs the simulator.
final class TrustTests: XCTestCase {
    private var folder = ""
    private var host = ""

    override func setUpWithError() throws {
        folder = try XCTUnwrap(ProcessInfo.processInfo.environment["BOX_FOLDER"], "start ios/ci/box.mjs, then set TEST_RUNNER_BOX_FOLDER")
        host = try XCTUnwrap(Link(String(contentsOfFile: folder + "/link.txt", encoding: .utf8))).host
    }

    private func file(_ name: String) throws -> Data { try Data(contentsOf: URL(filePath: "\(folder)/\(name)")) }

    private func accepts(_ leaf: String, _ mid: String, root: String = "box-root") throws -> Bool {
        let chain = try [leaf, mid].map { try XCTUnwrap(SecCertificateCreateWithData(nil, file("\($0).der") as CFData)) }
        var trust: SecTrust?
        XCTAssertEqual(SecTrustCreateWithCertificates(chain as CFArray, SecPolicyCreateBasicX509(), &trust), errSecSuccess)
        return Trust.accepts(try XCTUnwrap(trust), host: host, authority: try file("\(root).der"))
    }

    func testTheBoxAndNothingElse() throws {
        XCTAssertTrue(try accepts("good", "box-mid"))
        XCTAssertFalse(try accepts("stranger", "other-mid"), "another authority")
        XCTAssertFalse(try accepts("name", "box-mid"), "another address")
        XCTAssertFalse(try accepts("expired", "box-mid"), "out of date")
        XCTAssertFalse(try accepts("good", "box-mid", root: "other-root"))
    }

    func testTheAuthorityIsTheOneOfTheCode() throws {
        let der = try file("box-root.der"), print = Trust.fingerprint(der)
        XCTAssertEqual(try Link(String(contentsOfFile: folder + "/link.txt", encoding: .utf8))?.fingerprint, print, "same fingerprint as the box")
        XCTAssertEqual(Trust.authority(der, fingerprint: print), der)
        XCTAssertEqual(Trust.authority(try file("box-root.crt"), fingerprint: print), der, "PEM, as the box gives it")
        XCTAssertNil(Trust.authority(try file("other-root.crt"), fingerprint: print))
        XCTAssertNil(Trust.authority(Data("hello".utf8), fingerprint: print))
        for name in ["good", "old-root"] {   // not an authority; out of date
            let d = try file("\(name).der")
            XCTAssertNil(Trust.authority(d, fingerprint: Trust.fingerprint(d)), name)
        }
    }
}
