// For now: which way of answering does the system listen to? Run on the Mac of the CI, with the sources of the application.
import Foundation

class Base: NSObject, @unchecked Sendable {
    var asked = 0
    func answer(_ c: URLAuthenticationChallenge) -> (URLSession.AuthChallengeDisposition, URLCredential?) {
        asked += 1
        return c.protectionSpace.serverTrust.map { (.useCredential, URLCredential(trust: $0)) } ?? (.performDefaultHandling, nil)
    }
}
final class BySession: Base, URLSessionTaskDelegate, @unchecked Sendable {
    func urlSession(_ session: URLSession, didReceive challenge: URLAuthenticationChallenge, completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
        let a = answer(challenge); completionHandler(a.0, a.1)
    }
}
final class ByTask: Base, URLSessionTaskDelegate, @unchecked Sendable {
    func urlSession(_ session: URLSession, task: URLSessionTask, didReceive challenge: URLAuthenticationChallenge, completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
        let a = answer(challenge); completionHandler(a.0, a.1)
    }
}
final class ByAsync: Base, URLSessionTaskDelegate, @unchecked Sendable {
    func urlSession(_ session: URLSession, didReceive challenge: URLAuthenticationChallenge) async -> (URLSession.AuthChallengeDisposition, URLCredential?) { answer(challenge) }
}

let text = try String(contentsOfFile: CommandLine.arguments[1] + "/link.txt", encoding: .utf8), link = Link(text)!
let url = URL(string: "https://\(link.host)/hearthold-box-root.crt")!
for d in [BySession(), ByTask(), ByAsync()] as [Base & URLSessionTaskDelegate] {
    for way in ["data", "bytes"] {
        d.asked = 0
        let s = URLSession(configuration: .ephemeral, delegate: d, delegateQueue: nil)
        var said = "ok"
        do { if way == "data" { _ = try await s.data(from: url) } else { _ = try await s.bytes(from: url) } } catch { said = "failed \((error as NSError).code)" }
        print("probe \(type(of: d)) \(way): \(said), asked \(d.asked)")
        s.invalidateAndCancel()
    }
}
do { let (box, cookies) = try await Box.pair(link); print("probe Box.pair: connected to \(box.host), \(cookies.count) cookie") } catch { print("probe Box.pair: \(error)") }
let other = Link(try String(contentsOfFile: CommandLine.arguments[1] + "/link.txt", encoding: .utf8).replacingOccurrences(of: ":8444", with: ":8445"))!
do { _ = try await Box.pair(other); print("probe other box: ACCEPTED") } catch { print("probe other box: \(error)") }
