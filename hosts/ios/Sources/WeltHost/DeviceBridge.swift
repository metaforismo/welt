import Foundation

public enum WeltDeviceRefusalStatus: String, Sendable {
    case denied
    case restricted
    case unavailable
    case cancelled
    case error
}

/// Value-typed device service response: refusals are always structured values, never exceptions.
public struct WeltDeviceResult: @unchecked Sendable {
    public let ok: Bool
    public let value: Any?
    public let status: WeltDeviceRefusalStatus?
    public let reason: String?
    public let code: String?

    public static func ok(_ value: Any = NSNull()) -> WeltDeviceResult {
        WeltDeviceResult(ok: true, value: value, status: nil, reason: nil, code: nil)
    }

    public static func refused(
        status: WeltDeviceRefusalStatus,
        reason: String,
        code: String? = nil
    ) -> WeltDeviceResult {
        WeltDeviceResult(ok: false, value: nil, status: status, reason: reason, code: code)
    }

    public func toDictionary() -> [String: Any] {
        if ok {
            return ["ok": true, "value": value ?? NSNull()]
        }
        var d: [String: Any] = [
            "ok": false,
            "status": (status ?? .error).rawValue,
            "reason": reason ?? "Refused",
        ]
        if let code { d["code"] = code }
        return d
    }
}

public typealias WeltDeviceServiceHandler = @Sendable (_ method: String, _ args: [String: Any]) async -> WeltDeviceResult

/// Zero-framework central device registry. Only device services actually imported by the app
/// register into this table; unimported services compile to 0 bytes and return `.unavailable`.
public final class WeltDeviceRegistry: @unchecked Sendable {
    public static let shared = WeltDeviceRegistry()

    private let lock = NSLock()
    private var handlers: [String: WeltDeviceServiceHandler] = [:]
    private var nextSubId: Int32 = 1
    private var subscribers: [Int32: (service: String, event: String, callback: (String) -> Void)] = [:]

    public init() {}

    public func registerService(name: String, handler: @escaping WeltDeviceServiceHandler) {
        lock.withLock {
            handlers[name] = handler
        }
    }

    public func unregisterService(name: String) {
        lock.withLock {
            _ = handlers.removeValue(forKey: name)
        }
    }

    public func registeredServiceNames() -> [String] {
        lock.withLock { Array(handlers.keys).sorted() }
    }

    private func lookupHandler(name: String) -> WeltDeviceServiceHandler? {
        lock.withLock { handlers[name] }
    }

    public func invoke(service: String, method: String, args: [String: Any]) async -> WeltDeviceResult {
        guard let handler = lookupHandler(name: service) else {
            return .refused(
                status: .unavailable,
                reason: "Device service \"\(service)\" is not linked in this app.",
                code: "SERVICE_NOT_LINKED"
            )
        }
        return await handler(method, args)
    }

    public func subscribe(service: String, event: String, callback: @escaping (String) -> Void) -> Int32 {
        lock.withLock {
            let id = nextSubId
            nextSubId &+= 1
            if nextSubId <= 0 { nextSubId = 1 }
            subscribers[id] = (service, event, callback)
            return id
        }
    }

    public func unsubscribe(id: Int32) {
        lock.withLock {
            _ = subscribers.removeValue(forKey: id)
        }
    }

    public func emit(service: String, event: String, payload: [String: Any]) {
        let callbacks: [(String) -> Void] = lock.withLock {
            subscribers.values.compactMap { entry in
                entry.service == service && entry.event == event ? entry.callback : nil
            }
        }
        guard !callbacks.isEmpty,
              let data = try? JSONSerialization.data(withJSONObject: payload),
              let json = String(data: data, encoding: .utf8) else { return }
        for cb in callbacks {
            cb(json)
        }
    }
}
