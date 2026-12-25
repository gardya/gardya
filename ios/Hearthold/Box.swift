import Foundation
import os
import WebKit

private let log = Logger(subsystem: "org.hearthold.app", category: "box")

/// Why a connection failed, for the console of the phone: the kind of error, never an address nor a code.
private func note(_ error: Error) {
    let e = error as NSError, under = e.userInfo[NSUnderlyingErrorKey] as? NSError
    log.error("connection: \(e.domain, privacy: .public) \(e.code), \(under?.domain ?? "-", privacy: .public) \(under?.code ?? 0), \(String(describing: e.userInfo["_kCFStreamErrorCodeKey"]), privacy: .public)")
}

enum PairError: Error { case notTheBox, codeRefused, unreachable }

/// The box this phone is connected to. Its address and its authority change only by connecting again.
struct Box: Codable, Equatable {
    let origin: String
    let host: String
    let authority: Data?   // nil: a public domain, the authorities of the phone decide

    var home: URL { URL(string: origin + "/home/")! }
    static let cookie = "__Secure-hearthold_home"

    // Nothing secret here: the key of this phone is the cookie, kept by WebKit.
    static func load() -> Box? { UserDefaults.standard.data(forKey: "box").flatMap { try? JSONDecoder().decode(Box.self, from: $0) } }
    func save() { UserDefaults.standard.set(try? JSONEncoder().encode(self), forKey: "box") }
    static func forget() { UserDefaults.standard.removeObject(forKey: "box") }

    /// What to do with the certificate a server shows. For any other kind of question: what the system does.
    func answer(_ challenge: URLAuthenticationChallenge) -> (URLSession.AuthChallengeDisposition, URLCredential?) {
        guard let authority, let trust = challenge.protectionSpace.serverTrust else { return (.performDefaultHandling, nil) }
        guard challenge.protectionSpace.host.lowercased() == host, Trust.accepts(trust, host: host, authority: authority) else { return (.cancelAuthenticationChallenge, nil) }
        return (.useCredential, URLCredential(trust: trust))
    }

    /// The key of this phone, where WebKit keeps it. Nil when it was taken back, or when the phone does not give it (locked since it started).
    @MainActor func key() async -> HTTPCookie? {
        await WKWebsiteDataStore.default().httpCookieStore.allCookies().first { $0.name == Box.cookie && $0.domain == host }
    }

    /// /home/`name` with the right of this phone. The key leaves only once the box is recognised.
    func post(_ name: String, _ what: [String: Any]) async throws -> (code: Int, body: Data) {
        guard let key = await key() else { throw PairError.codeRefused }
        var r = URLRequest(url: home.appending(path: name))
        r.httpMethod = "POST"
        r.httpBody = try JSONSerialization.data(withJSONObject: what)
        for (field, value) in ["Content-Type": "application/json", "Origin": origin, "Cookie": "\(key.name)=\(key.value)"] { r.setValue(value, forHTTPHeaderField: field) }
        let session = Connection { answer($0) }.session()
        defer { session.invalidateAndCancel() }
        do {
            let (body, response) = try await session.data(for: r)
            return ((response as? HTTPURLResponse)?.statusCode ?? 0, body)
        } catch { note(error); throw PairError.unreachable }
    }

    /// The code leaves the phone only once the box is recognised.
    static func pair(_ link: Link) async throws -> (Box, [HTTPCookie]) {
        var authority: Data?
        if let print = link.fingerprint {
            guard let file = try await download("https://\(link.host)/hearthold-box-root.crt"), let der = Trust.authority(file, fingerprint: print) else { throw PairError.notTheBox }
            authority = der
        }
        let box = Box(origin: link.origin, host: link.host, authority: authority), guardian = Connection { box.answer($0) }
        var r = URLRequest(url: box.home.appending(path: "pair"))
        r.httpMethod = "POST"
        r.httpBody = try JSONEncoder().encode(["code": link.code])
        r.setValue("application/json", forHTTPHeaderField: "Content-Type")
        r.setValue(box.origin, forHTTPHeaderField: "Origin")
        r.setValue("Hearthold (iPhone)", forHTTPHeaderField: "User-Agent")
        let session = guardian.session()
        defer { session.invalidateAndCancel() }
        let response: URLResponse
        do { response = try await session.data(for: r).1 } catch { note(error); throw guardian.refused ? PairError.notTheBox : PairError.unreachable }
        guard let http = response as? HTTPURLResponse, http.statusCode == 200 else { throw PairError.codeRefused }
        let cookies = HTTPCookie.cookies(withResponseHeaderFields: http.allHeaderFields as? [String: String] ?? [:], for: box.home).filter { $0.name == cookie }
        guard !cookies.isEmpty else { throw PairError.codeRefused }
        return (box, cookies)
    }

    /// THE ONLY CONNECTION THAT ACCEPTS ANY CERTIFICATE. The phone does not know the authority of the box yet, and this is the file that
    /// tells it, so there is nothing to check the server against. It is safe because the server is not what is trusted: this public file is
    /// kept only when its SHA-256 is the one read in the QR code, on the screen of the box, and when it is an authority within its dates.
    /// Nothing is sent this way, neither code nor cookie. Every other connection is evaluated with this authority alone (`answer`).
    private static func download(_ address: String) async throws -> Data? {
        let session = Connection { c in c.protectionSpace.serverTrust.map { (.useCredential, URLCredential(trust: $0)) } ?? (.performDefaultHandling, nil) }.session()
        defer { session.invalidateAndCancel() }
        do {
            let (bytes, response) = try await session.bytes(from: URL(string: address)!)
            guard (response as? HTTPURLResponse)?.statusCode == 200 else { return nil }
            var file = Data()
            for try await b in bytes { file.append(b); if file.count > 16 << 10 { return nil } }
            return file
        } catch { note(error); throw PairError.unreachable }
    }
}

/// Connections that keep nothing, follow no redirection, and show each certificate to `decide`.
private final class Connection: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
    typealias Answer = (URLSession.AuthChallengeDisposition, URLCredential?)
    private let decide: @Sendable (URLAuthenticationChallenge) -> Answer
    private let lock = NSLock()
    private var said = false
    var refused: Bool { lock.withLock { said } }

    init(_ decide: @escaping @Sendable (URLAuthenticationChallenge) -> Answer) { self.decide = decide }

    func session() -> URLSession {
        let c = URLSessionConfiguration.ephemeral
        c.httpShouldSetCookies = false
        c.httpCookieAcceptPolicy = .never
        c.timeoutIntervalForRequest = 15
        return URLSession(configuration: c, delegate: self, delegateQueue: nil)
    }

    // The method of the task, on purpose: `bytes(from:)` never calls the one of the session (tried on macOS 26 and iOS 26), and the
    // system then decides alone. Without the one of the session, every kind of request comes here.
    func urlSession(_ session: URLSession, task: URLSessionTask, didReceive challenge: URLAuthenticationChallenge, completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
        let (what, credential) = decide(challenge)
        if what == .cancelAuthenticationChallenge { lock.withLock { said = true } }
        completionHandler(what, credential)
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) { completionHandler(nil) }
}
