import Foundation
import Network

/// Serves the Idle World site shipped in the app (Resources/site) on http://127.0.0.1:<port>, with
/// the files of a downloaded game update (SiteUpdater.overlay) in place of the app's own copies.
/// A fixed port keeps the page's origin, and so its saved storage, the same on every launch.
/// GET and HEAD only, with Range support: the game cache (main_file_cache.dat2, ~250 MB) is read
/// in slices by the world and the client. One request per connection (Connection: close).
final class LocalServer {
    static let shared = LocalServer()
    static let port: UInt16 = 48_765
    static var rootURL: URL { URL(string: "http://127.0.0.1:\(port)/")! }

    private let queue = DispatchQueue(label: "idle.localserver", qos: .userInitiated)
    private var listener: NWListener?
    /// The site folder; the server test (ios-idle/Tests) points it elsewhere.
    static var siteRootOverride: URL?
    private var siteRoot: URL { Self.siteRootOverride ?? Bundle.main.resourceURL!.appendingPathComponent("site", isDirectory: true) }
    /// Downloaded game update files served first (SiteUpdater); the test leaves it out.
    static var overlayProvider: () -> URL? = { nil }
    private var readyCallbacks: [() -> Void] = []
    private var isReady = false
    private let lock = NSLock()

    /// Starts listening (again, if iOS closed the socket while the app was away). `ready` runs on
    /// the main queue once the port answers.
    func start(ready: (() -> Void)? = nil) {
        lock.lock()
        if let ready { readyCallbacks.append(ready) }
        let running = listener != nil
        lock.unlock()
        if running { if isReady { fireReady() }; return }
        do {
            let parameters = NWParameters.tcp
            parameters.allowLocalEndpointReuse = true
            parameters.requiredLocalEndpoint = NWEndpoint.hostPort(host: "127.0.0.1", port: NWEndpoint.Port(rawValue: Self.port)!)
            let listener = try NWListener(using: parameters)
            listener.newConnectionHandler = { [weak self] connection in self?.handle(connection) }
            listener.stateUpdateHandler = { [weak self] state in
                guard let self else { return }
                switch state {
                case .ready:
                    self.isReady = true
                    self.fireReady()
                case .failed, .cancelled:
                    self.isReady = false
                    self.lock.lock(); self.listener = nil; self.lock.unlock()
                    // The port is taken for a moment (a quick relaunch): try again shortly.
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { self.start() }
                default: break
                }
            }
            lock.lock(); self.listener = listener; lock.unlock()
            listener.start(queue: queue)
        } catch {
            Log.write("server failed to start: \(error)")
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { self.start() }
        }
    }

    private func fireReady() {
        lock.lock()
        let callbacks = readyCallbacks
        readyCallbacks.removeAll()
        lock.unlock()
        DispatchQueue.main.async { callbacks.forEach { $0() } }
    }

    // MARK: - Requests

    private func handle(_ connection: NWConnection) {
        // Each connection on its own serial queue: one slow download never holds up the others.
        connection.start(queue: DispatchQueue(label: "idle.localserver.connection", qos: .userInitiated))
        receiveHeader(connection, buffer: Data())
    }

