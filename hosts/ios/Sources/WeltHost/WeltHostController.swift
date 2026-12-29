#if canImport(UIKit)
import QuartzCore
import UIKit
import WeltProtocol

public struct WeltHostOptions {
    public var bundleScript: String?
    public var devServerURL: URL?
    public var isDevelopment: Bool
    public var diagnosticsPort: UInt16?
    public var launchStartUptime: TimeInterval
    public var address: String?
    public var updater: WeltUpdater?

    public init(
        bundleScript: String? = nil,
        devServerURL: URL? = nil,
        isDevelopment: Bool = true,
        diagnosticsPort: UInt16? = nil,
        launchStartUptime: TimeInterval = ProcessInfo.processInfo.systemUptime,
        updater: WeltUpdater? = nil,
        address: String? = nil
    ) {
        self.bundleScript = bundleScript
        self.devServerURL = devServerURL
        self.isDevelopment = isDevelopment
        self.diagnosticsPort = diagnosticsPort
        self.launchStartUptime = launchStartUptime
        self.updater = updater
        self.address = address
    }
}

/// Top-level UIViewController hosting one Welt app: dedicated JavaScriptCore thread,
/// atomic main-thread UIKit commits, Rust CSS Flexbox + CoreText layout, system traits,
/// red screen in development, dev socket fast refresh, and optional simulator diagnostics.
public final class WeltHostViewController: UIViewController, WeltJSEngineDelegate {
    public let options: WeltHostOptions
    public let jsEngine: WeltJSEngine
    public let viewTree = WeltViewTree()

    private var devClient: WeltDevClient?
    private var diagServer: WeltDiagnosticsServer?
    private var redScreenVC: WeltRedScreenViewController?

    private var firstFrameRecorded = false
    private var firstFrameMs: Double = 0
    private var firstFramePhysFootprintBytes: UInt64 = 0
    private var firstFrameResidentBytes: UInt64 = 0
    private var commitCount: Int = 0
    private var lastCommitApplyMs: Double = 0
    private var logs: [[String: String]] = []

    public init(options: WeltHostOptions) {
        self.options = options
        self.jsEngine = WeltJSEngine(isDevelopment: options.isDevelopment, address: options.address)
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { nil }

    deinit {
        NotificationCenter.default.removeObserver(self)
        devClient?.disconnect()
        diagServer?.stop()
        jsEngine.stop()
    }

    public override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground

        viewTree.rootContainerView = view
        viewTree.hostViewController = self
        viewTree.emitEvent = { [weak self] slot, gen, eventName, payload in
            self?.jsEngine.dispatchEvent(slot: slot, gen: gen, eventName: eventName, payloadJSON: payload)
        }

        jsEngine.delegate = self
        jsEngine.start()
        WeltDeviceBootstrap.registerEnabledServices()

        installSystemObservers()
        syncTraitsToEngine()

        if let port = options.diagnosticsPort {
            let server = WeltDiagnosticsServer(port: port) { [weak self] method, path, body in
                guard let self else { return (500, Data("{\"error\":\"deallocated\"}".utf8)) }
                return self.handleDiagRequest(method: method, path: path, body: body)
            }
            self.diagServer = server
            server.start()
        }

        bootApplication()
    }

