import Foundation

// MARK: - Cross-Platform Canvas 2D Command Parser

public struct WeltCanvasCommand: Equatable, Sendable {
    public let op: String
    public let numbers: [Double]
    public let color: String?
    public let text: String?
    public let font: String?
    public let stops: [(offset: Double, color: String)]

    public static func parseList(json: String) -> [WeltCanvasCommand] {
        guard let data = json.data(using: .utf8),
              let raw = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] else {
            return []
        }
        var out: [WeltCanvasCommand] = []
        out.reserveCapacity(min(raw.count, 4096))
        for item in raw.prefix(4096) {
            guard let op = item["op"] as? String, !op.isEmpty else { continue }
            var nums: [Double] = []
            for key in ["x", "y", "width", "height", "radius", "startAngle", "endAngle", "cp1x", "cp1y", "cp2x", "cp2y", "cpx", "cpy", "x1", "y1", "x2", "y2", "value", "angle"] {
                if let n = (item[key] as? NSNumber)?.doubleValue, n.isFinite {
                    nums.append(n)
                }
            }
            if let arr = item["args"] as? [NSNumber] {
                nums = arr.map(\.doubleValue).filter(\.isFinite)
            }
            var parsedStops: [(Double, String)] = []
            if let rawStops = item["stops"] as? [[String: Any]] {
                for s in rawStops {
                    if let off = (s["offset"] as? NSNumber)?.doubleValue, off.isFinite, let c = s["color"] as? String {
                        parsedStops.append((max(0, min(1, off)), c))
                    }
                }
            }
            out.append(WeltCanvasCommand(
                op: op,
                numbers: nums,
                color: item["color"] as? String,
                text: item["text"] as? String,
                font: item["font"] as? String,
                stops: parsedStops
            ))
        }
        return out
    }

    public static func == (lhs: WeltCanvasCommand, rhs: WeltCanvasCommand) -> Bool {
        lhs.op == rhs.op && lhs.numbers == rhs.numbers && lhs.color == rhs.color && lhs.text == rhs.text && lhs.font == rhs.font
    }
}

#if canImport(UIKit)
import AVFoundation
import AVKit
import MapKit
import SwiftUI
import UIKit
import WebKit

// MARK: - iOS 26 Liquid Glass Support

public enum WeltLiquidGlass {
    public static func makeButtonConfiguration(variant: String) -> UIButton.Configuration {
        #if compiler(>=6.2)
        if #available(iOS 26.0, *) {
            switch variant {
            case "glass": return .glass()
            case "prominentGlass": return .prominentGlass()
            default: break
            }
        }
        #endif
        switch variant {
        case "filled", "primary", "prominentGlass": return .filled()
        case "tinted", "secondary", "glass": return .tinted()
        case "gray": return .gray()
        default: return .plain()
        }
    }

    public static func applyGlassBackdropIfRequested(to view: UIView, style: String?) {
        let tag = 0x5747_4C53
        let existing = view.viewWithTag(tag)
        guard let style, !style.isEmpty, style != "none" else {
            existing?.removeFromSuperview()
            return
        }
        if existing != nil { return }
        let effectView: UIVisualEffectView
        #if compiler(>=6.2)
        if #available(iOS 26.0, *) {
            let glassStyle: UIGlassEffect.Style = (style == "clear") ? .clear : .regular
            let effect = UIGlassEffect(style: glassStyle)
            effect.isInteractive = (style == "interactive")
            effectView = UIVisualEffectView(effect: effect)
        } else {
            effectView = UIVisualEffectView(effect: UIBlurEffect(style: .systemMaterial))
        }
        #else
        effectView = UIVisualEffectView(effect: UIBlurEffect(style: .systemMaterial))
        #endif
        effectView.tag = tag
        effectView.frame = view.bounds
        effectView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        effectView.isUserInteractionEnabled = false
        view.insertSubview(effectView, at: 0)
    }
}

private func parseHexOrCssColor(_ raw: String?) -> UIColor {
    guard let raw = raw?.trimmingCharacters(in: .whitespacesAndNewlines), !raw.isEmpty else {
        return .label
    }
    switch raw.lowercased() {
    case "transparent": return .clear
    case "black": return .black
    case "white": return .white
    case "red": return .systemRed
    case "green": return .systemGreen
    case "blue": return .systemBlue
    case "orange": return .systemOrange
    case "yellow": return .systemYellow
    case "purple": return .systemPurple
    case "gray", "grey": return .systemGray
    default: break
    }
    if raw.hasPrefix("#") {
        let hex = String(raw.dropFirst())
        var v: UInt64 = 0
        if Scanner(string: hex).scanHexInt64(&v) {
            if hex.count == 6 {
                return UIColor(
                    red: CGFloat((v >> 16) & 0xFF) / 255.0,
                    green: CGFloat((v >> 8) & 0xFF) / 255.0,
                    blue: CGFloat(v & 0xFF) / 255.0,
                    alpha: 1.0
                )
            } else if hex.count == 8 {
                return UIColor(
                    red: CGFloat((v >> 24) & 0xFF) / 255.0,
                    green: CGFloat((v >> 16) & 0xFF) / 255.0,
                    blue: CGFloat((v >> 8) & 0xFF) / 255.0,
                    alpha: CGFloat(v & 0xFF) / 255.0
                )
            }
        }
    }
    return .label
}