    private func receiveHeader(_ connection: NWConnection, buffer: Data) {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 64 * 1024) { [weak self] data, _, isComplete, error in
            guard let self else { return }
            var buffer = buffer
            if let data { buffer.append(data) }
            if let end = buffer.range(of: Data("\r\n\r\n".utf8)) {
                let head = String(decoding: buffer[buffer.startIndex..<end.lowerBound], as: UTF8.self)
                self.respond(connection, head: head)
            } else if isComplete || error != nil || buffer.count > 256 * 1024 {
                connection.cancel()
            } else {
                self.receiveHeader(connection, buffer: buffer)
            }
        }
    }

    private func respond(_ connection: NWConnection, head: String) {
        let lines = head.components(separatedBy: "\r\n")
        let parts = (lines.first ?? "").split(separator: " ")
        guard parts.count >= 2 else { return send(connection, status: "400 Bad Request", headers: [:], body: Data()) }
        let method = String(parts[0])
        var headers: [String: String] = [:]
        for line in lines.dropFirst() {
            guard let colon = line.firstIndex(of: ":") else { continue }
            headers[line[..<colon].lowercased()] = line[line.index(after: colon)...].trimmingCharacters(in: .whitespaces)
        }
        guard method == "GET" || method == "HEAD" else {
            return send(connection, status: "405 Method Not Allowed", headers: ["Allow": "GET, HEAD"], body: Data())
        }
        guard let file = resolve(String(parts[1])) else {
            return send(connection, status: "404 Not Found", headers: ["Content-Type": "text/plain"], body: Data("Not found".utf8))
        }
        let size = (try? FileManager.default.attributesOfItem(atPath: file.path)[.size] as? NSNumber)?.int64Value ?? 0
        var start: Int64 = 0
        var end: Int64 = max(0, size - 1)
        var status = "200 OK"
        var extra: [String: String] = [
            "Content-Type": Self.contentType(file.pathExtension),
            "Accept-Ranges": "bytes",
            "Access-Control-Allow-Origin": "*",
            // Read from the phone itself anyway; and a game update can change a file under the same name.
            "Cache-Control": "no-store",
        ]
        if let range = headers["range"], let parsed = Self.parseRange(range, size: size) {
            (start, end) = parsed
            status = "206 Partial Content"
            extra["Content-Range"] = "bytes \(start)-\(end)/\(size)"
        } else if headers["range"] != nil {
            return send(connection, status: "416 Range Not Satisfiable", headers: ["Content-Range": "bytes */\(size)"], body: Data())
        }
        let length = size == 0 ? 0 : end - start + 1
        extra["Content-Length"] = String(length)
        // Big files in the log (the world's packs; cache slices are many and small, so only whole files).
        if length > 4_000_000 { Log.write("serve \(method) \(parts[1]) \(length) bytes\(headers["range"].map { " range \($0)" } ?? "")") }
        let header = Self.headerData(status: status, headers: extra)
        if method == "HEAD" || length == 0 {
            return connection.send(content: header, contentContext: .finalMessage, isComplete: true, completion: .contentProcessed { _ in connection.cancel() })
        }
        guard let handle = try? FileHandle(forReadingFrom: file) else {
            return send(connection, status: "500 Internal Server Error", headers: [:], body: Data())
        }
        connection.send(content: header, contentContext: .defaultMessage, isComplete: true, completion: .contentProcessed { [weak self] error in
            guard error == nil else { try? handle.close(); return connection.cancel() }
            self?.stream(connection, handle: handle, offset: start, remaining: length,
                         label: length > 4_000_000 ? "\(parts[1])" : nil)
        })
    }

    /// Sends the file in 1 MB pieces, the next once the last is handed over, so a whole cache file
    /// never sits in memory. Every piece is sent as complete, so TCP delivers it at once.
    private func stream(_ connection: NWConnection, handle: FileHandle, offset: Int64, remaining: Int64, label: String? = nil) {
        let chunk = Int(min(remaining, 1 << 20))
        do {
            try handle.seek(toOffset: UInt64(offset))
            let data = try handle.read(upToCount: chunk) ?? Data()
            if data.isEmpty { try? handle.close(); return connection.cancel() }
            let left = remaining - Int64(data.count)
            let last = left <= 0
            connection.send(content: data, contentContext: last ? .finalMessage : .defaultMessage, isComplete: true,
                            completion: .contentProcessed { [weak self] error in
                if let error { Log.write("send failed: \(error)") }
                if last, let label { Log.write("sent \(label) whole\(error.map { " (error \($0))" } ?? "")") }
                if error != nil || last { try? handle.close(); connection.cancel(); return }
                self?.stream(connection, handle: handle, offset: offset + Int64(data.count), remaining: left, label: label)
            })
        } catch {
            Log.write("read failed: \(error)")
            try? handle.close()
            connection.cancel()
        }
    }

    private func send(_ connection: NWConnection, status: String, headers: [String: String], body: Data) {
        var all = headers
        all["Content-Length"] = String(body.count)
        var data = Self.headerData(status: status, headers: all)
        data.append(body)
        connection.send(content: data, contentContext: .finalMessage, isComplete: true, completion: .contentProcessed { _ in connection.cancel() })
    }

    /// The file for a request path, inside the site only; "/" and extensionless paths are the page.
    /// A downloaded game update's copy first, then the app's own.
    private func resolve(_ target: String) -> URL? {
        var path = target.split(separator: "?", maxSplits: 1).first.map(String.init) ?? "/"
        path = path.removingPercentEncoding ?? path
        if path.contains("..") { return nil }
        if path.hasSuffix("/") { path += "index.html" }
        let relative = String(path.drop(while: { $0 == "/" }))
        let roots = [Self.overlayProvider(), siteRoot].compactMap { $0 }
        for root in roots {
            let file = root.appendingPathComponent(relative)
            var isDirectory: ObjCBool = false
            if FileManager.default.fileExists(atPath: file.path, isDirectory: &isDirectory), !isDirectory.boolValue { return file }
        }
        if (relative as NSString).pathExtension.isEmpty {
            for root in roots {
                let page = root.appendingPathComponent("index.html")
                if FileManager.default.fileExists(atPath: page.path) { return page }
            }
        }
        return nil
    }

    // MARK: - Helpers

    static func headerData(status: String, headers: [String: String]) -> Data {
        var text = "HTTP/1.1 \(status)\r\nConnection: close\r\n"
        for (key, value) in headers { text += "\(key): \(value)\r\n" }
        text += "\r\n"
        return Data(text.utf8)
    }

    /// "bytes=a-b", "bytes=a-" or "bytes=-n" (one range), clamped to the file.
    static func parseRange(_ value: String, size: Int64) -> (Int64, Int64)? {
        guard size > 0, value.hasPrefix("bytes=") else { return nil }
        let spec = value.dropFirst(6).split(separator: ",").first.map(String.init) ?? ""
        let bounds = spec.split(separator: "-", maxSplits: 1, omittingEmptySubsequences: false).map { $0.trimmingCharacters(in: .whitespaces) }
        guard bounds.count == 2 else { return nil }
        if bounds[0].isEmpty {
            guard let suffix = Int64(bounds[1]), suffix > 0 else { return nil }
            return (max(0, size - suffix), size - 1)
        }
        guard let start = Int64(bounds[0]), start < size else { return nil }
        let end = bounds[1].isEmpty ? size - 1 : min(size - 1, Int64(bounds[1]) ?? (size - 1))
        return end >= start ? (start, end) : nil
    }

    static func contentType(_ ext: String) -> String {
        switch ext.lowercased() {
        case "html": return "text/html; charset=utf-8"
        case "js", "mjs": return "text/javascript; charset=utf-8"
        case "css": return "text/css; charset=utf-8"
        case "json", "webmanifest": return "application/json"
        case "wasm": return "application/wasm"
        case "png": return "image/png"
        case "jpg", "jpeg": return "image/jpeg"
        case "gif": return "image/gif"
        case "svg": return "image/svg+xml"
        case "ico": return "image/x-icon"
        case "woff": return "font/woff"
        case "woff2": return "font/woff2"
        case "ttf": return "font/ttf"
        case "mp3": return "audio/mpeg"
        case "ogg": return "audio/ogg"
        case "txt": return "text/plain; charset=utf-8"
        default: return "application/octet-stream"
        }
    }
}
