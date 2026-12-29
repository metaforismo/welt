import Foundation
import JavaScriptCore

public struct WeltJSError: Error, Sendable {
    public let message: String
    public let file: String
    public let line: Int
    public let column: Int
    public let stack: String

    public init(message: String, file: String, line: Int, column: Int, stack: String) {
        self.message = message
        self.file = file
        self.line = line
        self.column = column
        self.stack = stack
    }
}

public protocol WeltJSEngineDelegate: AnyObject {
    func jsEngine(_ engine: WeltJSEngine, didReceiveCommit data: Data) -> (code: String, rowIndex: Int, reason: String)?
    func jsEngine(_ engine: WeltJSEngine, didLog level: String, message: String)
    func jsEngine(_ engine: WeltJSEngine, didEncounterError error: WeltJSError)
    func jsEngine(_ engine: WeltJSEngine, didLoadStyleBundle data: Data) -> String?
    func jsEngine(_ engine: WeltJSEngine, didSetTheme themeId: UInt16)
}

public extension WeltJSEngineDelegate {
    func jsEngine(_ engine: WeltJSEngine, didLoadStyleBundle data: Data) -> String? { nil }
    func jsEngine(_ engine: WeltJSEngine, didSetTheme themeId: UInt16) {}
}

/// Hosts JavaScriptCore on its own dedicated thread with a RunLoop, exposing console, timers,
/// fetch, binary commit submission, and structured error reporting (file + line).
public final class WeltJSEngine: NSObject {
    public weak var delegate: WeltJSEngineDelegate?
    public let isDevelopment: Bool

    private static let appSession: URLSession = {
        let config = URLSessionConfiguration.default
        config.urlCache = nil
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        config.httpCookieStorage = .shared
        return URLSession(configuration: config)
    }()

    private var thread: Thread?
    private var runLoop: CFRunLoop?
    private let readySem = DispatchSemaphore(value: 0)
    private var vm: JSVirtualMachine?
    private var context: JSContext?
    private var pendingEvalError: WeltJSError?
    private var stopped = false

    private var nextTimerId: Int32 = 1
    private var timers: [Int32: Timer] = [:]
    private let sqliteRegistry = WeltSqliteRegistry()
    private let bootTime = ProcessInfo.processInfo.systemUptime

    public init(isDevelopment: Bool = true) {
        self.isDevelopment = isDevelopment
        super.init()
    }

    public func start() {
        guard thread == nil else { return }
        let t = Thread { [weak self] in
            self?.threadMain()
        }
        t.name = "dev.welt.js"
        t.qualityOfService = .userInteractive
        self.thread = t
        t.start()
        readySem.wait()
    }

    public func stop() {
        guard !stopped else { return }
        stopped = true
        performOnJSThread { [weak self] in
            guard let self else { return }
            for (_, timer) in self.timers {
                timer.invalidate()
            }
            self.timers.removeAll()
            self.sqliteRegistry.closeAll()
            self.context = nil
            self.vm = nil
            if let rl = self.runLoop {
                CFRunLoopStop(rl)
            }
        }
    }

    public func performOnJSThread(_ block: @escaping () -> Void) {
        guard let rl = runLoop else { return }
        CFRunLoopPerformBlock(rl, CFRunLoopMode.defaultMode.rawValue, block)
        CFRunLoopWakeUp(rl)
    }

    public func evaluate(script: String, sourceURL: String = "bundle.js", completion: ((Result<String, WeltJSError>) -> Void)? = nil) {
        performOnJSThread { [weak self] in
            guard let self, let ctx = self.context else { return }
            ctx.exception = nil
            self.pendingEvalError = nil
            let url = URL(string: sourceURL) ?? URL(fileURLWithPath: sourceURL)
            let result = ctx.evaluateScript(script, withSourceURL: url)
            if let ex = ctx.exception {
                let err = Self.parseJSException(ex, fallbackFile: sourceURL)
                ctx.exception = nil
                self.pendingEvalError = nil
                self.delegate?.jsEngine(self, didEncounterError: err)
                completion?(.failure(err))
            } else if let err = self.pendingEvalError {
                self.pendingEvalError = nil
                completion?(.failure(err))
            } else {
                completion?(.success(result?.toString() ?? "undefined"))
            }
        }
    }

    public func dispatchEvent(slot: UInt32, gen: UInt32, eventName: String, payloadJSON: String = "{}") {
        performOnJSThread { [weak self] in
            guard let self, let ctx = self.context else { return }
            guard let fn = ctx.objectForKeyedSubscript("__weltOnEvent"), !fn.isUndefined else { return }
            fn.call(withArguments: [NSNumber(value: slot), NSNumber(value: gen), eventName, payloadJSON])
        }
    }