private func colorToHexString(_ color: UIColor) -> String {
    var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 1
    color.getRed(&r, green: &g, blue: &b, alpha: &a)
    let ri = Int(max(0, min(255, round(r * 255))))
    let gi = Int(max(0, min(255, round(g * 255))))
    let bi = Int(max(0, min(255, round(b * 255))))
    let ai = Int(max(0, min(255, round(a * 255))))
    if ai == 255 {
        return String(format: "#%02x%02x%02x", ri, gi, bi)
    }
    return String(format: "#%02x%02x%02x%02x", ri, gi, bi, ai)
}

// MARK: - 1. Canvas (2D Core Graphics)

public final class WeltCanvasView: UIView, WeltNodeView {
    public var weltSlot: UInt32 = 0
    public var weltGen: UInt32 = 0
    public var weltEmit: WeltEventEmitter?

    private var commands: [WeltCanvasCommand] = []

    public override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = .clear
        contentMode = .redraw
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { nil }

    public func setCommands(json: String?) {
        let next = json.map { WeltCanvasCommand.parseList(json: $0) } ?? []
        if next != commands {
            commands = next
            setNeedsDisplay()
        }
    }

    public override func draw(_ rect: CGRect) {
        guard let ctx = UIGraphicsGetCurrentContext() else { return }
        var fillColor = UIColor.label
        var strokeColor = UIColor.label
        var fontSize: CGFloat = 14

        for cmd in commands {
            let n = cmd.numbers
            switch cmd.op {
            case "save":
                ctx.saveGState()
            case "restore":
                ctx.restoreGState()
            case "translate":
                if n.count >= 2 { ctx.translateBy(x: CGFloat(n[0]), y: CGFloat(n[1])) }
            case "scale":
                if n.count >= 2 { ctx.scaleBy(x: CGFloat(n[0]), y: CGFloat(n[1])) }
            case "rotate":
                if n.count >= 1 { ctx.rotate(by: CGFloat(n[0])) }
            case "setFillStyle":
                fillColor = parseHexOrCssColor(cmd.color)
                ctx.setFillColor(fillColor.cgColor)
            case "setStrokeStyle":
                strokeColor = parseHexOrCssColor(cmd.color)
                ctx.setStrokeColor(strokeColor.cgColor)
            case "setLineWidth":
                if n.count >= 1 { ctx.setLineWidth(CGFloat(max(0, n[0]))) }
            case "setGlobalAlpha":
                if n.count >= 1 { ctx.setAlpha(CGFloat(max(0, min(1, n[0])))) }
            case "setFont":
                if let f = cmd.font {
                    let digits = f.components(separatedBy: CharacterSet.decimalDigits.inverted).joined()
                    if let sz = Double(digits), sz > 0 { fontSize = CGFloat(sz) }
                }
            case "clearRect":
                if n.count >= 4 { ctx.clear(CGRect(x: n[0], y: n[1], width: n[2], height: n[3])) }
            case "fillRect":
                if n.count >= 4 {
                    ctx.setFillColor(fillColor.cgColor)
                    ctx.fill(CGRect(x: n[0], y: n[1], width: n[2], height: n[3]))
                }
            case "strokeRect":
                if n.count >= 4 {
                    ctx.setStrokeColor(strokeColor.cgColor)
                    ctx.stroke(CGRect(x: n[0], y: n[1], width: n[2], height: n[3]))
                }
            case "roundRect":
                if n.count >= 5 {
                    let p = UIBezierPath(roundedRect: CGRect(x: n[0], y: n[1], width: n[2], height: n[3]), cornerRadius: CGFloat(max(0, n[4])))
                    ctx.addPath(p.cgPath)
                }
            case "beginPath":
                ctx.beginPath()
            case "closePath":
                ctx.closePath()
            case "moveTo":
                if n.count >= 2 { ctx.move(to: CGPoint(x: n[0], y: n[1])) }
            case "lineTo":
                if n.count >= 2 { ctx.addLine(to: CGPoint(x: n[0], y: n[1])) }
            case "arc":
                if n.count >= 5 {
                    ctx.addArc(center: CGPoint(x: n[0], y: n[1]), radius: CGFloat(max(0, n[2])), startAngle: CGFloat(n[3]), endAngle: CGFloat(n[4]), clockwise: false)
                }
            case "quadraticCurveTo":
                if n.count >= 4 {
                    ctx.addQuadCurve(to: CGPoint(x: n[2], y: n[3]), control: CGPoint(x: n[0], y: n[1]))
                }
            case "bezierCurveTo":
                if n.count >= 6 {
                    ctx.addCurve(to: CGPoint(x: n[4], y: n[5]), control1: CGPoint(x: n[0], y: n[1]), control2: CGPoint(x: n[2], y: n[3]))
                }
            case "fill":
                ctx.setFillColor(fillColor.cgColor)
                ctx.fillPath()
            case "stroke":
                ctx.setStrokeColor(strokeColor.cgColor)
                ctx.strokePath()
            case "linearGradient":
                if n.count >= 4 && !cmd.stops.isEmpty {
                    let colors = cmd.stops.map { parseHexOrCssColor($0.color).cgColor } as CFArray
                    let locs = cmd.stops.map { CGFloat($0.offset) }
                    if let grad = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: colors, locations: locs) {
                        ctx.drawLinearGradient(grad, start: CGPoint(x: n[0], y: n[1]), end: CGPoint(x: n[2], y: n[3]), options: [])
                    }
                }
            case "fillText":
                if let text = cmd.text, n.count >= 2 {
                    let attrs: [NSAttributedString.Key: Any] = [
                        .font: UIFont.systemFont(ofSize: fontSize),
                        .foregroundColor: fillColor,
                    ]
                    (text as NSString).draw(at: CGPoint(x: n[0], y: n[1]), withAttributes: attrs)
                }
            default:
                break
            }
        }
    }
}

