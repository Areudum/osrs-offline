import Foundation

/// The app's log: Documents/idle-log.txt (Files: On My iPhone > Idle World), so a problem on the
/// phone can be read without a Mac. App events, and the page's errors and world log lines
/// (GameViewController "idleLog"). Kept to about the last 2 MB.
enum Log {
    private static let queue = DispatchQueue(label: "idle.log")
    private static var handle: FileHandle?
    private static let stamp: DateFormatter = {
        let f = DateFormatter()
        f.dateFormat = "yyyy-MM-dd HH:mm:ss.SSS"
        f.locale = Locale(identifier: "en_US_POSIX")
        return f
    }()

    static var url: URL {
        FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("idle-log.txt")
    }

    /// At launch: trims a long log to its last half and marks the new run.
    static func startSession() {
        queue.sync {
            let fm = FileManager.default
            if let size = (try? fm.attributesOfItem(atPath: url.path)[.size] as? NSNumber)?.intValue, size > 2_000_000,
               let data = try? Data(contentsOf: url) {
                try? data.suffix(1_000_000).write(to: url, options: .atomic)
            }
            if !fm.fileExists(atPath: url.path) { fm.createFile(atPath: url.path, contents: nil) }
            handle = try? FileHandle(forWritingTo: url)
            _ = try? handle?.seekToEnd()
        }
        let info = Bundle.main.infoDictionary
        write("==== app start \(info?["CFBundleShortVersionString"] as? String ?? "?") (\(info?["CFBundleVersion"] as? String ?? "?"))")
    }

    static func write(_ text: String) {
        NSLog("[idle] %@", text)
        let line = "\(stamp.string(from: Date())) \(text)\n"
        queue.async { try? handle?.write(contentsOf: Data(line.utf8)) }
    }
}