    public func updateEnvironment(_ envDict: [String: Any]) {
        performOnJSThread { [weak self] in
            guard let self, let ctx = self.context else { return }
            ctx.setObject(envDict, forKeyedSubscript: "__weltEnv" as NSString)
            if let fn = ctx.objectForKeyedSubscript("__weltOnEnvChange"), !fn.isUndefined {
                fn.call(withArguments: [envDict])
            }
        }
    }

    public func applyHotUpdate(moduleId: String, code: String, hash: String) {
        performOnJSThread { [weak self] in
            guard let self, let ctx = self.context else { return }
            if let fn = ctx.objectForKeyedSubscript("__weltApplyHotUpdate"), !fn.isUndefined {
                fn.call(withArguments: [moduleId, code, hash])
            } else {
                let url = URL(string: moduleId) ?? URL(fileURLWithPath: moduleId)
                ctx.evaluateScript(code, withSourceURL: url)
            }
        }
    }

    private func threadMain() {
        autoreleasepool {
            let rl = CFRunLoopGetCurrent()
            self.runLoop = rl
            let vm = JSVirtualMachine()
            let ctx = JSContext(virtualMachine: vm)!
            ctx.name = "WeltJS"
            self.vm = vm
            self.context = ctx

            ctx.exceptionHandler = { [weak self] _, exception in
                guard let self, let ex = exception else { return }
                let err = Self.parseJSException(ex, fallbackFile: "bundle.js")
                self.pendingEvalError = err
                self.delegate?.jsEngine(self, didEncounterError: err)
            }

            installRuntimeAPIs(into: ctx)

            // Keep the RunLoop alive until stop()
            let dummyPort = Port()
            RunLoop.current.add(dummyPort, forMode: .default)
            readySem.signal()

            while !stopped {
                autoreleasepool {
                    _ = CFRunLoopRunInMode(.defaultMode, 0.25, true)
                }
            }
            RunLoop.current.remove(dummyPort, forMode: .default)
        }
    }

