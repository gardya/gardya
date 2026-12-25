import SwiftUI
import WebKit

@main
struct HeartholdApp: App {
    @State private var box: Box?
    @State private var problem: Problem?
    @State private var attempt = 0

    init() {
        Notices.prepare()
        #if DEBUG
        if ProcessInfo.processInfo.arguments.contains("-forget") { Box.forget(); Notices.stop() }   // tests
        #endif
        _box = State(initialValue: Box.load())
    }

    var body: some Scene {
        WindowGroup {
            if let box {
                if let problem {
                    ContentUnavailableView {
                        Label(problem == .refused ? "This is not your box" : "The box cannot be reached", systemImage: problem == .refused ? "lock.slash" : "wifi.slash")
                    } description: {
                        Text(problem == .refused ? "What answers at this address does not have the certificate of your box. Nothing was sent to it." : "Is this phone on the home Wi-Fi, and the box on?")
                    } actions: {
                        Button("Try again") { self.problem = nil; attempt += 1 }.buttonStyle(.borderedProminent)
                        Button("Connect again with a new code", action: forget)
                    }
                } else {
                    HomeScreen(box: box, failed: { problem = $0 }, left: forget).id(attempt)
                }
            } else {
                PairView { link in
                    let (new, cookies) = try await Box.pair(link)
                    let store = WKWebsiteDataStore.default()
                    await store.removeData(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(), modifiedSince: .distantPast)
                    for c in cookies { await store.httpCookieStore.setCookie(c) }
                    Notices.stop()   // another connection: to be asked for again
                    new.save()
                    box = new
                }
            }
        }
        .backgroundTask(.appRefresh(Notices.task)) { await Notices.wake() }
    }

    private func forget() { Notices.stop(); Box.forget(); problem = nil; box = nil }
}
