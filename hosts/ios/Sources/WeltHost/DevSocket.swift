import Foundation

public struct WeltDevUpdate: Sendable {
    public enum Kind: String, Sendable {
        case bundle
        case fastRefresh = "fast_refresh"
        case reload
    }
    public let kind: Kind
    public let moduleId: String
    public let code: String
    public let hash: String
}

/// Connects over a local WebSocket / HTTP endpoint to the Mac dev server to fetch bundles
/// and receive live fast-refresh updates while keeping React state intact.
public final class WeltDevClient: NSObject, URLSessionWebSocketDelegate {
    public var onUpdate: ((WeltDevUpdate) -> Void)?
    public var onStatusChange: ((String) -> Void)?

    private let serverBaseURL: URL
    private var session: URLSession?
    private var socketTask: URLSessionWebSocketTask?
    private var isStopped = false

    public init(serverURL: URL) {
        self.serverBaseURL = serverURL
        super.init()
    }

    public func fetchInitialBundle(completion: @escaping (Result<String, Error>) -> Void) {
        let bundleURL = serverBaseURL.appendingPathComponent("bundle.js")
        var req = URLRequest(url: bundleURL)
        req.cachePolicy = .reloadIgnoringLocalCacheData
        URLSession.shared.dataTask(with: req) { data, response, error in
            if let error {
                completion(.failure(error))
                return
            }
            guard let http = response as? HTTPURLResponse, http.statusCode == 200,
                  let data, let text = String(data: data, encoding: .utf8) else {
                completion(.failure(NSError(domain: "WeltDevClient", code: 1, userInfo: [
                    NSLocalizedDescriptionKey: "Failed to load bundle from \(bundleURL.absoluteString)"
                ])))
                return
            }
            completion(.success(text))
        }.resume()
    }

    public func connectSocket() {
        isStopped = false
        var comps = URLComponents(url: serverBaseURL, resolvingAgainstBaseURL: false)
        comps?.scheme = (serverBaseURL.scheme == "https") ? "wss" : "ws"
        comps?.path = "/__welt_ws"
        guard let wsURL = comps?.url else { return }

        let config = URLSessionConfiguration.default
        let sess = URLSession(configuration: config, delegate: self, delegateQueue: nil)
        self.session = sess
        let task = sess.webSocketTask(with: wsURL)
        self.socketTask = task
        task.resume()
        receiveNext()
    }

    public func disconnect() {
        isStopped = true
        socketTask?.cancel(with: .goingAway, reason: nil)
        socketTask = nil
        session?.invalidateAndCancel()
        session = nil
    }

    public func sendLog(level: String, message: String) {
        guard let socketTask else { return }
        let payload: [String: String] = ["type": "log", "level": level, "message": message]
        if let data = try? JSONSerialization.data(withJSONObject: payload),
           let text = String(data: data, encoding: .utf8) {
            socketTask.send(.string(text)) { _ in }
        }
    }

    private func receiveNext() {
        guard !isStopped, let task = socketTask else { return }
        task.receive { [weak self] result in
            guard let self, !self.isStopped else { return }
            switch result {
            case .success(let message):
                self.handleMessage(message)
                self.receiveNext()
            case .failure:
                self.onStatusChange?("disconnected")
                // Retry after 1s while dev server restarts
                DispatchQueue.global().asyncAfter(deadline: .now() + 1.0) { [weak self] in
                    guard let self, !self.isStopped else { return }
                    self.connectSocket()
                }
            }
        }
    }

    private func handleMessage(_ message: URLSessionWebSocketTask.Message) {
        let data: Data
        switch message {
        case .string(let s):
            data = Data(s.utf8)
        case .data(let d):
            data = d
        @unknown default:
            return
        }
        guard let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let typeStr = obj["type"] as? String,
              let kind = WeltDevUpdate.Kind(rawValue: typeStr) else {
            return
        }
        let update = WeltDevUpdate(
            kind: kind,
            moduleId: obj["moduleId"] as? String ?? "bundle.js",
            code: obj["code"] as? String ?? "",
            hash: obj["hash"] as? String ?? ""
        )
        onUpdate?(update)
    }

    public func urlSession(_ session: URLSession, webSocketTask: URLSessionWebSocketTask, didOpenWithProtocol protocol: String?) {
        onStatusChange?("connected")
    }
}
