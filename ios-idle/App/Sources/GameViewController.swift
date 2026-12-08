import UIKit
import WebKit

/// The Idle World full screen: the site served by LocalServer, the world running inside the page
/// (web/idle). Keeps a copy of the save in Documents (SaveCopy) and hands it back to a page that
/// has lost its storage. Comes straight back if iOS closes the page for memory.
final class GameViewController: UIViewController, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
    private var webView: WKWebView!
    private let lightTap = UIImpactFeedbackGenerator(style: .light)
    private let mediumTap = UIImpactFeedbackGenerator(style: .medium)
    private var loaded = false

    override func loadView() {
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
        config.userContentController.addUserScript(WKUserScript(source: Self.logScript, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        installSaveScript(config.userContentController)
        webView = WKWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.scrollView.isScrollEnabled = false
        webView.scrollView.bounces = false
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.isOpaque = false
        webView.backgroundColor = .black
        if #available(iOS 16.4, *) { webView.isInspectable = true }
        view = webView
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        SiteUpdater.shared.onUpdateReady = { [weak self] _, bytes in self?.showUpdateNote(bytes: bytes) }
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
        webView.load(URLRequest(url: LocalServer.rootURL, cachePolicy: .reloadIgnoringLocalCacheData))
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
            self.webView.load(URLRequest(url: LocalServer.rootURL))
        }
    }

    // MARK: - Navigation

    // The server isn't up yet or restarted: try again shortly.
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { [weak self] in
            guard let self else { return }
            LocalServer.shared.start { self.webView.load(URLRequest(url: LocalServer.rootURL)) }
        }
    }

    // iOS closed the page (memory): open it again; the world signs you straight back in.
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        Log.write("web content process ended; reloading")
        LocalServer.shared.start { webView.load(URLRequest(url: LocalServer.rootURL)) }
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
        if message.name == "idleLog" {
            if let text = message.body as? String { Log.write("page " + text) }
            return
        }
        if message.name == "idleApp" {
            switch message.body as? String {
            case "world-ready": SiteUpdater.shared.worldReady()
            case "world-failed":
                if SiteUpdater.shared.worldFailed() { webView.load(URLRequest(url: LocalServer.rootURL)) }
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
