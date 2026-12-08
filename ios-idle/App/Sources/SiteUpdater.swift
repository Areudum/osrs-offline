import CryptoKit
import Foundation

/// Game updates without a new app build. The game (the site in Resources/site) can be replaced by a
/// newer one published on GitHub Pages (web/idle/scripts/build-site.mjs --app --update, under app/):
///
/// - Both carry app-manifest.json: every file but the game cache, with its sha256.
/// - When the world is up (and again after an hour away), the app fetches the published manifest. If
///   it's newer, it downloads only the files that differ from what the app already has, checks each
///   one's sha256, and keeps them as a version folder in Application Support: an overlay, served in
///   place of the app's own copy of those files (LocalServer).
/// - The new version is used from the next start of the game (or at once, from the in-game note).
///   Until its world has come up once, it's on trial: two starts that never get there and the app
///   goes back to its own copy.
/// - Offline, or anything goes wrong: nothing changes, the game runs as it is.
/// - A new app build (SideStore update) brings its own copy: older overlays are dropped.
final class SiteUpdater {
    static let shared = SiteUpdater()
    static let remoteBase = URL(string: "https://areudum.github.io/osrs-offline/app/")!
    /// Raise when the Swift side changes in a way the page relies on; a published site names the
    /// oldest one it works with (manifest minShell) and older apps skip it.
    static let shellVersion = 1

    struct Manifest: Codable {
        let format: Int
        let version: String
        let cache: String?
        let minShell: Int?
        let files: [String: Entry]
    }

    struct Entry: Codable {
        let sha256: String
        let size: Int64
    }

    private struct State: Codable {
        var bundleVersion: String
        var active: String?
        var pending: String?
        var confirmed = true
        var attempts = 0
    }

    let bundleRoot = Bundle.main.resourceURL!.appendingPathComponent("site", isDirectory: true)
    private let root: URL
    private let lock = NSLock()
    private var state: State?
    private var bundled: Manifest?
    private var overlayDir: URL?
    private var checking = false
    private var lastCheck: Date?

    /// A version was downloaded and is ready to use (its size in bytes). Runs on the main queue.
    var onUpdateReady: ((String, Int64) -> Void)?

    private init() {
        let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        root = support.appendingPathComponent("site-updates", isDirectory: true)
        try? FileManager.default.createDirectory(at: versionsDir, withIntermediateDirectories: true)
        var url = root
        var values = URLResourceValues()
        values.isExcludedFromBackup = true // downloadable again; the save itself is backed up
        try? url.setResourceValues(values)
    }

    private var versionsDir: URL { root.appendingPathComponent("versions", isDirectory: true) }
    private var stateURL: URL { root.appendingPathComponent("state.json") }
    private func dir(_ version: String) -> URL { versionsDir.appendingPathComponent(version, isDirectory: true) }

    /// The overlay for this run (nil: the app's own copy only). Read by LocalServer for every request.
    var overlay: URL? {
        lock.lock(); defer { lock.unlock() }
        return overlayDir
    }

    /// The version the game runs now, for logs.
    var runningVersion: String {
        lock.lock(); defer { lock.unlock() }
        return state?.active ?? bundled?.version ?? "bundled"
    }

    // MARK: - Launch