    public override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        viewTree.layoutNow(bounds: view.bounds.size)
        syncTraitsToEngine()
    }

    public override func viewSafeAreaInsetsDidChange() {
        super.viewSafeAreaInsetsDidChange()
        syncTraitsToEngine()
    }

    public override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
        super.traitCollectionDidChange(previousTraitCollection)
        syncTraitsToEngine()
        viewTree.refreshTraits()
    }

    // MARK: - Boot & Dev Socket

    private func bootApplication() {
        if let devURL = options.devServerURL {
            let client = WeltDevClient(serverURL: devURL)
            client.onUpdate = { [weak self] update in
                guard let self else { return }
                DispatchQueue.main.async {
                    self.dismissRedScreen()
                }
                switch update.kind {
                case .fastRefresh:
                    self.jsEngine.applyHotUpdate(moduleId: update.moduleId, code: update.code, hash: update.hash)
                case .bundle, .reload:
                    self.jsEngine.evaluate(script: update.code, sourceURL: update.moduleId)
                }
            }
            self.devClient = client
            client.connectSocket()
            client.fetchInitialBundle { [weak self] result in
                guard let self else { return }
                switch result {
                case .success(let code):
                    self.jsEngine.evaluate(script: code, sourceURL: devURL.appendingPathComponent("bundle.js").absoluteString)
                case .failure(let err):
                    if let embedded = self.options.bundleScript {
                        self.jsEngine.evaluate(script: embedded, sourceURL: "bundle.js")
                    } else {
                        self.presentDevError(WeltJSError(message: err.localizedDescription, file: "dev-server", line: 0, column: 0, stack: ""))
                    }
                }
            }
        } else if let script = options.bundleScript {
            jsEngine.evaluate(script: script, sourceURL: "bundle.js")
        }
    }

    // MARK: - System Traits & Keyboard

    private func installSystemObservers() {
        let nc = NotificationCenter.default
        nc.addObserver(self, selector: #selector(handleContentSizeChange), name: UIContentSizeCategory.didChangeNotification, object: nil)
        nc.addObserver(self, selector: #selector(handleContentSizeChange), name: UIAccessibility.boldTextStatusDidChangeNotification, object: nil)
        nc.addObserver(self, selector: #selector(handleContentSizeChange), name: UIAccessibility.reduceMotionStatusDidChangeNotification, object: nil)
        nc.addObserver(self, selector: #selector(handleContentSizeChange), name: UIAccessibility.darkerSystemColorsStatusDidChangeNotification, object: nil)
        nc.addObserver(self, selector: #selector(handleKeyboardNotification(_:)), name: UIResponder.keyboardWillShowNotification, object: nil)
        nc.addObserver(self, selector: #selector(handleKeyboardNotification(_:)), name: UIResponder.keyboardWillHideNotification, object: nil)
        nc.addObserver(self, selector: #selector(handleKeyboardNotification(_:)), name: UIResponder.keyboardWillChangeFrameNotification, object: nil)
    }

    @objc private func handleContentSizeChange() {
        syncTraitsToEngine()
        viewTree.refreshTraits()
    }

    @objc private func handleKeyboardNotification(_ note: Notification) {
        let hiding = note.name == UIResponder.keyboardWillHideNotification
        if hiding {
            viewTree.traits.keyboardHeight = 0
        } else if let rect = note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect {
            viewTree.traits.keyboardHeight = rect.height
        }
        syncTraitsToEngine()
    }

    private func fontScaleForCategory(_ cat: UIContentSizeCategory) -> CGFloat {
        switch cat {
        case .extraSmall: return 0.823
        case .small: return 0.882
        case .medium: return 0.941
        case .large: return 1.0
        case .extraLarge: return 1.118
        case .extraExtraLarge: return 1.235
        case .extraExtraExtraLarge: return 1.353
        case .accessibilityMedium: return 1.786
        case .accessibilityLarge: return 2.143
        case .accessibilityExtraLarge: return 2.643
        case .accessibilityExtraExtraLarge: return 3.143
        case .accessibilityExtraExtraExtraLarge: return 3.571
        default: return 1.0
        }
    }

    private func syncTraitsToEngine() {
        let dark = traitCollection.userInterfaceStyle == .dark
        let fontScale = fontScaleForCategory(traitCollection.preferredContentSizeCategory)
        let bold = UIAccessibility.isBoldTextEnabled
        let reduceMotion = viewTree.motion.reduceMotionOverride ?? UIAccessibility.isReduceMotionEnabled
        let highContrast = UIAccessibility.isDarkerSystemColorsEnabled
        let rtl = view.effectiveUserInterfaceLayoutDirection == .rightToLeft
        let safe = view.safeAreaInsets

        viewTree.traits.colorScheme = dark ? "dark" : "light"
        viewTree.traits.fontScale = fontScale
        viewTree.traits.boldText = bold
        viewTree.traits.isRTL = rtl
        viewTree.traits.reduceMotion = reduceMotion
        viewTree.traits.highContrast = highContrast
        viewTree.traits.safeArea = safe

        let screenBounds = view.bounds.size
        let scale = traitCollection.displayScale > 0 ? traitCollection.displayScale : UIScreen.main.scale
        jsEngine.updateEnvironment([
            "platform": "ios",
            "isDev": options.isDevelopment,
            "colorScheme": dark ? "dark" : "light",
            "fontScale": Double(fontScale),
            "boldText": bold,
            "reduceMotion": reduceMotion,
            "highContrast": highContrast,
            "isRTL": rtl,
            "keyboardHeight": Double(viewTree.traits.keyboardHeight),
            "safeArea": [
                "top": Double(safe.top),
                "right": Double(safe.right),
                "bottom": Double(safe.bottom),
                "left": Double(safe.left),
            ],
            "window": [
                "width": Double(screenBounds.width),
                "height": Double(screenBounds.height),
                "scale": Double(scale),
            ],
        ])
    }

    // MARK: - WeltJSEngineDelegate

    public func jsEngine(_ engine: WeltJSEngine, didReceiveCommit data: Data) -> (code: String, rowIndex: Int, reason: String)? {
        // Validate & decode ONCE on the JS thread so main thread skips redundant binary decoding
        let tDecode0 = CACurrentMediaTime()
        let decodedResult = decodeWeltCommit(data)
        let decodeMs = (CACurrentMediaTime() - tDecode0) * 1000.0
        let decodedCommit: WeltDecodedCommit
        switch decodedResult {
        case .failure(let err):
            DispatchQueue.main.async {
                self.presentDevError(WeltJSError(
                    message: "Commit refused (\(err.code) at row \(err.rowIndex)): \(err.reason)",
                    file: "protocol",
                    line: max(0, err.rowIndex),
                    column: 0,
                    stack: ""
                ))
            }
            return (err.code, err.rowIndex, err.reason)
        case .success(let commit):
            decodedCommit = commit
        }

        // Apply on the main thread synchronously to preserve atomic error reporting
        var applyErr: WeltProtocolError?
        let work = {
            let t0 = CACurrentMediaTime()
            applyErr = self.viewTree.applyDecodedCommit(decodedCommit, decodeMs: decodeMs)
            self.lastCommitApplyMs = (CACurrentMediaTime() - t0) * 1000.0
            self.commitCount += 1

            if applyErr == nil && !self.firstFrameRecorded && !self.viewTree.state.nodes.isEmpty {
                self.firstFrameRecorded = true
                CATransaction.begin()
                CATransaction.setCompletionBlock {
                    self.firstFrameMs = (ProcessInfo.processInfo.systemUptime - self.options.launchStartUptime) * 1000.0
                    let mem = weltCurrentMemoryStats()
                    self.firstFramePhysFootprintBytes = mem.physFootprintBytes
                    self.firstFrameResidentBytes = mem.residentBytes
                    self.options.updater?.markBootHealthy()
                }
                self.view.layoutIfNeeded()
                CATransaction.commit()
            }
        }

        if Thread.isMainThread {
            work()
        } else {
            DispatchQueue.main.sync(execute: work)
        }

        if let err = applyErr {
            DispatchQueue.main.async {
                self.presentDevError(WeltJSError(
                    message: "Commit refused (\(err.code) at row \(err.rowIndex)): \(err.reason)",
                    file: "protocol",
                    line: max(0, err.rowIndex),
                    column: 0,
                    stack: ""
                ))
            }
            return (err.code, err.rowIndex, err.reason)
        }
        return nil
    }

    public func jsEngine(_ engine: WeltJSEngine, didLog level: String, message: String) {
        devClient?.sendLog(level: level, message: message)
        DispatchQueue.main.async {
            if self.logs.count > 200 { self.logs.removeFirst() }
            self.logs.append(["level": level, "message": message])
        }
    }

    public func jsEngine(_ engine: WeltJSEngine, didEncounterError error: WeltJSError) {
        DispatchQueue.main.async {
            self.presentDevError(error)
        }
    }

    public func jsEngine(_ engine: WeltJSEngine, didLoadStyleBundle data: Data) -> String? {
        var err: String?
        if Thread.isMainThread {
            err = viewTree.loadCwhtBundle(data)
        } else {
            DispatchQueue.main.sync {
                err = self.viewTree.loadCwhtBundle(data)
            }
        }
        return err
    }

    public func jsEngine(_ engine: WeltJSEngine, didSetTheme themeId: UInt16) {
        DispatchQueue.main.async {
            self.viewTree.setRootTheme(themeId)
        }
    }

    private func presentDevError(_ error: WeltJSError) {
        guard options.isDevelopment else { return }
        dismissRedScreen()
        let vc = WeltRedScreenViewController(
            error: error,
            onReload: { [weak self] in self?.bootApplication() },
            onDismiss: { [weak self] in self?.redScreenVC = nil }
        )
        redScreenVC = vc
        present(vc, animated: false)
    }

    private func dismissRedScreen() {
        if let vc = redScreenVC {
            vc.dismiss(animated: false)
            redScreenVC = nil
        }
    }

    // MARK: - Simulator Diagnostics & Benchmark Bridge

    private func handleDiagRequest(method: String, path: String, body: Data) -> (status: Int, json: Data) {
        func jsonResp(_ obj: Any, status: Int = 200) -> (Int, Data) {
            let data = (try? JSONSerialization.data(withJSONObject: obj)) ?? Data("{}".utf8)
            return (status, data)
        }

        if path == "/health" {
            var payload: [String: Any] = [:]
            DispatchQueue.main.sync {
                let mem = weltCurrentMemoryStats()
                payload = [
                    "ready": self.firstFrameRecorded,
                    "commitCount": self.commitCount,
                    "nodeCount": self.viewTree.state.nodes.count,
                    "firstFrameMs": self.firstFrameMs,
                    "firstFramePhysFootprintBytes": self.firstFramePhysFootprintBytes,
                    "firstFrameResidentBytes": self.firstFrameResidentBytes,
                    "currentPhysFootprintBytes": mem.physFootprintBytes,
                    "currentResidentBytes": mem.residentBytes,
                    "lastCommitApplyMs": self.lastCommitApplyMs,
                    "lastCommitBreakdown": [
                        "decodeMs": self.viewTree.lastTiming.decodeMs,
                        "stateApplyMs": self.viewTree.lastTiming.stateApplyMs,
                        "reconcileViewsMs": self.viewTree.lastTiming.reconcileViewsMs,
                        "syncHierarchyMs": self.viewTree.lastTiming.syncHierarchyMs,
                        "layoutMs": self.viewTree.lastTiming.layoutMs,
                        "totalMs": self.viewTree.lastTiming.totalMs,
                    ],
                    "windowWidth": Double(self.view.bounds.width),
                    "windowHeight": Double(self.view.bounds.height),
                    "safeTop": Double(self.view.safeAreaInsets.top),
                    "safeBottom": Double(self.view.safeAreaInsets.bottom),
                ]
            }
            return jsonResp(payload)
        }

        if path == "/frames" {
            var entries: [WeltFrameEntry] = []
            DispatchQueue.main.sync {
                self.viewTree.layoutNow()
                entries = self.viewTree.dumpFrames()
            }
            let data = (try? JSONEncoder().encode(entries)) ?? Data("[]".utf8)
            return (200, data)
        }

        if path == "/tap" && method == "POST" {
            guard let obj = try? JSONSerialization.jsonObject(with: body) as? [String: Any] else {
                return jsonResp(["error": "invalid body"], status: 400)
            }
            var ok = false
            DispatchQueue.main.sync {
                if let testID = obj["testID"] as? String,
                   let slot = self.viewTree.findSlot(testID: testID),
                   let node = self.viewTree.state.nodes[slot] {
                    self.jsEngine.dispatchEvent(slot: slot, gen: node.gen, eventName: "press", payloadJSON: "{}")
                    ok = true
                } else if let tabIndex = obj["tabIndex"] as? Int {
                    for (slot, node) in self.viewTree.state.nodes where node.kind == .tabBar {
                        self.jsEngine.dispatchEvent(slot: slot, gen: node.gen, eventName: "tabSelect", payloadJSON: "{\"index\":\(tabIndex)}")
                        ok = true
                        break
                    }
                } else if let itemIndex = obj["itemIndex"] as? Int {
                    for (slot, node) in self.viewTree.state.nodes where node.kind == .list {
                        self.jsEngine.dispatchEvent(slot: slot, gen: node.gen, eventName: "itemPress", payloadJSON: weltJSON(["index": itemIndex, "id": String(itemIndex)]))
                        ok = true
                        break
                    }
                }
            }
            return jsonResp(["ok": ok])
        }

        if path == "/type" && method == "POST" {
            guard let obj = try? JSONSerialization.jsonObject(with: body) as? [String: Any],
                  let testID = obj["testID"] as? String,
                  let text = obj["text"] as? String else {
                return jsonResp(["error": "invalid body"], status: 400)
            }
            var ok = false
            DispatchQueue.main.sync {
                if let slot = self.viewTree.findSlot(testID: testID),
                   let node = self.viewTree.state.nodes[slot] {
                    if let tf = self.viewTree.view(forSlot: slot) as? WeltTextField {
                        tf.applyTextValue(text)
                    } else if let ta = self.viewTree.view(forSlot: slot) as? WeltTextArea {
                        ta.applyTextValue(text)
                    }
                    if let json = try? JSONSerialization.data(withJSONObject: ["value": text]),
                       let str = String(data: json, encoding: .utf8) {
                        self.jsEngine.dispatchEvent(slot: slot, gen: node.gen, eventName: "change", payloadJSON: str)
                        ok = true
                    }
                }
            }
            return jsonResp(["ok": ok])
        }

        if path == "/bench/scroll" && method == "POST" {
            return runScrollBenchmark(body: body)
        }

        if path == "/bench/motion-blocked-js" && method == "POST" {
            return runMotionWhileJSBlockedBenchmark(body: body)
        }

        if path == "/diag/reduce-motion" && method == "POST" {
            let obj = (try? JSONSerialization.jsonObject(with: body) as? [String: Any]) ?? [:]
            let enabled = obj["enabled"] as? Bool
            DispatchQueue.main.sync {
                self.viewTree.motion.reduceMotionOverride = enabled
                self.syncTraitsToEngine()
                self.viewTree.refreshTraits()
            }
            return jsonResp(["ok": true, "reduceMotion": enabled as Any])
        }

        if path == "/diag/theme" && method == "POST" {
            let obj = (try? JSONSerialization.jsonObject(with: body) as? [String: Any]) ?? [:]
            let themeId = UInt16(clamping: max(0, obj["themeId"] as? Int ?? 0))
            DispatchQueue.main.sync {
                self.viewTree.setRootTheme(themeId)
            }
            return jsonResp(["ok": true, "themeId": Int(themeId)])
        }

        if path == "/bench/eval" && method == "POST" {
            let script = String(data: body, encoding: .utf8) ?? ""
            let sem = DispatchSemaphore(value: 0)
            var out: [String: Any] = [:]
            jsEngine.evaluate(script: script, sourceURL: "bench-eval.js") { result in
                switch result {
                case .success(let val): out = ["ok": true, "result": val]
                case .failure(let err): out = ["ok": false, "error": err.message]
                }
                sem.signal()
            }
            _ = sem.wait(timeout: .now() + 15)
            return jsonResp(out)
        }

        return jsonResp(["error": "not found", "path": path], status: 404)
    }

    private func runScrollBenchmark(body: Data) -> (Int, Data) {
        let obj = (try? JSONSerialization.jsonObject(with: body) as? [String: Any]) ?? [:]
        let steps = max(10, min(300, obj["steps"] as? Int ?? 120))
        let stepPx = CGFloat(obj["stepPx"] as? Double ?? 48.0)

        var frameTimesMs: [Double] = []
        frameTimesMs.reserveCapacity(steps)
        let sem = DispatchSemaphore(value: 0)

        DispatchQueue.main.async {
            guard let listSlot = self.viewTree.state.nodes.first(where: { $0.value.kind == .list })?.key,
                  let listView = self.viewTree.view(forSlot: listSlot) as? WeltListView else {
                sem.signal()
                return
            }
            let cv = listView.collectionView
            var i = 0
            var lastTs = CACurrentMediaTime()

            class DisplayLinkDriver: NSObject {
                let tick: (CADisplayLink) -> Void
                init(tick: @escaping (CADisplayLink) -> Void) { self.tick = tick }
                @objc func handle(_ link: CADisplayLink) { tick(link) }
            }

            var driver: DisplayLinkDriver?
            driver = DisplayLinkDriver { link in
                let now = CACurrentMediaTime()
                if i > 0 {
                    frameTimesMs.append((now - lastTs) * 1000.0)
                }
                lastTs = now
                if i >= steps {
                    link.invalidate()
                    driver = nil
                    sem.signal()
                    return
                }
                let maxY = max(0, cv.contentSize.height - cv.bounds.height)
                let nextY = min(maxY, CGFloat(i + 1) * stepPx)
                cv.setContentOffset(CGPoint(x: 0, y: nextY), animated: false)
                cv.layoutIfNeeded()
                i += 1
            }
            let link = CADisplayLink(target: driver!, selector: #selector(DisplayLinkDriver.handle(_:)))
            link.add(to: .main, forMode: .common)
        }

        _ = sem.wait(timeout: .now() + 20)
        let sorted = frameTimesMs.sorted()
        let p50 = sorted.isEmpty ? 0 : sorted[sorted.count / 2]
        let p95 = sorted.isEmpty ? 0 : sorted[min(sorted.count - 1, Int(Double(sorted.count) * 0.95))]
        let avg = sorted.isEmpty ? 0 : sorted.reduce(0, +) / Double(sorted.count)
        let fps = avg > 0 ? 1000.0 / avg : 0
        let mem = weltCurrentMemoryStats()
        let payload: [String: Any] = [
            "frames": sorted.count,
            "avgFrameMs": avg,
            "p50Ms": p50,
            "p95Ms": p95,
            "fps": fps,
            "physFootprintBytes": mem.physFootprintBytes,
        ]
        let data = (try? JSONSerialization.data(withJSONObject: payload)) ?? Data("{}".utf8)
        return (200, data)
    }

    /// Proves native CADisplayLink motion runs at 60 fps on the UI thread while JavaScriptCore
    /// is synchronously blocked for 2,000+ ms on its dedicated JS thread.
    private func runMotionWhileJSBlockedBenchmark(body: Data) -> (Int, Data) {
        let obj = (try? JSONSerialization.jsonObject(with: body) as? [String: Any]) ?? [:]
        let blockMs = max(500, min(4000, obj["blockMs"] as? Int ?? 2000))
        let sem = DispatchSemaphore(value: 0)
        var jsBlockedMs: Double = 0
        var frameTimesMs: [Double] = []
        var sampledTx: [Double] = []
        var interruptedVelocityContinuous = false

        let jsSem = DispatchSemaphore(value: 0)
        jsEngine.evaluate(
            script: """
            (() => {
              const t0 = performance.now();
              while (performance.now() - t0 < \(blockMs + 100)) {}
              return String(performance.now() - t0);
            })()
            """,
            sourceURL: "motion-block-js.js"
        ) { res in
            if case .success(let s) = res { jsBlockedMs = Double(s) ?? 0 }
            jsSem.signal()
        }

        DispatchQueue.main.async {
            // Create a temporary native box in window and drive it via WeltNativeMotionController
            let box = UIView(frame: CGRect(x: 20, y: 120, width: 60, height: 60))
            box.backgroundColor = .systemBlue
            box.layer.cornerRadius = 12
            self.view.addSubview(box)

            var scalar = WeltAnimatedScalar(value: 0, isSpatial: true)
            let start = CACurrentMediaTime()
            let spec = WeltSpringSpec(response: 1.4, dampingFraction: 0.55)
            scalar.animate(to: 280, transition: .spring(spec), at: start, reduceMotion: false)

            var lastTs = start
            var didInterrupt = false
            self.viewTree.motion.onTickHook = { [weak self] now in
                guard let self else { return }
                let dtMs = (now - lastTs) * 1000.0
                if !sampledTx.isEmpty { frameTimesMs.append(dtMs) }
                lastTs = now

                let elapsed = now - start
                if !didInterrupt && elapsed >= 0.45 {
                    didInterrupt = true
                    let pBefore = scalar.sample(at: now)
                    let vBefore = scalar.velocity(at: now)
                    scalar.animate(to: 40, transition: .spring(spec), at: now, reduceMotion: false)
                    let pAfter = scalar.sample(at: now)
                    let vAfter = scalar.velocity(at: now)
                    interruptedVelocityContinuous = abs(pBefore - pAfter) < 0.01 && abs(vBefore - vAfter) < 0.1
                }

                let tx = scalar.sample(at: now)
                sampledTx.append(tx)
                box.transform = CGAffineTransform(translationX: CGFloat(tx), y: 0)

                if elapsed >= Double(blockMs) / 1000.0 {
                    self.viewTree.motion.onTickHook = nil
                    box.removeFromSuperview()
                    sem.signal()
                }
            }
            self.viewTree.motion.ensureDisplayLink()
        }

        _ = sem.wait(timeout: .now() + 10)
        _ = jsSem.wait(timeout: .now() + 10)

        let sorted = frameTimesMs.sorted()
        let avg = sorted.isEmpty ? 0 : sorted.reduce(0, +) / Double(sorted.count)
        let p95 = sorted.isEmpty ? 0 : sorted[min(sorted.count - 1, Int(Double(sorted.count) * 0.95))]
        let fps = avg > 0 ? 1000.0 / avg : 0
        let payload: [String: Any] = [
            "blockTargetMs": blockMs,
            "jsBlockedMs": jsBlockedMs,
            "frames": sorted.count,
            "avgFrameMs": avg,
            "p95FrameMs": p95,
            "fps": fps,
            "minTx": sampledTx.min() ?? 0,
            "maxTx": sampledTx.max() ?? 0,
            "interruptedVelocityContinuous": interruptedVelocityContinuous,
        ]
        let data = (try? JSONSerialization.data(withJSONObject: payload)) ?? Data("{}".utf8)
        return (200, data)
    }
}
#endif