    private func installRuntimeAPIs(into ctx: JSContext) {
        ctx.setObject(ctx.globalObject, forKeyedSubscript: "global" as NSString)
        ctx.setObject(ctx.globalObject, forKeyedSubscript: "self" as NSString)
        ctx.setObject(isDevelopment, forKeyedSubscript: "__DEV__" as NSString)

        // console
        let logBlock: @convention(block) (String, String) -> Void = { [weak self] level, msg in
            guard let self else { return }
            self.delegate?.jsEngine(self, didLog: level, message: msg)
        }
        ctx.setObject(logBlock, forKeyedSubscript: "__weltLog" as NSString)

        // performance.now()
        let nowBlock: @convention(block) () -> Double = { [weak self] in
            guard let self else { return 0 }
            return (ProcessInfo.processInfo.systemUptime - self.bootTime) * 1000.0
        }
        ctx.setObject(nowBlock, forKeyedSubscript: "__weltNow" as NSString)

        // Timers: setTimeout / setInterval / clearTimeout / clearInterval
        let setTimerBlock: @convention(block) (JSValue, Double, Bool) -> Int32 = { [weak self] cb, delayMs, repeats in
            guard let self else { return 0 }
            let id = self.nextTimerId
            self.nextTimerId &+= 1
            if self.nextTimerId <= 0 { self.nextTimerId = 1 }

            let managed = JSManagedValue(value: cb)
            self.vm?.addManagedReference(managed, withOwner: self)
            let interval = max(0.0, delayMs / 1000.0)
            let timer = Timer(timeInterval: repeats ? max(0.004, interval) : interval, repeats: repeats) { [weak self] _ in
                guard let self else { return }
                if !repeats {
                    self.timers.removeValue(forKey: id)
                }
                if let fn = managed?.value, !fn.isUndefined {
                    fn.call(withArguments: [])
                }
                if !repeats {
                    self.vm?.removeManagedReference(managed, withOwner: self)
                }
            }
            self.timers[id] = timer
            RunLoop.current.add(timer, forMode: .default)
            return id
        }
        ctx.setObject(setTimerBlock, forKeyedSubscript: "__weltSetTimer" as NSString)

        let clearTimerBlock: @convention(block) (Int32) -> Void = { [weak self] id in
            guard let self else { return }
            if let t = self.timers.removeValue(forKey: id) {
                t.invalidate()
            }
        }
        ctx.setObject(clearTimerBlock, forKeyedSubscript: "__weltClearTimer" as NSString)

        // Binary commit bridge: reads Uint8Array bytes directly from JSC memory
        let commitBlock: @convention(block) (JSValue) -> Any? = { [weak self] value in
            guard let self, let ctx = self.context else { return nil }
            let jsCtxRef = ctx.jsGlobalContextRef
            let objRef = value.jsValueRef
            var exc: JSValueRef?
            let typedType = JSValueGetTypedArrayType(jsCtxRef, objRef, &exc)
            let data: Data
            if typedType != kJSTypedArrayTypeNone, let obj = JSValueToObject(jsCtxRef, objRef, &exc) {
                let len = JSObjectGetTypedArrayByteLength(jsCtxRef, obj, &exc)
                let off = JSObjectGetTypedArrayByteOffset(jsCtxRef, obj, &exc)
                if len == 0 {
                    data = Data()
                } else if let basePtr = JSObjectGetTypedArrayBytesPtr(jsCtxRef, obj, &exc) {
                    data = Data(bytes: basePtr.advanced(by: off), count: len)
                } else {
                    return ["code": "INVALID_BUFFER", "rowIndex": -1, "reason": "Could not read TypedArray bytes"]
                }
            } else if value.isArray, let arr = value.toArray() as? [NSNumber] {
                data = Data(arr.map { $0.uint8Value })
            } else {
                return ["code": "INVALID_BUFFER", "rowIndex": -1, "reason": "Expected Uint8Array commit buffer"]
            }

            if let err = self.delegate?.jsEngine(self, didReceiveCommit: data) {
                return ["code": err.code, "rowIndex": err.rowIndex, "reason": err.reason]
            }
            return NSNull()
        }
        ctx.setObject(commitBlock, forKeyedSubscript: "__weltCommit" as NSString)

        // Cordwain CWHT v1 binary style bundle loader (loaded once; zero JS per state/theme change)
        let loadStyleBundleBlock: @convention(block) (JSValue) -> Any? = { [weak self] value in
            guard let self, let ctx = self.context else { return nil }
            let jsCtxRef = ctx.jsGlobalContextRef
            let objRef = value.jsValueRef
            var exc: JSValueRef?
            let typedType = JSValueGetTypedArrayType(jsCtxRef, objRef, &exc)
            let data: Data
            if typedType != kJSTypedArrayTypeNone, let obj = JSValueToObject(jsCtxRef, objRef, &exc) {
                let len = JSObjectGetTypedArrayByteLength(jsCtxRef, obj, &exc)
                let off = JSObjectGetTypedArrayByteOffset(jsCtxRef, obj, &exc)
                if len == 0 {
                    data = Data()
                } else if let basePtr = JSObjectGetTypedArrayBytesPtr(jsCtxRef, obj, &exc) {
                    data = Data(bytes: basePtr.advanced(by: off), count: len)
                } else {
                    return "Could not read CWHT TypedArray bytes"
                }
            } else if value.isArray, let arr = value.toArray() as? [NSNumber] {
                data = Data(arr.map { $0.uint8Value })
            } else {
                return "Expected Uint8Array CWHT bundle"
            }
            if let err = self.delegate?.jsEngine(self, didLoadStyleBundle: data) {
                return err
            }
            return NSNull()
        }
        ctx.setObject(loadStyleBundleBlock, forKeyedSubscript: "__weltLoadStyleBundle" as NSString)

        let setThemeBlock: @convention(block) (Int32) -> Void = { [weak self] tid in
            guard let self else { return }
            self.delegate?.jsEngine(self, didSetTheme: UInt16(clamping: max(0, tid)))
        }
        ctx.setObject(setThemeBlock, forKeyedSubscript: "__weltSetTheme" as NSString)

        // `"use native"` async Swift function bridge preserving file + line on errors
        let invokeNativeBlock: @convention(block) (String, String, JSValue, JSValue) -> Void = {
            [weak self] fnName, argsJSON, resolveFn, rejectFn in
            guard let self else { return }
            let managedResolve = JSManagedValue(value: resolveFn)
            let managedReject = JSManagedValue(value: rejectFn)
            self.vm?.addManagedReference(managedResolve, withOwner: self)
            self.vm?.addManagedReference(managedReject, withOwner: self)

            var parsedArgs: [Any] = []
            if let data = argsJSON.data(using: .utf8),
               let arr = try? JSONSerialization.jsonObject(with: data) as? [Any] {
                parsedArgs = arr
            }

            Task.detached(priority: .userInitiated) {
                let result = await WeltSwiftRegistry.shared.invokeNativeFunction(name: fnName, args: parsedArgs)
                self.performOnJSThread { [weak self] in
                    guard let self else { return }
                    switch result {
                    case .success(let value):
                        managedResolve?.value?.call(withArguments: [value])
                    case .failure(let err):
                        managedReject?.value?.call(withArguments: [err.toDictionary()])
                    }
                    self.vm?.removeManagedReference(managedResolve, withOwner: self)
                    self.vm?.removeManagedReference(managedReject, withOwner: self)
                }
            }
        }
        ctx.setObject(invokeNativeBlock, forKeyedSubscript: "__weltInvokeNative" as NSString)

        // Device services bridge: refusals always resolve as structured values, never exceptions
        let deviceCallBlock: @convention(block) (String, String, String, JSValue) -> Void = {
            [weak self] service, method, argsJSON, resolveFn in
            guard let self else { return }
            let managedResolve = JSManagedValue(value: resolveFn)
            self.vm?.addManagedReference(managedResolve, withOwner: self)

            var parsedArgs: [String: Any] = [:]
            if let data = argsJSON.data(using: .utf8),
               let dict = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
                parsedArgs = dict
            }

            Task.detached(priority: .userInitiated) {
                let res = await WeltDeviceRegistry.shared.invoke(service: service, method: method, args: parsedArgs)
                self.performOnJSThread { [weak self] in
                    guard let self else { return }
                    managedResolve?.value?.call(withArguments: [res.toDictionary()])
                    self.vm?.removeManagedReference(managedResolve, withOwner: self)
                }
            }
        }
        ctx.setObject(deviceCallBlock, forKeyedSubscript: "__weltDeviceCall" as NSString)

