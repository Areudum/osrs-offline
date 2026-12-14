import UIKit
import WebKit

/// The Idle World full screen: the site served by LocalServer, the world running inside the page
/// (web/idle). Keeps a copy of the save in Documents (SaveCopy) and hands it back to a page that
/// has lost its storage. Comes straight back if iOS closes the page for memory.
final class GameViewController: UIViewController, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
    private var webView: WKWebView!
    private let overlay = RecoveryOverlay(frame: .zero)
    private let lightTap = UIImpactFeedbackGenerator(style: .light)
    private let mediumTap = UIImpactFeedbackGenerator(style: .medium)
    private var loaded = false

    // Crash recovery (see "Recovery" below): every load of the page is one generation; timers and
    // retries of an older one do nothing.
    private var generation = 0
    private var loadedAt = Date()
    private var currentURL = LocalServer.rootURL
    private var currentNavigation: WKNavigation?
    private var drewThisPage = false
    private var lastHeartbeat: Date?
    /// Reloads since the page last drew: each waits longer, the second and later rebuild the web
    /// view, and after `maxAttempts` the player gets the restart button.
    private var attempts = 0
    private static let maxAttempts = 4
    private static let frameTimeout: TimeInterval = 25
    private static let heartbeatTimeout: TimeInterval = 15
    /// A recovery that came due while the app was away: done when it's back in front.
    private var pendingRecovery: (reason: String, counts: Bool)?
    private var heartbeatTimer: Timer?
    private var backFromBackground = false

    override func loadView() {
        let root = UIView(frame: UIScreen.main.bounds)
        root.backgroundColor = .black
        overlay.frame = root.bounds
        overlay.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        overlay.onRestart = { [weak self] in self?.restartFromScratch() }
        root.addSubview(overlay)
        view = root
        installWebView()
    }

    /// A new web view (at start, and to rebuild one whose page stopped answering), under the overlay.
    private func installWebView() {
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        config.websiteDataStore = .default() // the world's save and the client's settings
        // The client knows it runs in an app (client/common/utils/DeviceUtil.ts isNativeApp):
        // no "Add to Home Screen" hint. "Mobile/15E148" is the part this replaces.
        let version = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "1"
        config.applicationNameForUserAgent = "Mobile/15E148 OSRSOfflineApp/\(version) IdleWorldApp/\(version)"
        // Vibration: webkit.messageHandlers.haptic.postMessage("tap" | "menu") (client/game/input/haptics.ts).
        config.userContentController.add(WeakScriptHandler(self), name: "haptic")
        // The page's world came up or failed, and the update note's "Restart now" (idle-host.js, below).
        config.userContentController.add(WeakScriptHandler(self), name: "idleApp")
        // The page's errors, warnings and world log lines, into the log file (Log).
        config.userContentController.add(WeakScriptHandler(self), name: "idleLog")
        // The page draws ({type:"frame"}), is alive ({type:"heartbeat"}), used safe mode (idle-host.js AppWatch).
        config.userContentController.add(WeakScriptHandler(self), name: "idle")
        config.userContentController.addUserScript(WKUserScript(source: Self.logScript, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        installSaveScript(config.userContentController)
        let webView = WKWebView(frame: view.bounds, configuration: config)
        webView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.scrollView.isScrollEnabled = false
        webView.scrollView.bounces = false
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.isOpaque = false
        webView.backgroundColor = .black
        if #available(iOS 16.4, *) { webView.isInspectable = true }
        view.insertSubview(webView, belowSubview: overlay)
        self.webView = webView
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        SiteUpdater.shared.onUpdateReady = { [weak self] _, bytes in self?.showUpdateNote(bytes: bytes) }
        overlay.showLoading("Starting the game…")
        heartbeatTimer = Timer.scheduledTimer(withTimeInterval: 5, repeats: true) { [weak self] _ in self?.checkHeartbeat() }
        LocalServer.shared.start { [weak self] in self?.loadGame() }
    }

    override var prefersStatusBarHidden: Bool { true }
    override var prefersHomeIndicatorAutoHidden: Bool { true }
    override var preferredScreenEdgesDeferringSystemGestures: UIRectEdge { .all }

    /// Forwards console warnings/errors, uncaught errors and the loading screen's stages to "idleLog".
    private static let logScript = """
    (function(){
      var h=window.webkit&&window.webkit.messageHandlers&&window.webkit.messageHandlers.idleLog; if(!h) return;
      function send(level,args){ try{ h.postMessage(level+' '+Array.prototype.map.call(args,function(a){
        if(a&&a.stack) return a.stack; if(typeof a==='object'){ try{return JSON.stringify(a)}catch(e){} } return String(a); }).join(' ').slice(0,4000)); }catch(e){} }
      ['error','warn','info'].forEach(function(level){ var orig=console[level]; console[level]=function(){ send(level,arguments); return orig.apply(console,arguments); }; });
      var log=console.log; console.log=function(){ var t=arguments[0]; if(typeof t==='string'&&t.indexOf('[world]')===0) send('log',arguments); return log.apply(console,arguments); };
      window.addEventListener('error',function(e){ send('uncaught',[e.message+' @ '+e.filename+':'+e.lineno]); });
      window.addEventListener('unhandledrejection',function(e){ send('rejection',[e.reason]); });
      var last=''; setInterval(function(){ var el=document.getElementById('idle-boot'); var t=el?el.textContent.trim().slice(0,200):''; if(t&&t!==last){ last=t; send('screen',[t]); } }, 1000);
    })();
    """

    private func loadGame() {
        guard !loaded else { return }
        loaded = true
        load(LocalServer.rootURL, cachePolicy: .reloadIgnoringLocalCacheData)
    }

    /// Every load of the page goes through here: a new generation, and the frame watchdog for it.
    private func load(_ url: URL, cachePolicy: URLRequest.CachePolicy = .useProtocolCachePolicy) {
        generation += 1
        loadedAt = Date()
        drewThisPage = false
        lastHeartbeat = nil
        currentURL = url
        currentNavigation = webView.load(URLRequest(url: url, cachePolicy: cachePolicy))
        let loading = generation
        DispatchQueue.main.asyncAfter(deadline: .now() + Self.frameTimeout) { [weak self] in
            guard let self, self.generation == loading, !self.drewThisPage else { return }
            // A page from before these messages never sends them: only pages known to are timed.
            guard Self.pageReportsFrames else { return self.overlay.hide() }
            Log.write("watchdog: no frame \(Int(Self.frameTimeout)) s after loading")
            self.recover("no frame after loading", counts: true)
        }
    }

    /// The Documents copy, offered to the page before its world boots (idle-host.js restores it only
    /// when the page's own storage holds no save).
    private func installSaveScript(_ controller: WKUserContentController) {
        guard let json = SaveCopy.read(),
              let literal = try? String(decoding: JSONEncoder().encode(json), as: UTF8.self) else { return }
        controller.addUserScript(WKUserScript(source: "window.__IDLE_APP_SAVE__=\(literal);",
                                              injectionTime: .atDocumentStart, forMainFrameOnly: true))
    }

    // MARK: - App lifecycle (AppDelegate)

    /// Going to the background: the page saves (its visibilitychange also suspends the run), then
    /// the whole save is copied to Documents. `done` runs when it's finished or failed.
    func saveForBackground(done: @escaping () -> Void) {
        guard loaded else { return done() }
        webView.callAsyncJavaScript("return window.__idleWorld ? await window.__idleWorld.exportSave() : null",
                                    arguments: [:], in: nil, in: .page) { result in
            if case .success(let value) = result, let json = value as? String, !json.isEmpty {
                SaveCopy.write(json)
            }
            done()
        }
    }

    /// Back in the foreground: the server may have lost its socket while away.
    func resumeFromBackground() {
        LocalServer.shared.start()
        SiteUpdater.shared.checkIfStale()
        backFromBackground = true
    }

    /// Active again after the background (AppDelegate): iOS may have ended the page while away, or
    /// left it unable to answer. Reload it then (not a crash: pages are closed in the background
    /// all the time).
    func becameActive() {
        guard backFromBackground else { return }
        backFromBackground = false
        guard loaded else { return }
        if lastHeartbeat != nil { lastHeartbeat = Date() } // heartbeats stopped while away
        if let pending = pendingRecovery {
            pendingRecovery = nil
            Log.write("foreground: doing the recovery that came due while away (\(pending.reason))")
            return recover(pending.reason, counts: pending.counts)
        }
        guard !overlay.isShowingRestart else { return }
        if webView.url == nil {
            Log.write("foreground: the page is gone; reloading")
            return recover("page gone after the background", counts: false)
        }
        let checking = generation
        var answered = false
        webView.evaluateJavaScript("1") { [weak self] _, error in
            answered = true
            guard let self, self.generation == checking, error != nil else { return }
            Log.write("foreground: the page didn't answer (\(error!.localizedDescription)); reloading")
            self.recover("no answer after the background", counts: false, rebuild: true)
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 5) { [weak self] in
            guard let self, !answered, self.generation == checking else { return }
            Log.write("foreground: the page didn't answer in 5 s; rebuilding it")
            self.recover("no answer after the background", counts: false, rebuild: true)
        }
    }

    // MARK: - Game updates (SiteUpdater)

    /// A small note over the game: an update is ready, used from the next start, or now.
    private func showUpdateNote(bytes: Int64) {
        let size = bytes > 0 ? " (\(max(1, bytes / 1_000_000)) MB)" : ""
        let script = """
        (function(){
          var old=document.getElementById('idle-app-update'); if(old) old.remove();
          var d=document.createElement('div'); d.id='idle-app-update';
          d.style.cssText='position:fixed;left:50%;transform:translateX(-50%);top:calc(env(safe-area-inset-top) + 8px);z-index:2147483647;background:#3e3529;border:2px solid #000;box-shadow:inset 0 0 0 1px #5a5245;color:#ff981f;font:13px/1.35 Verdana,sans-serif;padding:8px 10px;border-radius:4px;max-width:92vw;display:flex;gap:8px;align-items:center';
          var t=document.createElement('span'); t.textContent='Game update downloaded\(size). It is used the next time the app starts.';
          var b=document.createElement('button'); b.textContent='Restart now';
          b.style.cssText='background:#2f6b2f;color:#fff;border:1px solid #000;padding:6px 8px;border-radius:3px;font:inherit;white-space:nowrap';
          b.onclick=function(){ d.remove(); window.webkit.messageHandlers.idleApp.postMessage('apply-update'); };
          var x=document.createElement('button'); x.textContent='Later';
          x.style.cssText='background:#5a5245;color:#ff981f;border:1px solid #000;padding:6px 8px;border-radius:3px;font:inherit';
          x.onclick=function(){ d.remove(); };
          d.appendChild(t); d.appendChild(b); d.appendChild(x); document.body.appendChild(d);
          setTimeout(function(){ if(d.isConnected) d.remove(); }, 20000);
        })();
        """
        webView.evaluateJavaScript(script)
    }

    /// "Restart now": save, switch to the downloaded version and load the page again.
    private func applyUpdateNow() {
        saveForBackground { [weak self] in
            guard let self, SiteUpdater.shared.applyPendingNow() else { return }
            self.load(LocalServer.rootURL)
        }
    }

    // MARK: - Navigation

    // The server isn't up yet or restarted: try again shortly (the same address, crash note included).
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        // A load replaced by a newer one is cancelled: only the page's own load is retried.
        guard navigation === currentNavigation, (error as NSError).code != NSURLErrorCancelled else { return }
        let url = currentURL
        let failed = generation
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { [weak self] in
            guard let self, self.generation == failed, webView === self.webView else { return }
            LocalServer.shared.start { self.load(url) }
        }
    }

    // A page from before the frame messages: the overlay leaves once it has loaded.
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard !Self.pageReportsFrames else { return }
        let loading = generation
        DispatchQueue.main.asyncAfter(deadline: .now() + 1) { [weak self] in
            guard let self, self.generation == loading else { return }
            self.overlay.hide()
        }
    }

    // iOS closed the page (memory): open it again; the world signs you straight back in.
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        guard webView === self.webView else { return }
        if UIApplication.shared.applicationState == .background {
            // Not a crash at a spot: the page was put away. Reloaded when the app is back.
            Log.write("web content process ended in the background; reloading when back")
            overlay.showLoading("Reloading the game…")
            pendingRecovery = pendingRecovery ?? (reason: "page ended in the background", counts: false)
            return
        }
        Log.write("web content process ended; reloading")
        recover("web content process ended", counts: true)
    }

    // MARK: - Recovery

    /// The page has reported a frame once: from then on, pages are expected to (an older bundled
    /// site never does, and gets no frame watchdog).
    private static var pageReportsFrames: Bool {
        get { UserDefaults.standard.bool(forKey: "idle.pageReportsFrames") }
        set { UserDefaults.standard.set(newValue, forKey: "idle.pageReportsFrames") }
    }

    /// Brings the page back: the overlay at once, then a reload after a wait that grows with each
    /// try (the second and later ones in a new web view), and after a few the restart button.
    /// `counts`: a crash where the player was, passed to the page (`?crash=...&crashes=N`) so its
    /// safe mode (web/idle/host/idle-host.js Crash) starts at the hub after repeated ones.
    private func recover(_ reason: String, counts: Bool, rebuild: Bool = false) {
        generation += 1
        drewThisPage = false
        lastHeartbeat = nil
        if UIApplication.shared.applicationState == .background {
            pendingRecovery = (reason: reason, counts: counts || (pendingRecovery?.counts ?? false))
            overlay.showLoading("Reloading the game…")
            Log.write("recover: \(reason); waiting until the app is back")
            return
        }
        if counts { CrashCount.add() }
        attempts += 1
        if attempts > Self.maxAttempts {
            Log.write("recover: \(reason); \(Self.maxAttempts) reloads didn't bring the page back, showing the restart button")
            overlay.showRestart()
            return
        }
        let delays: [TimeInterval] = [0, 2, 5, 10]
        let delay = delays[min(attempts - 1, delays.count - 1)]
        let fresh = rebuild || attempts >= 2
        Log.write("recover: \(reason); try \(attempts) of \(Self.maxAttempts) in \(Int(delay)) s\(fresh ? ", new web view" : "") (crashes in 10 min: \(CrashCount.recent))")
        overlay.showLoading("Reloading the game…")
        let scheduled = generation
        DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak self] in
            guard let self, self.generation == scheduled else { return }
            if fresh { self.rebuildWebView() }
            LocalServer.shared.start { [weak self] in
                guard let self, self.generation == scheduled else { return }
                self.load(self.recoveryURL(reason))
            }
        }
    }

    /// The root page, telling it why it was reloaded and how many crashes the app counted.
    private func recoveryURL(_ reason: String) -> URL {
        var parts = URLComponents(url: LocalServer.rootURL, resolvingAgainstBaseURL: false)!
        parts.queryItems = [URLQueryItem(name: "crash", value: reason), URLQueryItem(name: "crashes", value: String(CrashCount.recent))]
        return parts.url ?? LocalServer.rootURL
    }

    /// Throws the web view (and its content process) away and makes a new one.
    private func rebuildWebView() {
        Log.write("recover: rebuilding the web view")
        if let old = webView {
            old.navigationDelegate = nil
            old.uiDelegate = nil
            old.stopLoading()
            old.configuration.userContentController.removeAllScriptMessageHandlers()
            old.removeFromSuperview()
        }
        installWebView()
    }

    /// "Tap to restart the game": a new web view, the reloads counted again from the start.
    private func restartFromScratch() {
        Log.write("recover: restart tapped")
        attempts = 0
        generation += 1
        overlay.showLoading("Starting the game…")
        rebuildWebView()
        LocalServer.shared.start { [weak self] in
            guard let self else { return }
            self.load(self.recoveryURL("restart tapped"))
        }
    }

    /// The page sends a heartbeat every few seconds while it draws (idle-host.js AppWatch); timed
    /// once the game has drawn its login screen or the world. None for
    /// `heartbeatTimeout` while the app is in front: the page is frozen or black, start it again.
    private func checkHeartbeat() {
        guard let last = lastHeartbeat, UIApplication.shared.applicationState == .active,
              Date().timeIntervalSince(last) > Self.heartbeatTimeout else { return }
        Log.write("watchdog: no heartbeat for \(Int(Date().timeIntervalSince(last))) s; the page is frozen")
        recover("page stopped drawing", counts: true, rebuild: true)
    }

    private func pageMessage(_ body: [String: Any]) {
        switch body["type"] as? String {
        case "frame":
            if !drewThisPage {
                drewThisPage = true
                Self.pageReportsFrames = true
                Log.write("page drawing (\(body["stage"] as? String ?? "?")) \(String(format: "%.1f", Date().timeIntervalSince(loadedAt))) s after loading")
                attempts = 0
                overlay.hide()
            } else if let stage = body["stage"] as? String {
                Log.write("page drawing (\(stage)) \(String(format: "%.1f", Date().timeIntervalSince(loadedAt))) s after loading")
            }
            // Heartbeats are timed from the game's first frame on, not over the loading (a long
            // script start there must not read as a frozen page).
            if (body["stage"] as? String) != "boot" { lastHeartbeat = Date() }
        case "heartbeat":
            if lastHeartbeat != nil { lastHeartbeat = Date() }
        case "safe-mode":
            // The page started at the hub: the next crash starts a new count.
            Log.write("page used safe mode; crash count cleared")
            CrashCount.clear()
        default: break
        }
    }

    // Links out of the game (a wiki page) open in Safari, not over the game.
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if let url = navigationAction.request.url, let host = url.host, host != "127.0.0.1",
           url.scheme == "http" || url.scheme == "https", navigationAction.targetFrame?.isMainFrame ?? true {
            UIApplication.shared.open(url)
            return decisionHandler(.cancel)
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = navigationAction.request.url { UIApplication.shared.open(url) }
        return nil
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler() })
        present(alert, animated: true)
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(false) })
        alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(true) })
        present(alert, animated: true)
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        if message.name == "idle" {
            // Only the current page: a replaced one can't stand in for it.
            if message.webView === webView, let body = message.body as? [String: Any] { pageMessage(body) }
            return
        }
        if message.name == "idleLog" {
            if let text = message.body as? String { Log.write("page " + text) }
            return
        }
        if message.name == "idleApp" {
            switch message.body as? String {
            case "world-ready": SiteUpdater.shared.worldReady()
            case "world-failed":
                if SiteUpdater.shared.worldFailed() { load(LocalServer.rootURL) }
            case "apply-update": applyUpdateNow()
            default: break
            }
            return
        }
        guard message.name == "haptic" else { return }
        switch message.body as? String {
        case "menu": mediumTap.impactOccurred()
        default: lightTap.impactOccurred(intensity: 0.6)
        }
    }
}

