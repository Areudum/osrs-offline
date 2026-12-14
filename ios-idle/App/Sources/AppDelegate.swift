import UIKit

/// The Idle World app (ios-idle/README.md): starts the local server and shows the game.
@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    var window: UIWindow?
    private var game: GameViewController? { window?.rootViewController as? GameViewController }

    func application(_ application: UIApplication,
                     didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        Log.startSession()
        SiteUpdater.shared.prepareForLaunch() // the game version for this run, before anything loads
        LocalServer.overlayProvider = { SiteUpdater.shared.overlay }
        LocalServer.shared.start()
        let window = UIWindow(frame: UIScreen.main.bounds)
        window.rootViewController = GameViewController()
        window.makeKeyAndVisible()
        self.window = window
        application.isIdleTimerDisabled = true
        return true
    }

    /// Going to the background: save, and copy the save to Documents, while iOS still gives the app time.
    func applicationDidEnterBackground(_ application: UIApplication) {
        var task: UIBackgroundTaskIdentifier = .invalid
        let finish = {
            guard task != .invalid else { return }
            application.endBackgroundTask(task)
            task = .invalid
        }
        task = application.beginBackgroundTask(withName: "save", expirationHandler: finish)
        guard let game else { return finish() }
        game.saveForBackground { finish() }
    }

    func applicationWillEnterForeground(_ application: UIApplication) {
        game?.resumeFromBackground()
    }

    func applicationDidBecomeActive(_ application: UIApplication) {
        game?.becameActive()
    }
}