        let deviceSubBlock: @convention(block) (String, String, JSValue) -> Int32 = {
            [weak self] service, event, cb in
            guard let self else { return 0 }
            let managed = JSManagedValue(value: cb)
            self.vm?.addManagedReference(managed, withOwner: self)
            return WeltDeviceRegistry.shared.subscribe(service: service, event: event) { [weak self] payloadJSON in
                self?.performOnJSThread {
                    managed?.value?.call(withArguments: [payloadJSON])
                }
            }
        }
        ctx.setObject(deviceSubBlock, forKeyedSubscript: "__weltDeviceSubscribe" as NSString)

        let deviceUnsubBlock: @convention(block) (Int32) -> Void = { subId in
            WeltDeviceRegistry.shared.unsubscribe(id: subId)
        }
        ctx.setObject(deviceUnsubBlock, forKeyedSubscript: "__weltDeviceUnsubscribe" as NSString)

        // Native fetch backed by URLSession
        let fetchBlock: @convention(block) (String, String, [String: String], JSValue, JSValue, JSValue) -> Void = {
            [weak self] urlStr, method, headers, body, resolveFn, rejectFn in
            guard let self else { return }
            let managedResolve = JSManagedValue(value: resolveFn)
            let managedReject = JSManagedValue(value: rejectFn)
            self.vm?.addManagedReference(managedResolve, withOwner: self)
            self.vm?.addManagedReference(managedReject, withOwner: self)

            func finish(_ isOk: Bool, _ payload: Any) {
                self.performOnJSThread { [weak self] in
                    guard let self else { return }
                    if isOk {
                        managedResolve?.value?.call(withArguments: [payload])
                    } else {
                        managedReject?.value?.call(withArguments: [payload])
                    }
                    self.vm?.removeManagedReference(managedResolve, withOwner: self)
                    self.vm?.removeManagedReference(managedReject, withOwner: self)
                }
            }

            guard let url = URL(string: urlStr) else {
                finish(false, "Invalid URL: \(urlStr)")
                return
            }
            var req = URLRequest(url: url)
            req.httpMethod = method
            for (k, v) in headers {
                req.setValue(v, forHTTPHeaderField: k)
            }
            if !body.isNull && !body.isUndefined && method.uppercased() != "GET" && method.uppercased() != "HEAD" {
                req.httpBody = body.toString()?.data(using: .utf8)
            }
            let session = req.value(forHTTPHeaderField: "x-welt-app") == nil ? URLSession.shared : Self.appSession
            session.dataTask(with: req) { data, response, error in
                if let error {
                    finish(false, error.localizedDescription)
                    return
                }
                let http = response as? HTTPURLResponse
                let status = http?.statusCode ?? 200
                var respHeaders: [String: String] = [:]
                if let fields = http?.allHeaderFields {
                    for (k, v) in fields {
                        let name = String(describing: k).lowercased()
                        respHeaders[name] = name == "set-cookie" || name == "set-cookie2" ? "" : String(describing: v)
                    }
                }
                let text = data.flatMap { String(data: $0, encoding: .utf8) } ?? ""
                let b64 = data?.base64EncodedString() ?? ""
                finish(true, [
                    "status": status,
                    "ok": status >= 200 && status < 300,
                    "statusText": HTTPURLResponse.localizedString(forStatusCode: status),
                    "headers": respHeaders,
                    "bodyText": text,
                    "bodyBase64": b64,
                ] as [String: Any])
            }.resume()
        }
        ctx.setObject(fetchBlock, forKeyedSubscript: "__weltFetchNative" as NSString)