/// Crashes the app saw where the player was (the page ended or stopped drawing while in front),
/// kept across launches: a force-closed app still counts the one before it.
enum CrashCount {
    private static let key = "idle.crashTimes"
    private static let window: TimeInterval = 10 * 60

    static var recent: Int {
        let now = Date().timeIntervalSince1970
        return (UserDefaults.standard.array(forKey: key) as? [Double] ?? []).filter { now - $0 < window }.count
    }

    static func add() {
        let now = Date().timeIntervalSince1970
        let kept = (UserDefaults.standard.array(forKey: key) as? [Double] ?? []).filter { now - $0 < window }
        UserDefaults.standard.set(kept + [now], forKey: key)
    }

    static func clear() { UserDefaults.standard.removeObject(forKey: key) }
}

/// The save's copy in Documents (Files: On My iPhone > Idle World), written each time the app goes
/// to the background. Included in the iPhone's iCloud or computer backups.
enum SaveCopy {
    static var url: URL {
        FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("idle-world-save.json")
    }

    static func read() -> String? {
        guard let data = try? Data(contentsOf: url), !data.isEmpty else { return nil }
        return String(data: data, encoding: .utf8)
    }

    static func write(_ json: String) {
        do {
            try Data(json.utf8).write(to: url, options: .atomic)
        } catch {
            Log.write("save copy failed: \(error)")
        }
    }
}

/// Forwards script messages without the content controller keeping the view controller alive.
private final class WeakScriptHandler: NSObject, WKScriptMessageHandler {
    weak var target: WKScriptMessageHandler?
    init(_ target: WKScriptMessageHandler) { self.target = target }
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        target?.userContentController(controller, didReceive: message)
    }
}
