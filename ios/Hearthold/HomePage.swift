import SwiftUI
import WebKit

enum Problem { case unreachable, refused }

/// /home/ of the box, and nothing else: the screens are the ones of the server.
struct HomePage: UIViewRepresentable {
    let box: Box
    let failed: (Problem) -> Void
    let left: () -> Void
    let notices: () -> Void
    let version: Int   // another number: the page is read again

    func makeUIView(context: Context) -> WKWebView {
        let c = WKWebViewConfiguration()
        c.allowsInlineMediaPlayback = true   // the camera of « Add a paper »
        let app = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0"
        c.applicationNameForUserAgent = "Mobile/15E148 HeartholdApp/\(app)"   // the page offers what only the application does
        let view = WKWebView(frame: .zero, configuration: c)
        view.navigationDelegate = context.coordinator
        view.uiDelegate = context.coordinator
        view.load(URLRequest(url: box.home))
        return view
    }

    func updateUIView(_ view: WKWebView, context: Context) {
        if context.coordinator.version != version { context.coordinator.version = version; view.reload() }
    }
    func makeCoordinator() -> Coordinator { Coordinator(self) }
    static func dismantleUIView(_ view: WKWebView, coordinator: Coordinator) { coordinator.stop(view) }

    @MainActor final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate, WKHTTPCookieStoreObserver {
        private let page: HomePage
        private var refused = false, watching = false
        var version: Int
        init(_ page: HomePage) { self.page = page; version = page.version }

        func stop(_ view: WKWebView) { view.configuration.websiteDataStore.httpCookieStore.remove(self) }

        func webView(_ view: WKWebView, respondTo challenge: URLAuthenticationChallenge) async -> (URLSession.AuthChallengeDisposition, URLCredential?) {
            let box = page.box
            let answer = await Task.detached { box.answer(challenge) }.value   // the system asks not to do it on the main thread
            if answer.0 == .cancelAuthenticationChallenge { refused = true }
            return answer
        }

        func webView(_ view: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
            guard let u = action.request.url else { return .cancel }
            let origin = "https://\(u.host()?.lowercased() ?? "")" + (u.port.map { $0 == 443 ? "" : ":\($0)" } ?? "")
            // Two addresses of the page that are for the application, after a tap only.
            if origin == page.box.origin, u.path().hasPrefix("/home/app/") {
                if action.navigationType == .linkActivated, action.targetFrame?.isMainFrame == true {
                    if u.path() == "/home/app/notifications" { page.notices() } else if u.path() == "/home/app/pair" { page.left() }
                }
                return .cancel
            }
            if u.scheme == "https", origin == page.box.origin, u.path().hasPrefix("/home/"), action.targetFrame != nil { return .allow }
            // Paperless and the others: in the browser, never here. Only after a tap: a page opens nothing by itself.
            if action.navigationType == .linkActivated, u.scheme == "https" || u.scheme == "http" { await UIApplication.shared.open(u) }
            return .cancel
        }

        func webView(_ view: WKWebView, didFinish navigation: WKNavigation!) {
            if !watching { watching = true; view.configuration.websiteDataStore.httpCookieStore.add(self) }
        }

        func webView(_ view: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
            if (error as NSError).domain == NSURLErrorDomain { page.failed(refused ? .refused : .unreachable) }
        }

        func webViewWebContentProcessDidTerminate(_ view: WKWebView) { view.reload() }

        /// The box takes the key back when the phone is disconnected, there or here: ask for a new code.
        func cookiesDidChange(in store: WKHTTPCookieStore) {
            Task { if await !store.allCookies().contains(where: { $0.name == Box.cookie && $0.domain == page.box.host }) { page.left() } }
        }

        func webView(_ view: WKWebView, decideMediaCapturePermissionsFor origin: WKSecurityOrigin, initiatedBy frame: WKFrameInfo, type: WKMediaCaptureType) async -> WKPermissionDecision {
            type == .camera && frame.isMainFrame && origin.host.lowercased() == page.box.host ? .grant : .deny   // iOS still asks, once
        }
    }
}