        // Report JS errors explicitly (e.g. from React ErrorBoundary or unhandled promise rejection)
        let reportErrBlock: @convention(block) (String, String, Int, Int, String) -> Void = { [weak self] msg, file, line, col, stack in
            guard let self else { return }
            self.delegate?.jsEngine(self, didEncounterError: WeltJSError(message: msg, file: file, line: line, column: col, stack: stack))
        }
        ctx.setObject(reportErrBlock, forKeyedSubscript: "__weltReportError" as NSString)

        // System SQLite3 bridge (runs off the main thread on a per-connection serial queue, bound params only)
        let sqliteOpenBlock: @convention(block) (String, JSValue) -> Void = { [weak self] filename, cb in
            guard let self else { return }
            let managed = JSManagedValue(value: cb)
            self.vm?.addManagedReference(managed, withOwner: self)
            DispatchQueue.global(qos: .userInitiated).async {
                let res = self.sqliteRegistry.open(filename: filename)
                self.performOnJSThread { [weak self] in
                    guard let self else { return }
                    switch res {
                    case .success(let handle):
                        managed?.value?.call(withArguments: [["ok": true, "handle": Int(handle)]])
                    case .failure(let err):
                        managed?.value?.call(withArguments: [["ok": false, "code": err.code, "error": err.message]])
                    }
                    self.vm?.removeManagedReference(managed, withOwner: self)
                }
            }
        }
        ctx.setObject(sqliteOpenBlock, forKeyedSubscript: "__weltSqliteOpen" as NSString)

        let sqliteExecBlock: @convention(block) (Int32, String, JSValue) -> Void = { [weak self] handle, sql, cb in
            guard let self else { return }
            let managed = JSManagedValue(value: cb)
            self.vm?.addManagedReference(managed, withOwner: self)
            guard let conn = self.sqliteRegistry.connection(for: handle) else {
                managed?.value?.call(withArguments: [["ok": false, "code": "CLOSED", "error": "SQLite handle not found."]])
                self.vm?.removeManagedReference(managed, withOwner: self)
                return
            }
            conn.exec(sql) { result in
                self.performOnJSThread { [weak self] in
                    guard let self else { return }
                    switch result {
                    case .success:
                        managed?.value?.call(withArguments: [["ok": true, "mainThread": conn.lastRanOnMainThread]])
                    case .failure(let err):
                        managed?.value?.call(withArguments: [["ok": false, "code": err.code, "error": err.message]])
                    }
                    self.vm?.removeManagedReference(managed, withOwner: self)
                }
            }
        }
        ctx.setObject(sqliteExecBlock, forKeyedSubscript: "__weltSqliteExec" as NSString)

        let sqliteQueryBlock: @convention(block) (Int32, String, String, JSValue) -> Void = { [weak self] handle, sql, paramsJSON, cb in
            guard let self else { return }
            let managed = JSManagedValue(value: cb)
            self.vm?.addManagedReference(managed, withOwner: self)
            guard let conn = self.sqliteRegistry.connection(for: handle) else {
                managed?.value?.call(withArguments: [["ok": false, "code": "CLOSED", "error": "SQLite handle not found."]])
                self.vm?.removeManagedReference(managed, withOwner: self)
                return
            }
            var parsed: [WeltSqlValue] = []
            if let data = paramsJSON.data(using: .utf8),
               let arr = try? JSONSerialization.jsonObject(with: data) as? [Any] {
                parsed = arr.map { WeltSqlValue.fromAny($0) }
            }
            conn.query(sql, params: parsed) { result in
                self.performOnJSThread { [weak self] in
                    guard let self else { return }
                    switch result {
                    case .success(let rows):
                        managed?.value?.call(withArguments: [["ok": true, "rows": rows, "mainThread": conn.lastRanOnMainThread]])
                    case .failure(let err):
                        managed?.value?.call(withArguments: [["ok": false, "code": err.code, "error": err.message]])
                    }
                    self.vm?.removeManagedReference(managed, withOwner: self)
                }
            }
        }
        ctx.setObject(sqliteQueryBlock, forKeyedSubscript: "__weltSqliteQuery" as NSString)