// MARK: - 2. WebView (WKWebView)

public final class WeltWebView: UIView, WKNavigationDelegate, WKScriptMessageHandler, WeltNodeView {
    public var weltSlot: UInt32 = 0
    public var weltGen: UInt32 = 0
    public var weltEmit: WeltEventEmitter?

    private let webView: WKWebView
    private var lastLoadedKey: String = ""

    public override init(frame: CGRect) {
        let cfg = WKWebViewConfiguration()
        self.webView = WKWebView(frame: .zero, configuration: cfg)
        super.init(frame: frame)
        cfg.userContentController.add(self, name: "welt")
        webView.navigationDelegate = self
        addSubview(webView)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { nil }

    deinit {
        webView.configuration.userContentController.removeScriptMessageHandler(forName: "welt")
    }

    public func configure(uri: String?, html: String?, baseUrl: String?, injectedJS: String?, allowsGestures: Bool) {
        webView.allowsBackForwardNavigationGestures = allowsGestures
        if let injectedJS, !injectedJS.isEmpty {
            let uc = webView.configuration.userContentController
            uc.removeAllUserScripts()
            uc.addUserScript(WKUserScript(source: injectedJS, injectionTime: .atDocumentEnd, forMainFrameOnly: true))
        }
        let key = "\(uri ?? "")|\(html ?? "")|\(baseUrl ?? "")"
        guard key != lastLoadedKey else { return }
        lastLoadedKey = key

        if let html {
            let base = baseUrl.flatMap(URL.init(string:))
            webView.loadHTMLString(html, baseURL: base)
        } else if let uri, let url = URL(string: uri),
                  let scheme = url.scheme?.lowercased(),
                  (scheme == "https" || scheme == "http" || scheme == "about" || scheme == "data") {
            webView.load(URLRequest(url: url))
        }
    }

    public override func layoutSubviews() {
        super.layoutSubviews()
        webView.frame = bounds
    }

    public func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        weltEmit?(weltSlot, weltGen, "load", weltJSON(["url": webView.url?.absoluteString ?? "", "title": webView.title ?? ""]))
    }

    public func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        weltEmit?(weltSlot, weltGen, "error", weltJSON(["message": error.localizedDescription]))
    }

    public func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        let body = String(describing: message.body)
        if let data = try? JSONSerialization.data(withJSONObject: ["data": body]),
           let json = String(data: data, encoding: .utf8) {
            weltEmit?(weltSlot, weltGen, "message", json)
        }
    }
}

// MARK: - 3. Map (MKMapView)

private final class WeltMapAnnotation: MKPointAnnotation {
    var weltId: String = ""
}

public final class WeltMapView: UIView, MKMapViewDelegate, WeltNodeView {
    public var weltSlot: UInt32 = 0
    public var weltGen: UInt32 = 0
    public var weltEmit: WeltEventEmitter?

    private let mapView = MKMapView()
    private var lastRegionKey: String = ""
    private var lastAnnotationsKey: String = ""

    public override init(frame: CGRect) {
        super.init(frame: frame)
        mapView.delegate = self
        addSubview(mapView)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { nil }

    public func configure(
        region: [String: Any]?,
        annotations: [[String: Any]],
        mapType: String?,
        showsUserLocation: Bool,
        zoomEnabled: Bool,
        scrollEnabled: Bool
    ) {
        mapView.showsUserLocation = showsUserLocation
        mapView.isZoomEnabled = zoomEnabled
        mapView.isScrollEnabled = scrollEnabled
        switch mapType {
        case "satellite": mapView.mapType = .satellite
        case "hybrid": mapView.mapType = .hybrid
        default: mapView.mapType = .standard
        }

        if let r = region,
           let lat = (r["latitude"] as? NSNumber)?.doubleValue,
           let lon = (r["longitude"] as? NSNumber)?.doubleValue {
            let latD = (r["latitudeDelta"] as? NSNumber)?.doubleValue ?? 0.05
            let lonD = (r["longitudeDelta"] as? NSNumber)?.doubleValue ?? 0.05
            let key = "\(lat),\(lon),\(latD),\(lonD)"
            if key != lastRegionKey {
                lastRegionKey = key
                let coord = CLLocationCoordinate2D(latitude: lat, longitude: lon)
                let span = MKCoordinateSpan(latitudeDelta: max(0.001, latD), longitudeDelta: max(0.001, lonD))
                mapView.setRegion(MKCoordinateRegion(center: coord, span: span), animated: false)
            }
        }

        let annKey = annotations.description
        if annKey != lastAnnotationsKey {
            lastAnnotationsKey = annKey
            mapView.removeAnnotations(mapView.annotations)
            for a in annotations {
                guard let lat = (a["latitude"] as? NSNumber)?.doubleValue,
                      let lon = (a["longitude"] as? NSNumber)?.doubleValue else { continue }
                let pin = WeltMapAnnotation()
                pin.weltId = (a["id"] as? String) ?? UUID().uuidString
                pin.coordinate = CLLocationCoordinate2D(latitude: lat, longitude: lon)
                pin.title = a["title"] as? String
                pin.subtitle = a["subtitle"] as? String
                mapView.addAnnotation(pin)
            }
        }
    }

    public override func layoutSubviews() {
        super.layoutSubviews()
        mapView.frame = bounds
    }

    public func mapView(_ mapView: MKMapView, regionDidChangeAnimated animated: Bool) {
        let r = mapView.region
        let payload = "{\"latitude\":\(r.center.latitude),\"longitude\":\(r.center.longitude),\"latitudeDelta\":\(r.span.latitudeDelta),\"longitudeDelta\":\(r.span.longitudeDelta)}"
        weltEmit?(weltSlot, weltGen, "change", payload)
    }

    public func mapView(_ mapView: MKMapView, didSelect view: MKAnnotationView) {
        guard let pin = view.annotation as? WeltMapAnnotation else { return }
        weltEmit?(weltSlot, weltGen, "action", weltJSON(["id": pin.weltId, "title": pin.title ?? ""]))
    }
}

// MARK: - 4. Video (AVPlayer + AVPlayerLayer)

public final class WeltVideoView: UIView, WeltNodeView {
    public var weltSlot: UInt32 = 0
    public var weltGen: UInt32 = 0
    public var weltEmit: WeltEventEmitter?