    /// Before the page loads: picks the version to run (a downloaded one moves in here).
    func prepareForLaunch() {
        lock.lock(); defer { lock.unlock() }
        bundled = Self.readManifest(bundleRoot.appendingPathComponent("app-manifest.json"))
        guard let bundled else { overlayDir = nil; return }
        var state = Self.readState(stateURL) ?? State(bundleVersion: bundled.version)
        if state.bundleVersion != bundled.version {
            // A new app build: its own copy is the newest we know of.
            NSLog("[idle] app build changed (\(state.bundleVersion) -> \(bundled.version)); dropping downloaded versions")
            state = State(bundleVersion: bundled.version)
        }
        if let pending = state.pending, pending != state.active, Self.exists(dir(pending)) {
            state.active = pending
            state.confirmed = false
            state.attempts = 0
        }
        state.pending = nil
        if let active = state.active, !state.confirmed {
            state.attempts += 1
            if state.attempts > 2 {
                NSLog("[idle] version \(active) never started its world; back to the app's own copy")
                state.active = nil
                state.confirmed = true
                state.attempts = 0
            }
        }
        if let active = state.active, !Self.exists(dir(active)) { state.active = nil; state.confirmed = true }
        self.state = state
        save()
        overlayDir = state.active.map(dir)
        cleanUp()
        NSLog("[idle] game version \(state.active ?? "\(bundled.version) (app's own)")")
    }

    /// The page's world came up: this version works. Then looks for a newer one.
    func worldReady() {
        lock.lock()
        if state?.active != nil, state?.confirmed == false {
            state?.confirmed = true
            state?.attempts = 0
            save()
        }
        lock.unlock()
        check()
    }

    /// The world failed to start. On a version still on trial: back to the app's own copy now.
    /// Returns true when the page should load again.
    func worldFailed() -> Bool {
        lock.lock(); defer { lock.unlock() }
        guard let active = state?.active, state?.confirmed == false else { return false }
        NSLog("[idle] version \(active) failed to start its world; back to the app's own copy")
        state?.active = nil
        state?.confirmed = true
        state?.attempts = 0
        save()
        overlayDir = nil
        return true
    }

    /// The in-game "Restart now": the downloaded version moves in for the next page load.
    func applyPendingNow() -> Bool {
        lock.lock(); defer { lock.unlock() }
        guard let pending = state?.pending, Self.exists(dir(pending)) else { return false }
        state?.active = pending
        state?.pending = nil
        state?.confirmed = false
        state?.attempts = 1
        save()
        overlayDir = dir(pending)
        return true
    }

    /// Back from the background: look again if the last look was over an hour ago.
    func checkIfStale() {
        lock.lock()
        let last = lastCheck
        lock.unlock()
        if let last, Date().timeIntervalSince(last) < 3600 { return }
        check()
    }

    // MARK: - Checking and downloading

    func check() {
        lock.lock()
        guard !checking, let bundled, let current = state else { lock.unlock(); return }
        checking = true
        lastCheck = Date()
        let have = current.pending ?? current.active ?? bundled.version
        let activeDir = current.active.map(dir)
        lock.unlock()
        Task.detached(priority: .utility) { [self] in
            defer { lock.lock(); checking = false; lock.unlock() }
            do {
                guard let result = try await download(have: have, bundled: bundled, activeDir: activeDir) else { return }
                let (version, bytes) = result
                lock.lock()
                state?.pending = version
                save()
                lock.unlock()
                NSLog("[idle] game version \(version) downloaded (\(bytes) bytes); used from the next start")
                DispatchQueue.main.async { self.onUpdateReady?(version, bytes) }
            } catch {
                NSLog("[idle] update check failed: \(error)")
            }
        }
    }

    /// Fetches the published manifest and, if it's a newer version this app can run, its changed
    /// files. Returns the version and bytes downloaded, or nil when there's nothing to do.
    private func download(have: String, bundled: Manifest, activeDir: URL?) async throws -> (String, Int64)? {
        var request = URLRequest(url: Self.remoteBase.appendingPathComponent("app-manifest.json"),
                                 cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 20)
        request.setValue("no-cache", forHTTPHeaderField: "Cache-Control")
        let (data, response) = try await URLSession.shared.data(for: request)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { return nil }
        let remote = try JSONDecoder().decode(Manifest.self, from: data)
        guard remote.format == 1, remote.version != have, remote.version != bundled.version else { return nil }
        guard remote.cache == bundled.cache else {
            NSLog("[idle] version \(remote.version) needs another game cache; it comes with an app update")
            return nil
        }
        guard (remote.minShell ?? 1) <= Self.shellVersion else {
            NSLog("[idle] version \(remote.version) needs a newer app build")
            return nil
        }
        if Self.exists(dir(remote.version)) { return (remote.version, 0) } // downloaded earlier

        let fm = FileManager.default
        let staging = versionsDir.appendingPathComponent(remote.version + ".partial", isDirectory: true)
        try? fm.removeItem(at: staging)
        try fm.createDirectory(at: staging, withIntermediateDirectories: true)
        let activeManifest = activeDir.flatMap { Self.readManifest($0.appendingPathComponent("app-manifest.json")) }
        var bytes: Int64 = 0
        do {
            for (path, entry) in remote.files.sorted(by: { $0.key < $1.key }) {
                if bundled.files[path]?.sha256 == entry.sha256 { continue } // the app's own copy is the same
                guard !path.hasPrefix("/"), !path.contains("..") else { throw UpdateError.badPath(path) }
                let target = staging.appendingPathComponent(path)
                try fm.createDirectory(at: target.deletingLastPathComponent(), withIntermediateDirectories: true)
                if let activeDir, activeManifest?.files[path]?.sha256 == entry.sha256,
                   (try? fm.copyItem(at: activeDir.appendingPathComponent(path), to: target)) != nil {
                    continue // already downloaded for the version in use
                }
                let (temp, response) = try await URLSession.shared.download(from: Self.remoteBase.appendingPathComponent(path))
                guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw UpdateError.download(path) }
                guard try Self.sha256(of: temp) == entry.sha256 else {
                    try? fm.removeItem(at: temp)
                    throw UpdateError.checksum(path)
                }
                try? fm.removeItem(at: target)
                try fm.moveItem(at: temp, to: target)
                bytes += entry.size
            }
            try data.write(to: staging.appendingPathComponent("app-manifest.json"))
            let final = dir(remote.version)
            try? fm.removeItem(at: final)
            try fm.moveItem(at: staging, to: final)
        } catch {
            try? fm.removeItem(at: staging)
            throw error
        }
        return (remote.version, bytes)
    }

    enum UpdateError: Error {
        case badPath(String), download(String), checksum(String)
    }

    // MARK: - Helpers

    /// Keeps the version in use and the one waiting; everything else goes.
    private func cleanUp() {
        let keep = Set([state?.active, state?.pending].compactMap { $0 })
        for item in (try? FileManager.default.contentsOfDirectory(atPath: versionsDir.path)) ?? [] where !keep.contains(item) {
            try? FileManager.default.removeItem(at: versionsDir.appendingPathComponent(item))
        }
    }

    private func save() {
        guard let state, let data = try? JSONEncoder().encode(state) else { return }
        try? data.write(to: stateURL, options: .atomic)
    }

    private static func readState(_ url: URL) -> State? {
        guard let data = try? Data(contentsOf: url) else { return nil }
        return try? JSONDecoder().decode(State.self, from: data)
    }

    private static func readManifest(_ url: URL) -> Manifest? {
        guard let data = try? Data(contentsOf: url) else { return nil }
        return try? JSONDecoder().decode(Manifest.self, from: data)
    }

    private static func exists(_ url: URL) -> Bool {
        var isDirectory: ObjCBool = false
        return FileManager.default.fileExists(atPath: url.path, isDirectory: &isDirectory) && isDirectory.boolValue
    }

    private static func sha256(of url: URL) throws -> String {
        let handle = try FileHandle(forReadingFrom: url)
        defer { try? handle.close() }
        var hasher = SHA256()
        while let chunk = try handle.read(upToCount: 1 << 20), !chunk.isEmpty { hasher.update(data: chunk) }
        return hasher.finalize().map { String(format: "%02x", $0) }.joined()
    }
}
