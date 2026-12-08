import CryptoKit
import Foundation

// Runs the app's LocalServer on the Mac build machine (.github/workflows/ios-idle.yml) and checks
// what the game needs from it: big files arrive whole (the world's 31 MB pack once stalled at 0%),
// two at once, byte ranges (the 250 MB cache), the page for "/" and unknown paths, 404s.
//   swiftc ios-idle/App/Sources/LocalServer.swift ios-idle/App/Sources/Log.swift ios-idle/Tests/ServerTest/main.swift -o servertest

let fm = FileManager.default
let root = fm.temporaryDirectory.appendingPathComponent("idle-servertest-\(getpid())", isDirectory: true)
try? fm.removeItem(at: root)
try! fm.createDirectory(at: root.appendingPathComponent("idle"), withIntermediateDirectories: true)

func random(_ count: Int) -> Data {
    var data = Data(count: count)
    data.withUnsafeMutableBytes { buffer in
        var generator = SystemRandomNumberGenerator()
        let words = buffer.bindMemory(to: UInt64.self)
        for i in 0..<words.count { words[i] = generator.next() }
    }
    return data
}
func sha(_ data: Data) -> String { SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined() }

let page = Data("<!doctype html><title>Idle World</title>".utf8)
let big1 = random(31 * 1_048_576 + 12_345)
let big2 = random(37 * 1_048_576 + 7)
try! page.write(to: root.appendingPathComponent("index.html"))
try! big1.write(to: root.appendingPathComponent("idle/server.test.pack"))
try! big2.write(to: root.appendingPathComponent("idle/cache.test.pack"))
try! Data().write(to: root.appendingPathComponent("empty.json"))

LocalServer.siteRootOverride = root
var failures = 0
func check(_ ok: Bool, _ what: String) {
    print(ok ? "ok   \(what)" : "FAIL \(what)")
    if !ok { failures += 1 }
}

let session: URLSession = {
    let config = URLSessionConfiguration.ephemeral
    config.timeoutIntervalForRequest = 20
    config.timeoutIntervalForResource = 60
    return URLSession(configuration: config)
}()

func get(_ path: String, range: String? = nil, method: String = "GET") async -> (Int, [AnyHashable: Any], Data) {
    var request = URLRequest(url: URL(string: "http://127.0.0.1:\(LocalServer.port)\(path)")!)
    request.httpMethod = method
    if let range { request.setValue(range, forHTTPHeaderField: "Range") }
    do {
        let (data, response) = try await session.data(for: request)
        let http = response as! HTTPURLResponse
        return (http.statusCode, http.allHeaderFields, data)
    } catch {
        print("     \(method) \(path): \(error)")
        return (0, [:], Data())
    }
}

func curl(_ path: String) -> String {
    let process = Process()
    process.executableURL = URL(fileURLWithPath: "/usr/bin/curl")
    process.arguments = ["-s", "--max-time", "60", "http://127.0.0.1:\(LocalServer.port)\(path)", "-o", "-"]
    let pipe = Pipe()
    process.standardOutput = pipe
    try! process.run()
    let data = pipe.fileHandleForReading.readDataToEndOfFile()
    process.waitUntilExit()
    return sha(data)
}

LocalServer.shared.start {
    Task.detached {
        let started = Date()
        let (status, _, body) = await get("/")
        check(status == 200 && body == page, "GET / is the page")

        async let a = get("/idle/server.test.pack")
        async let b = get("/idle/cache.test.pack")
        let (ra, rb) = await (a, b)
        check(ra.0 == 200 && ra.2.count == big1.count && sha(ra.2) == sha(big1), "31 MB file whole and intact (\(ra.2.count) bytes)")
        check(rb.0 == 200 && rb.2.count == big2.count && sha(rb.2) == sha(big2), "37 MB file whole and intact, at the same time (\(rb.2.count) bytes)")
        check(curl("/idle/server.test.pack") == sha(big1), "curl gets the 31 MB file intact")

        let (rs, rh, rbody) = await get("/idle/cache.test.pack", range: "bytes=5000000-5000099")
        check(rs == 206 && rbody == big2.subdata(in: 5_000_000..<5_000_100), "byte range (206, 100 bytes)")
        check((rh["Content-Range"] as? String) == "bytes 5000000-5000099/\(big2.count)", "Content-Range header")
        let (ts, _, tbody) = await get("/idle/cache.test.pack", range: "bytes=-10")
        check(ts == 206 && tbody == big2.suffix(10), "suffix range")
        let (os, _, obody) = await get("/idle/server.test.pack", range: "bytes=30000000-")
        check(os == 206 && obody == big1.subdata(in: 30_000_000..<big1.count), "open range to the end")
        let (bs, _, _) = await get("/idle/server.test.pack", range: "bytes=999999999-")
        check(bs == 416, "range past the end: 416")

        let (hs, hh, hbody) = await get("/idle/server.test.pack", method: "HEAD")
        check(hs == 200 && hbody.isEmpty && (hh["Content-Length"] as? String) == String(big1.count), "HEAD: size, no body")
        let (es, _, ebody) = await get("/empty.json")
        check(es == 200 && ebody.isEmpty, "empty file")
        let (ss, _, sbody) = await get("/login")
        check(ss == 200 && sbody == page, "unknown page path: the page")
        let (ns, _, _) = await get("/missing.js")
        check(ns == 404, "missing file: 404")
        let (xs, _, _) = await get("/../etc/passwd")
        check(xs == 404 || xs == 400, "no way out of the site")

        // Many small requests in a row, like the client's start.
        var allOk = true
        for _ in 0..<200 { if await get("/").0 != 200 { allOk = false; break } }
        check(allOk, "200 small requests")

        print(String(format: "%@ in %.1f s", failures == 0 ? "all passed" : "\(failures) failed", Date().timeIntervalSince(started)))
        try? fm.removeItem(at: root)
        exit(failures == 0 ? 0 : 1)
    }
}
DispatchQueue.main.asyncAfter(deadline: .now() + 180) { print("FAIL timed out"); exit(1) }
dispatchMain()