    private(set) var player: AVPlayer?
    let childrenContainer = UIView()
    private var display: AVPlayerLayer?
    private var controller: AVPlayerViewController?
    private var observations = [NSKeyValueObservation]()
    private var ready: NSKeyValueObservation?
    private var notifications = [NSObjectProtocol]()
    private var periodic: Any?
    private var currentSource = ""
    private var shouldLoop = false
    private var firstFrame = false
    private var resumeRate: Float = 0

    public override init(frame: CGRect) {
        super.init(frame: frame)
        addSubview(childrenContainer)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { nil }

    deinit {
        notifications.forEach { NotificationCenter.default.removeObserver($0) }
        if let periodic { player?.removeTimeObserver(periodic) }
        player?.pause()
    }

    private func emit(_ event: String, _ extra: String = "") {
        weltEmit?(weltSlot, weltGen, "action", "{\"event\":\"\(event)\"\(extra)}")
    }

    private func failed() {
        weltEmit?(weltSlot, weltGen, "error", "{\"message\":\"This media could not be played.\"}")
    }

    func seek(_ seconds: Double) {
        guard seconds.isFinite, seconds >= 0 else { return }
        player?.seek(to: CMTime(seconds: seconds, preferredTimescale: 600), toleranceBefore: .zero, toleranceAfter: .zero)
    }

    private func detachDisplay() {
        ready = nil
        display?.player = nil
        display?.removeFromSuperlayer()
        display = nil
        controller?.willMove(toParent: nil)
        controller?.player = nil
        controller?.view.removeFromSuperview()
        controller?.removeFromParent()
        controller = nil
    }

    func stop() {
        observations.removeAll()
        notifications.forEach { NotificationCenter.default.removeObserver($0) }
        notifications.removeAll()
        if let periodic { player?.removeTimeObserver(periodic) }
        periodic = nil
        detachDisplay()
        player?.pause()
        player = nil
        currentSource = ""
        firstFrame = false
        resumeRate = 0
    }

    private func observe(_ p: AVPlayer, item: AVPlayerItem) {
        observations.append(item.observe(\.status, options: [.initial,.new]) { [weak self] item, _ in
            DispatchQueue.main.async {
                guard let self, self.player?.currentItem === item else { return }
                if item.status == .failed { self.failed() }
                if item.status == .readyToPlay, item.duration.seconds.isFinite {
                    self.emit("loadedmetadata", ",\"duration\":\(item.duration.seconds)")
                }
            }
        })
        observations.append(p.observe(\.rate, options: [.new,.old]) { [weak self] player, change in
            let playing = (change.newValue ?? 0) != 0
            guard playing != ((change.oldValue ?? 0) != 0) else { return }
            DispatchQueue.main.async {
                guard let self, self.player === player else { return }
                self.emit(playing ? "play" : "pause")
            }
        })
        observations.append(p.observe(\.timeControlStatus) { [weak self] player, _ in
            DispatchQueue.main.async {
                guard self?.player === player, player.timeControlStatus == .playing, !player.isMuted else { return }
                try? AVAudioSession.sharedInstance().setCategory(.playback)
            }
        })
        let center = NotificationCenter.default
        notifications.append(center.addObserver(forName: .AVPlayerItemDidPlayToEndTime, object: item, queue: .main) { [weak self] _ in
            guard let self else { return }
            self.emit("ended")
            if self.shouldLoop { self.seek(0); self.player?.play() }
        })
        notifications.append(center.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { [weak self] _ in
            self?.resumeRate = self?.player?.rate ?? 0
            self?.player?.pause()
        })
        notifications.append(center.addObserver(forName: UIApplication.willEnterForegroundNotification, object: nil, queue: .main) { [weak self] _ in
            guard let self, self.resumeRate > 0 else { return }
            self.player?.rate = self.resumeRate
            self.resumeRate = 0
        })
    }

    private func shown() {
        guard !firstFrame else { return }
        firstFrame = true
        emit("firstFrame")
    }

    public override func didMoveToWindow() {
        super.didMoveToWindow()
        attachController()
    }

    private func attachController() {
        guard let controller, controller.parent == nil else { return }
        var ancestor: UIResponder? = next
        while let node = ancestor {
            if let parent = node as? UIViewController {
                parent.addChild(controller)
                insertSubview(controller.view, at: 0)
                controller.view.frame = bounds
                controller.didMove(toParent: parent)
                break
            }
            ancestor = node.next
        }
    }

    public func configure(source: String, paused: Bool, muted: Bool, loop: Bool, rate: Float, resizeMode: String?,
                          controls: Bool = false, audioOnly: Bool = false, onTimeUpdate: Bool = false) {
        shouldLoop = loop
        if source != currentSource {
            stop()
            currentSource = source
            guard !source.isEmpty else { return }
            guard let url = URL(string: source), ["https","http","file"].contains(url.scheme?.lowercased() ?? "") else {
                failed()
                return
            }
            let item = AVPlayerItem(url: url)
            let p = AVPlayer(playerItem: item)
            player = p
            observe(p,item:item)
        }
        guard let player else { return }
        childrenContainer.isUserInteractionEnabled = audioOnly
        backgroundColor = audioOnly ? .clear : .black
        if audioOnly { detachDisplay() }
        else if controls && controller == nil {
            detachDisplay()
            let vc = AVPlayerViewController()
            vc.showsPlaybackControls = true
            vc.player = player
            controller = vc
            attachController()
            ready = vc.observe(\.isReadyForDisplay, options: [.initial,.new]) { [weak self] vc, _ in
                DispatchQueue.main.async { if self?.controller === vc && vc.isReadyForDisplay { self?.shown() } }
            }
        } else if !controls && display == nil {
            detachDisplay()
            let surface = AVPlayerLayer(player: player)
            layer.insertSublayer(surface, at: 0)
            surface.frame = bounds
            display = surface
            ready = surface.observe(\.isReadyForDisplay, options: [.initial,.new]) { [weak self] layer, _ in
                DispatchQueue.main.async { if self?.display === layer && layer.isReadyForDisplay { self?.shown() } }
            }
        }
        let gravity: AVLayerVideoGravity = resizeMode == "cover" ? .resizeAspectFill : resizeMode == "stretch" ? .resize : .resizeAspect
        display?.videoGravity = gravity
        controller?.videoGravity = gravity
        if onTimeUpdate && periodic == nil {
            periodic = player.addPeriodicTimeObserver(forInterval: CMTime(value:1,timescale:4), queue:.main) { [weak self] time in
                if time.seconds.isFinite { self?.emit("timeupdate", ",\"currentTime\":\(time.seconds)") }
            }
        } else if !onTimeUpdate, let token = periodic {
            player.removeTimeObserver(token)
            periodic = nil
        }
        player.isMuted = muted
        if paused { player.pause() }
        else if resumeRate == 0 && player.rate != rate { player.rate = rate > 0 ? rate : 1 }
    }

    public override func layoutSubviews() {
        super.layoutSubviews()
        childrenContainer.frame = bounds
        controller?.view.frame = bounds
        display?.frame = bounds
    }
}

// MARK: - 5. SegmentedControl (UISegmentedControl)

public final class WeltSegmentedControl: UIView, WeltNodeView {
    public var weltSlot: UInt32 = 0
    public var weltGen: UInt32 = 0
    public var weltEmit: WeltEventEmitter?