        let sqliteRunBlock: @convention(block) (Int32, String, String, JSValue) -> Void = { [weak self] handle, sql, paramsJSON, cb in
            guard let self else { return }
            let managed = JSManagedValue(value: cb)
            self.vm?.addManagedReference(managed, withOwner: self)
            guard let conn = self.sqliteRegistry.connection(for: handle) else {
                managed?.value?.call(withArguments: [["ok": false, "code": "CLOSED", "error": "SQLite handle not found."]])
                self.vm?.removeManagedReference(managed, withOwner: self)
                return
            }
            var parsed: [WeltSqlValue] = []
            if let data = paramsJSON.data(using: .utf8),
               let arr = try? JSONSerialization.jsonObject(with: data) as? [Any] {
                parsed = arr.map { WeltSqlValue.fromAny($0) }
            }
            conn.run(sql, params: parsed) { result in
                self.performOnJSThread { [weak self] in
                    guard let self else { return }
                    switch result {
                    case .success(let changes):
                        managed?.value?.call(withArguments: [["ok": true, "changes": changes, "mainThread": conn.lastRanOnMainThread]])
                    case .failure(let err):
                        managed?.value?.call(withArguments: [["ok": false, "code": err.code, "error": err.message]])
                    }
                    self.vm?.removeManagedReference(managed, withOwner: self)
                }
            }
        }
        ctx.setObject(sqliteRunBlock, forKeyedSubscript: "__weltSqliteRun" as NSString)

        let sqliteCloseBlock: @convention(block) (Int32, JSValue) -> Void = { [weak self] handle, cb in
            guard let self else { return }
            let managed = JSManagedValue(value: cb)
            self.vm?.addManagedReference(managed, withOwner: self)
            guard let conn = self.sqliteRegistry.remove(handle: handle) else {
                managed?.value?.call(withArguments: [["ok": true]])
                self.vm?.removeManagedReference(managed, withOwner: self)
                return
            }
            conn.close { result in
                self.performOnJSThread { [weak self] in
                    guard let self else { return }
                    switch result {
                    case .success:
                        managed?.value?.call(withArguments: [["ok": true, "mainThread": conn.lastRanOnMainThread]])
                    case .failure(let err):
                        managed?.value?.call(withArguments: [["ok": false, "code": err.code, "error": err.message]])
                    }
                    self.vm?.removeManagedReference(managed, withOwner: self)
                }
            }
        }
        ctx.setObject(sqliteCloseBlock, forKeyedSubscript: "__weltSqliteClose" as NSString)

