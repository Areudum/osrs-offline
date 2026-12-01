import UIKit

/// Starts the game server (Node, in the app) as early as possible, then shows the game.
@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    var window: UIWindow?

    func application(_ application: UIApplication,
                     didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        NodeRunner.shared.start()
        let window = UIWindow(frame: UIScreen.main.bounds)
        window.rootViewController = GameViewController()
        window.makeKeyAndVisible()
        self.window = window
        application.isIdleTimerDisabled = true
        return true
    }

    /// Going to the background: save every player while iOS still gives the app some time.
    func applicationDidEnterBackground(_ application: UIApplication) {
        var task: UIBackgroundTaskIdentifier = .invalid
        task = application.beginBackgroundTask(withName: "save") {
            application.endBackgroundTask(task)
            task = .invalid
        }
        NodeRunner.shared.saveAll {
            guard task != .invalid else { return }
            application.endBackgroundTask(task)
            task = .invalid
        }
    }
}