    private var control = UISegmentedControl()
    private var segments: [String] = []

    public override init(frame: CGRect) {
        super.init(frame: frame)
        control.addTarget(self, action: #selector(handleChanged), for: .valueChanged)
        addSubview(control)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { nil }

    public func configure(segments: [String], selectedIndex: Int, disabled: Bool, momentary: Bool) {
        if segments != self.segments {
            self.segments = segments
            control.removeAllSegments()
            for (idx, title) in segments.enumerated() {
                control.insertSegment(withTitle: title, at: idx, animated: false)
            }
        }
        control.isMomentary = momentary
        control.isEnabled = !disabled
        if !segments.isEmpty && !momentary {
            let clamped = max(0, min(segments.count - 1, selectedIndex))
            if control.selectedSegmentIndex != clamped {
                control.selectedSegmentIndex = clamped
            }
        }
    }

    @objc private func handleChanged() {
        let idx = control.selectedSegmentIndex
        guard idx >= 0 && idx < segments.count else { return }
        weltEmit?(weltSlot, weltGen, "change", weltJSON(["index": idx, "value": segments[idx]]))
    }

    public override func layoutSubviews() {
        super.layoutSubviews()
        control.frame = bounds
    }
}

// MARK: - 6. Stepper (UIStepper)

public final class WeltStepper: UIStepper, WeltNodeView {
    public var weltSlot: UInt32 = 0
    public var weltGen: UInt32 = 0
    public var weltEmit: WeltEventEmitter?

    public override init(frame: CGRect) {
        super.init(frame: frame)
        addTarget(self, action: #selector(handleValue), for: .valueChanged)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { nil }

    @objc private func handleValue() {
        weltEmit?(weltSlot, weltGen, "change", "{\"value\":\(value)}")
    }
}

// MARK: - 7. Menu (UIButton + UIMenu with iOS 26 Liquid Glass)

private func buildUIMenuElements(
    _ items: [[String: Any]],
    emit: @escaping (_ id: String, _ title: String, _ index: Int) -> Void
) -> [UIMenuElement] {
    var elements: [UIMenuElement] = []
    for (idx, item) in items.enumerated() {
        let id = (item["id"] as? String) ?? "\(idx)"
        let title = (item["title"] as? String) ?? id
        let iconName = item["icon"] as? String
        let image = iconName.flatMap { UIImage(systemName: $0) }
        if let subItems = item["children"] as? [[String: Any]], !subItems.isEmpty {
            let sub = UIMenu(title: title, image: image, children: buildUIMenuElements(subItems, emit: emit))
            elements.append(sub)
            continue
        }
        var attrs: UIMenuElement.Attributes = []
        if (item["role"] as? String) == "destructive" { attrs.insert(.destructive) }
        if (item["disabled"] as? Bool) == true { attrs.insert(.disabled) }
        let state: UIMenuElement.State = (item["selected"] as? Bool) == true ? .on : .off
        elements.append(UIAction(title: title, image: image, attributes: attrs, state: state) { _ in
            emit(id, title, idx)
        })
    }
    return elements
}

public final class WeltMenuView: UIButton, WeltNodeView {
    public var weltSlot: UInt32 = 0
    public var weltGen: UInt32 = 0
    public var weltEmit: WeltEventEmitter?

    public override init(frame: CGRect) {
        super.init(frame: frame)
        showsMenuAsPrimaryAction = true
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { nil }

    private var menuItems: NSArray?

    public func configure(title: String, icon: String?, variant: String, items: [[String: Any]], disabled: Bool) {
        var cfg = WeltLiquidGlass.makeButtonConfiguration(variant: variant)
        cfg.title = title
        if let icon, !icon.isEmpty {
            cfg.image = UIImage(systemName: icon)
            cfg.imagePadding = 6
        }
        self.configuration = cfg
        self.isEnabled = !disabled
        self.accessibilityLabel = title
        guard menuItems?.isEqual(to: items) != true else { return }
        menuItems = items as NSArray
        self.menu = UIMenu(title: "", children: buildUIMenuElements(items) { [weak self] id, t, idx in
            guard let self else { return }
            self.weltEmit?(self.weltSlot, self.weltGen, "action", weltJSON(["id": id, "title": t, "index": idx]))
        })
    }
}

// MARK: - 8. ContextMenu (UIContextMenuInteraction)

public final class WeltContextMenuView: UIView, UIContextMenuInteractionDelegate, WeltNodeView {
    public var weltSlot: UInt32 = 0
    public var weltGen: UInt32 = 0
    public var weltEmit: WeltEventEmitter?

    private var menuTitle: String = ""
    private var menuItems: [[String: Any]] = []

    public override init(frame: CGRect) {
        super.init(frame: frame)
        addInteraction(UIContextMenuInteraction(delegate: self))
        isUserInteractionEnabled = true
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { nil }

    public func configure(title: String, items: [[String: Any]]) {
        menuTitle = title
        menuItems = items
    }

    public func contextMenuInteraction(_ interaction: UIContextMenuInteraction, configurationForMenuAtLocation location: CGPoint) -> UIContextMenuConfiguration? {
        UIContextMenuConfiguration(identifier: nil, previewProvider: nil) { [weak self] _ in
            guard let self else { return nil }
            return UIMenu(title: self.menuTitle, children: buildUIMenuElements(self.menuItems) { [weak self] id, t, idx in
                guard let self else { return }
                self.weltEmit?(self.weltSlot, self.weltGen, "action", weltJSON(["id": id, "title": t, "index": idx]))
            })
        }
    }
}

// MARK: - 9. Toolbar (UIToolbar — native iOS 26 Liquid Glass bar)

public final class WeltToolbarView: UIView, WeltNodeView {
    public var weltSlot: UInt32 = 0
    public var weltGen: UInt32 = 0
    public var weltEmit: WeltEventEmitter?

    private let toolbar = UIToolbar()

    public override init(frame: CGRect) {
        super.init(frame: frame)
        // Leave default system bar appearance untouched so iOS 26 renders native Liquid Glass automatically
        addSubview(toolbar)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { nil }

    public func configure(items: [[String: Any]]) {
        var barItems: [UIBarButtonItem] = []
        for (idx, item) in items.enumerated() {
            let kind = (item["kind"] as? String) ?? "button"
            if kind == "flexibleSpace" {
                barItems.append(UIBarButtonItem(barButtonSystemItem: .flexibleSpace, target: nil, action: nil))
                continue
            }
            if kind == "fixedSpace" {
                let sp = UIBarButtonItem(barButtonSystemItem: .fixedSpace, target: nil, action: nil)
                sp.width = CGFloat((item["width"] as? NSNumber)?.doubleValue ?? 12)
                barItems.append(sp)
                continue
            }
            let id = (item["id"] as? String) ?? "\(idx)"
            let title = (item["title"] as? String) ?? ""
            let icon = item["icon"] as? String
            let styleName = item["style"] as? String
            let action = UIAction(title: title, image: icon.flatMap { UIImage(systemName: $0) }) { [weak self] _ in
                guard let self else { return }
                self.weltEmit?(self.weltSlot, self.weltGen, "action", weltJSON(["id": id, "title": title, "index": idx]))
            }
            let bbi = UIBarButtonItem(primaryAction: action)
            if styleName == "prominent" || styleName == "done" {
                #if compiler(>=6.2)
                if #available(iOS 26.0, *) {
                    bbi.style = .prominent
                } else {
                    bbi.style = .done
                }
                #else
                bbi.style = .done
                #endif
            }
            bbi.isEnabled = !((item["disabled"] as? Bool) == true)
            barItems.append(bbi)
        }
        toolbar.setItems(barItems, animated: false)
    }

    public override func layoutSubviews() {
        super.layoutSubviews()
        toolbar.frame = bounds
    }
}

// MARK: - 10. SearchField (UISearchBar — native iOS 26 Liquid Glass search control)

public final class WeltSearchField: UISearchBar, UISearchBarDelegate, WeltNodeView {
    public var weltSlot: UInt32 = 0
    public var weltGen: UInt32 = 0
    public var weltEmit: WeltEventEmitter?

    private var suppressEmit = false

    public override init(frame: CGRect) {
        super.init(frame: frame)
        delegate = self
        searchBarStyle = .minimal
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { nil }

    public func configure(value: String?, placeholder: String?, showsCancelButton: Bool, disabled: Bool) {
        self.placeholder = placeholder
        self.showsCancelButton = showsCancelButton
        self.searchTextField.isEnabled = !disabled
        if let value, text != value {
            suppressEmit = true
            text = value
            suppressEmit = false
        }
    }

    public func searchBar(_ searchBar: UISearchBar, textDidChange searchText: String) {
        guard !suppressEmit else { return }
        if let data = try? JSONSerialization.data(withJSONObject: ["value": searchText]),
           let json = String(data: data, encoding: .utf8) {
            weltEmit?(weltSlot, weltGen, "change", json)
        }
    }

    public func searchBarSearchButtonClicked(_ searchBar: UISearchBar) {
        let val = searchBar.text ?? ""
        if let data = try? JSONSerialization.data(withJSONObject: ["value": val]),
           let json = String(data: data, encoding: .utf8) {
            weltEmit?(weltSlot, weltGen, "submit", json)
        }
        resignFirstResponder()
    }

    public func searchBarCancelButtonClicked(_ searchBar: UISearchBar) {
        weltEmit?(weltSlot, weltGen, "cancel", "{}")
        resignFirstResponder()
    }

    public func searchBarTextDidBeginEditing(_ searchBar: UISearchBar) {
        weltEmit?(weltSlot, weltGen, "focus", "{}")
    }

    public func searchBarTextDidEndEditing(_ searchBar: UISearchBar) {
        weltEmit?(weltSlot, weltGen, "blur", "{}")
    }
}

// MARK: - 11. ProgressView (UIProgressView + UIActivityIndicatorView)

public final class WeltProgressView: UIView, WeltNodeView {
    public var weltSlot: UInt32 = 0
    public var weltGen: UInt32 = 0
    public var weltEmit: WeltEventEmitter?

    private let progressBar = UIProgressView(progressViewStyle: .default)
    private let spinner = UIActivityIndicatorView(style: .medium)
    private var isIndeterminate = false

    public override init(frame: CGRect) {
        super.init(frame: frame)
        addSubview(progressBar)
        spinner.hidesWhenStopped = true
        addSubview(spinner)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { nil }

    public func configure(value: Double?, total: Double, indeterminate: Bool, tint: UIColor?, trackTint: UIColor?) {
        isIndeterminate = indeterminate || value == nil
        if isIndeterminate {
            progressBar.isHidden = true
            spinner.isHidden = false
            spinner.color = tint ?? .secondaryLabel
            if !spinner.isAnimating { spinner.startAnimating() }
            accessibilityValue = "In progress"
        } else {
            spinner.stopAnimating()
            spinner.isHidden = true
            progressBar.isHidden = false
            let fraction = Float(max(0, min(1, (value ?? 0) / max(0.0001, total))))
            progressBar.setProgress(fraction, animated: false)
            if let tint { progressBar.progressTintColor = tint }
            if let trackTint { progressBar.trackTintColor = trackTint }
            accessibilityValue = "\(Int(round(fraction * 100)))%"
        }
        isAccessibilityElement = true
    }

    public override func layoutSubviews() {
        super.layoutSubviews()
        progressBar.frame = CGRect(x: 0, y: (bounds.height - 4) * 0.5, width: bounds.width, height: 4)
        spinner.center = CGPoint(x: bounds.midX, y: bounds.midY)
    }
}

// MARK: - 12. ColorPicker (UIColorWell)

public final class WeltColorPicker: UIColorWell, WeltNodeView {
    public var weltSlot: UInt32 = 0
    public var weltGen: UInt32 = 0
    public var weltEmit: WeltEventEmitter?

    private var suppressEmit = false

    public override init(frame: CGRect) {
        super.init(frame: frame)
        addTarget(self, action: #selector(handleColorChanged), for: .valueChanged)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { nil }

    public func configure(value: String?, title: String?, supportsAlpha: Bool, disabled: Bool) {
        self.title = title
        self.supportsAlpha = supportsAlpha
        self.isEnabled = !disabled
        if let value {
            suppressEmit = true
            selectedColor = parseHexOrCssColor(value)
            suppressEmit = false
        }
    }

    @objc private func handleColorChanged() {
        guard !suppressEmit, let c = selectedColor else { return }
        let hex = colorToHexString(c)
        weltEmit?(weltSlot, weltGen, "change", weltJSON(["value": hex]))
    }
}

// MARK: - 13. ShareLink (UIButton + UIActivityViewController with iOS 26 Liquid Glass)

public final class WeltShareLinkButton: UIButton, WeltNodeView {
    public var weltSlot: UInt32 = 0
    public var weltGen: UInt32 = 0
    public var weltEmit: WeltEventEmitter?

    public weak var presenterController: UIViewController?
    private var shareText: String?
    private var shareURL: URL?
    private var shareSubject: String?

    public override init(frame: CGRect) {
        super.init(frame: frame)
        addTarget(self, action: #selector(handleTap), for: .touchUpInside)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { nil }

    public func configure(title: String, icon: String?, variant: String, url: String?, text: String?, subject: String?) {
        shareText = text
        shareURL = url.flatMap(URL.init(string:))
        shareSubject = subject
        var cfg = WeltLiquidGlass.makeButtonConfiguration(variant: variant)
        cfg.title = title
        cfg.image = UIImage(systemName: icon ?? "square.and.arrow.up")
        cfg.imagePadding = 6
        self.configuration = cfg
        self.accessibilityLabel = title
    }

    @objc private func handleTap() {
        var items: [Any] = []
        if let shareText, !shareText.isEmpty { items.append(shareText) }
        if let shareURL { items.append(shareURL) }
        guard !items.isEmpty else { return }
        let vc = UIActivityViewController(activityItems: items, applicationActivities: nil)
        if let shareSubject {
            vc.setValue(shareSubject, forKey: "subject")
        }
        vc.completionWithItemsHandler = { [weak self] activity, completed, _, _ in
            guard let self else { return }
            self.weltEmit?(self.weltSlot, self.weltGen, "action", weltJSON(["completed": completed, "activityType": activity?.rawValue ?? ""]))
        }
        if let presenter = presenterController ?? window?.rootViewController {
            presenter.present(vc, animated: true)
        }
    }
}

// MARK: - 14. Gauge (System SwiftUI Gauge hosted in UIHostingController)

private struct WeltSwiftUIGaugeBody: View {
    let value: Double
    let minVal: Double
    let maxVal: Double
    let label: String
    let currentValueLabel: String
    let minLabel: String
    let maxLabel: String
    let styleName: String
    let tint: Color

    var body: some View {
        let clamped = max(minVal, min(maxVal, value))
        let base = SwiftUI.Gauge(value: clamped, in: minVal...max(minVal + 0.0001, maxVal)) {
            if !label.isEmpty { SwiftUI.Text(label) }
        } currentValueLabel: {
            if !currentValueLabel.isEmpty { SwiftUI.Text(currentValueLabel) }
        } minimumValueLabel: {
            if !minLabel.isEmpty { SwiftUI.Text(minLabel) }
        } maximumValueLabel: {
            if !maxLabel.isEmpty { SwiftUI.Text(maxLabel) }
        }
        .tint(tint)

        switch styleName {
        case "accessoryCircular":
            base.gaugeStyle(.accessoryCircular)
        case "accessoryCircularCapacity":
            base.gaugeStyle(.accessoryCircularCapacity)
        case "accessoryLinear":
            base.gaugeStyle(.accessoryLinear)
        case "accessoryLinearCapacity":
            base.gaugeStyle(.accessoryLinearCapacity)
        default:
            base.gaugeStyle(.linearCapacity)
        }
    }
}

public final class WeltGaugeView: UIView, WeltNodeView {
    public var weltSlot: UInt32 = 0
    public var weltGen: UInt32 = 0
    public var weltEmit: WeltEventEmitter?

    private var hosting: UIHostingController<WeltSwiftUIGaugeBody>?

    public func configure(
        value: Double,
        minVal: Double,
        maxVal: Double,
        label: String,
        currentValueLabel: String,
        minLabel: String,
        maxLabel: String,
        styleName: String,
        tint: UIColor?,
        parentController: UIViewController?
    ) {
        let content = WeltSwiftUIGaugeBody(
            value: value,
            minVal: minVal,
            maxVal: maxVal,
            label: label,
            currentValueLabel: currentValueLabel,
            minLabel: minLabel,
            maxLabel: maxLabel,
            styleName: styleName,
            tint: Color(tint ?? .systemBlue)
        )
        if let hosting {
            hosting.rootView = content
        } else {
            let hc = UIHostingController(rootView: content)
            hc.view.backgroundColor = .clear
            if let parent = parentController { parent.addChild(hc) }
            addSubview(hc.view)
            hc.view.frame = bounds
            if let parent = parentController { hc.didMove(toParent: parent) }
            hosting = hc
        }
        isAccessibilityElement = true
        accessibilityLabel = label.isEmpty ? "Gauge" : label
        accessibilityValue = currentValueLabel.isEmpty ? "\(value)" : currentValueLabel
    }

    public override func layoutSubviews() {
        super.layoutSubviews()
        hosting?.view.frame = bounds
    }
}
#endif