        // Bootstrap standard JS shims on top of native primitives
        let bootstrap = """
        (function(g) {
          function fmt(args) {
            return Array.prototype.map.call(args, function(a) {
              if (typeof a === 'string') return a;
              try { return JSON.stringify(a); } catch (_) { return String(a); }
            }).join(' ');
          }
          g.console = {
            log: function() { __weltLog('log', fmt(arguments)); },
            info: function() { __weltLog('info', fmt(arguments)); },
            warn: function() { __weltLog('warn', fmt(arguments)); },
            error: function() { __weltLog('error', fmt(arguments)); },
            debug: function() { __weltLog('debug', fmt(arguments)); },
          };
          g.performance = { now: function() { return __weltNow(); } };
          g.setTimeout = function(fn, ms) {
            var extra = Array.prototype.slice.call(arguments, 2);
            return __weltSetTimer(function() { fn.apply(null, extra); }, Number(ms) || 0, false);
          };
          g.clearTimeout = function(id) { __weltClearTimer(id | 0); };
          g.setInterval = function(fn, ms) {
            var extra = Array.prototype.slice.call(arguments, 2);
            return __weltSetTimer(function() { fn.apply(null, extra); }, Number(ms) || 16, true);
          };
          g.clearInterval = function(id) { __weltClearTimer(id | 0); };
          g.requestAnimationFrame = function(cb) {
            return __weltSetTimer(function() { cb(__weltNow()); }, 16, false);
          };
          g.cancelAnimationFrame = function(id) { __weltClearTimer(id | 0); };
          if (typeof g.queueMicrotask !== 'function') {
            g.queueMicrotask = function(cb) { Promise.resolve().then(cb); };
          }
          g.fetch = function(input, init) {
            var url = typeof input === 'string' ? input : (input && input.url ? input.url : String(input));
            var opts = init || {};
            var method = (opts.method || 'GET').toUpperCase();
            var headers = {};
            if (opts.headers && typeof opts.headers === 'object') {
              Object.keys(opts.headers).forEach(function(k) { headers[k] = String(opts.headers[k]); });
            }
            if (opts.body != null && (method === 'GET' || method === 'HEAD')) {
              return Promise.reject(new TypeError('Request with GET/HEAD method cannot have body.'));
            }
            var body = opts.body != null ? String(opts.body) : null;
            return new Promise(function(resolve, reject) {
              __weltFetchNative(url, method, headers, body, function(raw) {
                resolve({
                  ok: !!raw.ok,
                  status: raw.status,
                  statusText: raw.statusText || '',
                  headers: {
                    get: function(name) { return raw.headers[String(name).toLowerCase()] || null; },
                    has: function(name) { return String(name).toLowerCase() in raw.headers; }
                  },
                  text: function() { return Promise.resolve(raw.bodyText); },
                  json: function() { return Promise.resolve().then(function() { return JSON.parse(raw.bodyText); }); },
                  arrayBuffer: function() {
                    return Promise.resolve().then(function() {
                      var bin = atob(raw.bodyBase64 || '');
                      var out = new Uint8Array(bin.length);
                      for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
                      return out.buffer;
                    });
                  }
                });
              }, function(errMsg) {
                reject(new Error(String(errMsg)));
              });
            });
          };
          if (typeof g.process === 'undefined') {
            g.process = { env: { NODE_ENV: g.__DEV__ ? 'development' : 'production' } };
          }
          if (typeof g.TextEncoder === 'undefined') {
            g.TextEncoder = function() {};
            g.TextEncoder.prototype.encode = function(str) {
              var utf8 = unescape(encodeURIComponent(String(str)));
              var arr = new Uint8Array(utf8.length);
              for (var i = 0; i < utf8.length; i++) arr[i] = utf8.charCodeAt(i);
              return arr;
            };
          }
          if (typeof g.TextDecoder === 'undefined') {
            g.TextDecoder = function() {};
            g.TextDecoder.prototype.decode = function(input) {
              if (!input) return '';
              var bytes = input instanceof Uint8Array ? input : new Uint8Array(input.buffer || input, input.byteOffset || 0, input.byteLength || 0);
              var s = '';
              for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
              return decodeURIComponent(escape(s));
            };
          }
          if (typeof g.atob === 'undefined') {
            var B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=';
            g.atob = function(str) {
              var s = String(str).replace(/=+$/, '');
              var out = '';
              for (var bc = 0, bs = 0, buffer, i = 0; (buffer = s.charAt(i++)); ) {
                buffer = B64.indexOf(buffer);
                if (~buffer) {
                  bs = bc % 4 ? bs * 64 + buffer : buffer;
                  if (bc++ % 4) out += String.fromCharCode(255 & (bs >> ((-2 * bc) & 6)));
                }
              }
              return out;
            };
          }
          if (typeof g.btoa === 'undefined') {
            var B64_ENC = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=';
            g.btoa = function(input) {
              var str = String(input);
              var output = '';
              for (var block = 0, charCode, i = 0, map = B64_ENC;
                   str.charAt(i | 0) || (map = '=', i % 1);
                   output += map.charAt(63 & block >> 8 - i % 1 * 8)) {
                charCode = str.charCodeAt(i += 3 / 4);
                block = block << 8 | charCode;
              }
              return output;
            };
          }
          g.__weltCreatePhoneSqliteDriver = function(filename) {
            var target = filename || 'welt.sqlite';
            var openPromise = new Promise(function(resolve, reject) {
              __weltSqliteOpen(String(target), function(res) {
                if (res && res.ok) resolve(res.handle);
                else reject(new Error((res && res.error) || 'Failed to open SQLite database.'));
              });
            });
            var txDepth = 0;
            var txChain = Promise.resolve();
            function encodeParams(params) {
              var list = Array.isArray(params) ? params : [];
              return JSON.stringify(list.map(function(v) {
                if (typeof v === 'bigint') return Number(v);
                if (v instanceof Uint8Array) {
                  var bin = '';
                  for (var i = 0; i < v.length; i++) bin += String.fromCharCode(v[i]);
                  return { __weltBlobBase64: g.btoa ? g.btoa(bin) : '' };
                }
                return v === undefined ? null : v;
              }));
            }
            function decodeRow(row) {
              var out = {};
              var keys = Object.keys(row || {});
              for (var i = 0; i < keys.length; i++) {
                var k = keys[i];
                var v = row[k];
                if (v && typeof v === 'object' && typeof v.__weltBlobBase64 === 'string') {
                  var bin = g.atob(v.__weltBlobBase64);
                  var bytes = new Uint8Array(bin.length);
                  for (var j = 0; j < bin.length; j++) bytes[j] = bin.charCodeAt(j);
                  out[k] = bytes;
                } else {
                  out[k] = v;
                }
              }
              return out;
            }
            function execSql(sql) {
              return openPromise.then(function(handle) {
                return new Promise(function(resolve, reject) {
                  __weltSqliteExec(handle, String(sql), function(res) {
                    if (res && res.ok) resolve();
                    else reject(new Error((res && res.error) || 'SQLite exec failed.'));
                  });
                });
              });
            }
            return {
              kind: 'phone-sqlite',
              exec: execSql,
              query: function(sql, params) {
                return openPromise.then(function(handle) {
                  return new Promise(function(resolve, reject) {
                    __weltSqliteQuery(handle, String(sql), encodeParams(params), function(res) {
                      if (res && res.ok) resolve((res.rows || []).map(decodeRow));
                      else reject(new Error((res && res.error) || 'SQLite query failed.'));
                    });
                  });
                });
              },
              run: function(sql, params) {
                return openPromise.then(function(handle) {
                  return new Promise(function(resolve, reject) {
                    __weltSqliteRun(handle, String(sql), encodeParams(params), function(res) {
                      if (res && res.ok) resolve({ changes: Number(res.changes || 0) });
                      else reject(new Error((res && res.error) || 'SQLite run failed.'));
                    });
                  });
                });
              },
              transaction: function(fn) {
                function runTx() {
                  var isOuter = txDepth === 0;
                  var sp = 'welt_sp_' + txDepth;
                  txDepth++;
                  return execSql(isOuter ? 'BEGIN IMMEDIATE' : 'SAVEPOINT ' + sp)
                    .then(function() { return Promise.resolve().then(fn); })
                    .then(function(val) {
                      return execSql(isOuter ? 'COMMIT' : 'RELEASE SAVEPOINT ' + sp).then(function() {
                        txDepth--;
                        return val;
                      });
                    }, function(err) {
                      return execSql(isOuter ? 'ROLLBACK' : 'ROLLBACK TO SAVEPOINT ' + sp).then(
                        function() { txDepth--; throw err; },
                        function() { txDepth--; throw err; }
                      );
                    });
                }
                if (txDepth > 0) return runTx();
                var next = txChain.then(runTx, runTx);
                txChain = next.then(function() {}, function() {});
                return next;
              },
              close: function() {
                return openPromise.then(function(handle) {
                  return new Promise(function(resolve, reject) {
                    __weltSqliteClose(handle, function(res) {
                      if (res && res.ok) resolve();
                      else reject(new Error((res && res.error) || 'SQLite close failed.'));
                    });
                  });
                });
              }
            };
          };
        })(globalThis);
        """
        ctx.evaluateScript(bootstrap, withSourceURL: URL(string: "welt-bootstrap.js"))
    }

    public static func parseJSException(_ ex: JSValue, fallbackFile: String) -> WeltJSError {
        let message = ex.toString() ?? "Unknown JavaScript error"
        let stack = ex.objectForKeyedSubscript("stack")?.toString() ?? ""
        var file = ex.objectForKeyedSubscript("sourceURL")?.toString() ?? fallbackFile
        var line = Int(ex.objectForKeyedSubscript("line")?.toInt32() ?? 0)
        var col = Int(ex.objectForKeyedSubscript("column")?.toInt32() ?? 0)

        // Parse JSC stack frame like "fn@app.js:42:13" or "app.js:42:13"
        if line <= 0 && !stack.isEmpty {
            let lines = stack.split(separator: "\n")
            for raw in lines {
                let s = String(raw)
                let afterAt = s.split(separator: "@", maxSplits: 1).last.map(String.init) ?? s
                let parts = afterAt.split(separator: ":")
                if parts.count >= 3,
                   let parsedLine = Int(parts[parts.count - 2]),
                   let parsedCol = Int(parts[parts.count - 1]) {
                    file = parts.dropLast(2).joined(separator: ":")
                    line = parsedLine
                    col = parsedCol
                    break
                }
            }
        }
        return WeltJSError(message: message, file: file, line: line, column: col, stack: stack)
    }
}
