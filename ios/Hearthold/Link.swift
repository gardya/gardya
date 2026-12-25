import Foundation

/// What the QR code of « box devices add » holds: https://HOST:PORT/home/#CODE.FINGERPRINT, the same as for Android.
/// FINGERPRINT: SHA-256 of the certificate of the authority of the box, base64url. None with a public domain.
struct Link: Equatable {
    let origin: String
    let host: String
    let code: String
    let fingerprint: String?

    init?(_ text: String) {
        guard let u = URLComponents(string: text.trimmingCharacters(in: .whitespacesAndNewlines)), u.scheme?.lowercased() == "https",
              let host = u.host?.lowercased(), !host.isEmpty, u.user == nil, u.password == nil, u.query == nil, u.path == "/home/",
              let after = u.fragment, let m = after.wholeMatch(of: /([0-9A-Za-z]{5}-?[0-9A-Za-z]{5})(?:\.([0-9A-Za-z_\-]{43}))?/) else { return nil }
        self.host = host
        origin = "https://\(host)" + (u.port.map { $0 == 443 ? "" : ":\($0)" } ?? "")
        code = String(m.1)
        fingerprint = m.2.map(String.init)
    }
}
