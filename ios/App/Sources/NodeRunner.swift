import Foundation

/// Runs nodejs-mobile once per app launch on its own thread (Node cannot be restarted in-process).
/// The Node side is nodejs-project/main.js in the app bundle (ios/bootstrap/main.js in the repo).
final class NodeRunner {
    static let shared = NodeRunner()
    static let statusURL = URL(string: "http://127.0.0.1:3001/")!

    private var started = false

    func start() {
        guard !started else { return }
        started = true
        let documents = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        setenv("OSRS_DOCUMENTS", documents.path, 1)
        guard let main = Bundle.main.path(forResource: "main", ofType: "js", inDirectory: "nodejs-project") else {
            NSLog("[pocket] nodejs-project/main.js is missing from the app")
            return
        }
        // The world loads deep call stacks: give Node's thread a large stack, as the
        // nodejs-mobile samples do.
        let thread = Thread {
            NodeRunner.runNode(["node", "--preserve-symlinks", "--preserve-symlinks-main", main])
        }
        thread.stackSize = 16 * 1024 * 1024
        // The game's server runs the world on this thread: keep it on the fast cores, so it
        // answers the client promptly (a default-priority thread can be put on the slow ones).
        thread.qualityOfService = .userInteractive
        thread.name = "node"
        thread.start()
    }

    /// node_start wants one contiguous argv buffer, as the nodejs-mobile samples build it.
    private static func runNode(_ arguments: [String]) {
        let cStrings = arguments.map { Array($0.utf8CString) }
        let total = cStrings.reduce(0) { $0 + $1.count }
        let buffer = UnsafeMutablePointer<CChar>.allocate(capacity: total)
        var argv = [UnsafeMutablePointer<CChar>?]()
        var offset = 0
        for chars in cStrings {
            let start = buffer + offset
            chars.withUnsafeBufferPointer { start.initialize(from: $0.baseAddress!, count: chars.count) }
            argv.append(start)
            offset += chars.count
        }
        let code = argv.withUnsafeMutableBufferPointer { pointers in
            node_start(Int32(arguments.count), pointers.baseAddress)
        }
        NSLog("[pocket] node exited with code \(code)")
    }

    /// Asks the server to save every player (POST /save on the status port).
    func saveAll(done: @escaping () -> Void) {
        var request = URLRequest(url: NodeRunner.statusURL.appendingPathComponent("save"))
        request.httpMethod = "POST"
        request.timeoutInterval = 20
        URLSession.shared.dataTask(with: request) { _, _, _ in done() }.resume()
    }
}
