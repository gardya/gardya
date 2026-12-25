import CryptoKit
import Foundation
import Security

/// Who is the box: the one whose authority is in the QR code, and no other.
enum Trust {
    static func fingerprint(_ der: Data) -> String {
        Data(SHA256.hash(data: der)).base64EncodedString()
            .replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }

    /// The certificate of a file (PEM or DER), only when it is the one of the QR code.
    static func authority(_ file: Data, fingerprint wanted: String) -> Data? {
        var der = file
        if let text = String(data: file, encoding: .utf8), let begin = text.range(of: "-----BEGIN CERTIFICATE-----"),
           let end = text.range(of: "-----END CERTIFICATE-----", range: begin.upperBound..<text.endIndex) {
            guard let d = Data(base64Encoded: String(text[begin.upperBound..<end.lowerBound]), options: .ignoreUnknownCharacters) else { return nil }
            der = d
        }
        guard fingerprint(der) == wanted, let cert = SecCertificateCreateWithData(nil, der as CFData), isAuthority(der) else { return nil }
        var trust: SecTrust?   // its dates, checked by the system
        guard SecTrustCreateWithCertificates(cert, SecPolicyCreateBasicX509(), &trust) == errSecSuccess, let trust,
              SecTrustSetAnchorCertificates(trust, [cert] as CFArray) == errSecSuccess else { return nil }
        SecTrustSetNetworkFetchAllowed(trust, false)
        return SecTrustEvaluateWithError(trust, nil) ? der : nil
    }

    /// « CA:TRUE » in its basic constraints (2.5.29.19). iOS has no call for it; the fingerprint has already said who wrote these bytes.
    private static func isAuthority(_ der: Data) -> Bool {
        guard let at = der.range(of: Data([0x06, 0x03, 0x55, 0x1D, 0x13])) else { return false }
        var rest = der[at.upperBound...]
        if rest.starts(with: [0x01, 0x01, 0xFF]) { rest = rest.dropFirst(3) }   // critical
        let b = [UInt8](rest.prefix(7))
        return b.count == 7 && b[0] == 0x04 && b[2] == 0x30 && b[4...6].elementsEqual([0x01, 0x01, 0xFF])
    }

    /// Chain, dates and name, checked by the system, with this authority alone.
    static func accepts(_ trust: SecTrust, host: String, authority: Data) -> Bool {
        guard let root = SecCertificateCreateWithData(nil, authority as CFData),
              SecTrustSetPolicies(trust, SecPolicyCreateSSL(true, host as CFString)) == errSecSuccess,
              SecTrustSetAnchorCertificates(trust, [root] as CFArray) == errSecSuccess,
              SecTrustSetAnchorCertificatesOnly(trust, true) == errSecSuccess else { return false }
        SecTrustSetNetworkFetchAllowed(trust, false)
        return SecTrustEvaluateWithError(trust, nil)
    }
}
