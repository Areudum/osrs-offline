import UIKit
import WebKit

/// Full-screen web view: first the boot page (port 3001, retried until Node is listening), which
/// moves on to the client (port 3000) once the game is up.
final class GameViewController: UIViewController, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
    private var webView: WKWebView!
    private let lightTap = UIImpactFeedbackGenerator(style: .light)
    private let mediumTap = UIImpactFeedbackGenerator(style: .medium)

    override func loadView() {
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        config.websiteDataStore = .default() // keeps the client's settings between launches
        // Tells the client it runs in this app (client/common/utils/DeviceUtil.ts isNativeApp).
        // "Mobile/15E148" is the part this replaces, kept so the client still sees a phone.
        let version = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "1"
        config.applicationNameForUserAgent = "Mobile/15E148 OSRSOfflineApp/\(version)"
        // The client asks for a vibration with webkit.messageHandlers.haptic.postMessage("tap" | "menu")
        // (client/game/input/haptics.ts). Held weakly: WKUserContentController retains its handlers.
        config.userContentController.add(WeakScriptHandler(self), name: "haptic")
        webView = WKWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.scrollView.isScrollEnabled = false
        webView.scrollView.bounces = false
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.isOpaque = false
        webView.backgroundColor = UIColor(red: 0.08, green: 0.07, blue: 0.05, alpha: 1)
        if #available(iOS 16.4, *) { webView.isInspectable = true }
        view = webView
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        loadStatusPage()
    }

    override var prefersStatusBarHidden: Bool { true }
    override var prefersHomeIndicatorAutoHidden: Bool { true }
    override var preferredScreenEdgesDeferringSystemGestures: UIRectEdge { .all }

    private func loadStatusPage() {
        webView.load(URLRequest(url: NodeRunner.statusURL, cachePolicy: .reloadIgnoringLocalCacheData))
    }

    // Node takes a moment to start listening: retry until the boot page answers.
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { [weak self] in self?.loadStatusPage() }
    }

    // The web content process can be killed under memory pressure: start again from the boot page.
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        loadStatusPage()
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
        guard message.name == "haptic" else { return }
        switch message.body as? String {
        case "menu": mediumTap.impactOccurred()
        default: lightTap.impactOccurred(intensity: 0.6)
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
