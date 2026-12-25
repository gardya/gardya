import BackgroundTasks
import UIKit
import UserNotifications

/// The messages of the box, without Apple nor any relay: this phone asks its box, at home or through the VPN.
/// iOS alone decides when the application may look while it is closed: perhaps a few times a day, perhaps not at all. It is said to the
/// household when they turn this on, and the application looks each time it is opened, so that a message is late but not lost.
@MainActor enum Notices {
    nonisolated static let task = "org.hearthold.app.notices"
    private static let wanted = "notices", shown = "notice"
    private static let presenter = Presenter()
    private static var looking = false
    private static var center: UNUserNotificationCenter { .current() }

    static var on: Bool { UserDefaults.standard.bool(forKey: wanted) }

    static func prepare() { center.delegate = presenter }

    enum Start { case done, denied, failed }

    /// The phone agrees first, then the box.
    static func start(_ box: Box) async -> Start {
        guard (try? await center.requestAuthorization(options: [.alert, .sound])) == true else { return .denied }
        let lang = Bundle.main.preferredLocalizations.first == "fr" ? "fr" : "en"
        guard let r = try? await box.post("push", ["app": true, "lang": lang]), r.code == 200 else { return .failed }
        UserDefaults.standard.set(true, forKey: wanted)
        schedule()
        return .done
    }

    /// This phone asks no more, whatever the box answers.
    static func end(_ box: Box) async {
        stop()
        _ = try? await box.post("push", ["off": true])
    }

    static func stop() {
        UserDefaults.standard.removeObject(forKey: wanted)
        BGTaskScheduler.shared.cancel(taskRequestWithIdentifier: task)
        center.removeDeliveredNotifications(withIdentifiers: [shown])
    }

    /// A wish: not before an hour, and when iOS wants. Refused in the simulator, or when the owner of the phone turned it off.
    static func schedule() {
        guard on else { return }
        let r = BGAppRefreshTaskRequest(identifier: task)
        r.earliestBeginDate = Date(timeIntervalSinceNow: 3600)
        try? BGTaskScheduler.shared.submit(r)
    }

    /// Woken by iOS, for a few seconds.
    static func wake() async {
        schedule()
        if let box = Box.load() { await look(box) }
    }

    static func look(_ box: Box) async {
        guard on, !looking else { return }
        looking = true
        defer { looking = false }
        // Refused in the settings of the phone: nothing is taken for seen.
        guard await center.notificationSettings().authorizationStatus == .authorized, let r = try? await box.post("push", ["poll": true]) else { return }
        if r.code == 401 { return stop() }   // this phone was disconnected
        guard r.code == 200, let notice = (try? JSONSerialization.jsonObject(with: r.body) as? [String: Any])?["notice"] as? [String: Any],
              let title = notice["title"] as? String, let body = notice["body"] as? String, let keys = notice["keys"] as? [String] else { return }
        let c = UNMutableNotificationContent()
        c.title = title
        c.body = body
        c.sound = .default
        // The same name: announced again, it replaces.
        do { try await center.add(UNNotificationRequest(identifier: shown, content: c, trigger: nil)) } catch { return }
        _ = try? await box.post("push", ["seen": keys])
    }

    /// Shown too when the application is open: the page does not tell the problems of the box.
    private final class Presenter: NSObject, UNUserNotificationCenterDelegate {
        func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async -> UNNotificationPresentationOptions { [.banner, .list, .sound] }
    }
}
