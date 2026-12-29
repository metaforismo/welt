import Foundation
import WeltProtocol

// MARK: - Analytical Spring Physics & Timing Curves (Cross-Platform: iOS + macOS tests)

public struct WeltSpringSpec: Equatable, Sendable {
    public let response: Double
    public let dampingFraction: Double

    public init(response: Double = 0.35, dampingFraction: Double = 0.825) {
        self.response = max(0.02, min(10.0, response.isFinite ? response : 0.35))
        self.dampingFraction = max(0.05, min(5.0, dampingFraction.isFinite ? dampingFraction : 0.825))
    }

    public var angularFrequency: Double {
        (2.0 * Double.pi) / response
    }

    public static func fromCwht(durationMs: UInt16, bounceQ8: Int16) -> WeltTransitionSpec {
        let dur = max(0.05, Double(durationMs) / 1000.0)
        if bounceQ8 == WeltCwhtConstants.motionEaseOut {
            return .timing(WeltTimingSpec(duration: dur, easing: .easeOut))
        }
        let bounce = max(-0.9, min(0.95, Double(bounceQ8) / 256.0))
        let damping = max(0.1, 1.0 - bounce)
        return .spring(WeltSpringSpec(response: dur, dampingFraction: damping))
    }
}

public enum WeltEasing: Equatable, Sendable {
    case linear
    case easeIn
    case easeOut
    case easeInOut
    case cubicBezier(Double, Double, Double, Double)

    public var controlPoints: (Double, Double, Double, Double) {
        switch self {
        case .linear: return (0, 0, 1, 1)
        case .easeIn: return (0.42, 0, 1, 1)
        case .easeOut: return (0, 0, 0.58, 1)
        case .easeInOut: return (0.42, 0, 0.58, 1)
        case .cubicBezier(let x1, let y1, let x2, let y2):
            return (
                max(0, min(1, x1.isFinite ? x1 : 0.25)),
                y1.isFinite ? y1 : 0.1,
                max(0, min(1, x2.isFinite ? x2 : 0.25)),
                y2.isFinite ? y2 : 1.0
            )
        }
    }

    public func evaluate(_ progress: Double) -> Double {
        let x = max(0.0, min(1.0, progress))
        if self == .linear || x == 0 || x == 1 { return x }
        let (x1, y1, x2, y2) = controlPoints
        let t = solveParametricT(forX: x, x1: x1, x2: x2)
        return sampleBezier(t, p1: y1, p2: y2)
    }

    public func derivative(_ progress: Double) -> Double {
        let x = max(0.0, min(1.0, progress))
        if self == .linear { return 1.0 }
        let (x1, y1, x2, y2) = controlPoints
        let t = solveParametricT(forX: x, x1: x1, x2: x2)
        let dx = sampleBezierDeriv(t, p1: x1, p2: x2)
        let dy = sampleBezierDeriv(t, p1: y1, p2: y2)
        if abs(dx) < 1e-6 { return dy >= 0 ? 10.0 : -10.0 }
        return dy / dx
    }

    private func sampleBezier(_ t: Double, p1: Double, p2: Double) -> Double {
        let u = 1.0 - t
        return 3.0 * u * u * t * p1 + 3.0 * u * t * t * p2 + t * t * t
    }

    private func sampleBezierDeriv(_ t: Double, p1: Double, p2: Double) -> Double {
        let u = 1.0 - t
        return 3.0 * u * u * p1 + 6.0 * u * t * (p2 - p1) + 3.0 * t * t * (1.0 - p2)
    }

    private func solveParametricT(forX x: Double, x1: Double, x2: Double) -> Double {
        var t = x
        for _ in 0..<6 {
            let err = sampleBezier(t, p1: x1, p2: x2) - x
            if abs(err) < 1e-6 { return t }
            let d = sampleBezierDeriv(t, p1: x1, p2: x2)
            if abs(d) < 1e-6 { break }
            t -= err / d
            if t < 0 || t > 1 { break }
        }
        var lo = 0.0
        var hi = 1.0
        t = x
        for _ in 0..<14 {
            let val = sampleBezier(t, p1: x1, p2: x2)
            if abs(val - x) < 1e-6 { return t }
            if val < x { lo = t } else { hi = t }
            t = 0.5 * (lo + hi)
        }
        return t
    }
}

public struct WeltTimingSpec: Equatable, Sendable {
    public let duration: Double
    public let easing: WeltEasing

    public init(duration: Double = 0.25, easing: WeltEasing = .easeOut) {
        self.duration = max(0.0, min(30.0, duration.isFinite ? duration : 0.25))
        self.easing = easing
    }
}

public enum WeltTransitionSpec: Equatable, Sendable {
    case none
    case spring(WeltSpringSpec)
    case timing(WeltTimingSpec)

    public static func parse(from dict: [String: Any]?) -> WeltTransitionSpec {
        guard let d = dict else { return .spring(WeltSpringSpec()) }
        let kind = (d["kind"] as? String) ?? (d["type"] as? String) ?? "spring"
        if kind == "none" { return .none }
        if kind == "timing" {
            let durMs = (d["duration"] as? Double) ?? (d["durationMs"] as? Double) ?? 250.0
            let dur = durMs > 10.0 ? durMs / 1000.0 : durMs
            let easing: WeltEasing
            if let arr = d["easing"] as? [Double], arr.count == 4 {
                easing = .cubicBezier(arr[0], arr[1], arr[2], arr[3])
            } else if let name = d["easing"] as? String {
                switch name {
                case "linear": easing = .linear
                case "easeIn": easing = .easeIn
                case "easeInOut": easing = .easeInOut
                default: easing = .easeOut
                }
            } else {
                easing = .easeOut
            }
            return .timing(WeltTimingSpec(duration: dur, easing: easing))
        }
        let response = (d["response"] as? Double) ?? 0.35
        let damping = (d["damping"] as? Double) ?? (d["dampingFraction"] as? Double) ?? 0.825
        return .spring(WeltSpringSpec(response: response, dampingFraction: damping))
    }
}

/// Exact analytical scalar animation track supporting damped harmonic springs (under/critical/over-damped),
/// cubic-bezier timing curves, exact velocity continuity on mid-flight interruption, and automatic Reduce Motion.
public struct WeltAnimatedScalar: Sendable {
    private enum Mode: Sendable {
        case settled(Double)
        case spring(
            startTime: Double,
            target: Double,
            x0: Double,
            v0: Double,
            omega: Double,
            zeta: Double
        )
        case timing(
            startTime: Double,
            from: Double,
            to: Double,
            duration: Double,
            easing: WeltEasing
        )
    }

    private var mode: Mode
    public let isSpatial: Bool

    public init(value: Double, isSpatial: Bool = true) {
        self.mode = .settled(value)
        self.isSpatial = isSpatial
    }

    public var targetValue: Double {
        switch mode {
        case .settled(let v): return v
        case .spring(_, let target, _, _, _, _): return target
        case .timing(_, _, let to, _, _): return to
        }
    }

    public mutating func setImmediate(_ value: Double) {
        mode = .settled(value)
    }

    public mutating func animate(
        to target: Double,
        transition: WeltTransitionSpec,
        at now: Double,
        initialVelocity: Double? = nil,
        reduceMotion: Bool
    ) {
        let curPos = sample(at: now)
        let curVel = initialVelocity ?? velocity(at: now)

        if abs(target - curPos) < 1e-4 && abs(curVel) < 1e-3 {
            mode = .settled(target)
            return
        }

        // Reduce Motion is respected automatically without a single line from app code:
        // - Spatial transforms/layout/shared-element collapse immediately (no movement / no bounce)
        // - Non-spatial visual properties (e.g. opacity) use a subtle <= 120ms easeOut fade.
        let effectiveTransition: WeltTransitionSpec
        if reduceMotion {
            if isSpatial {
                mode = .settled(target)
                return
            } else {
                effectiveTransition = .timing(WeltTimingSpec(duration: 0.12, easing: .easeOut))
            }
        } else {
            effectiveTransition = transition
        }

        switch effectiveTransition {
        case .none:
            mode = .settled(target)
        case .spring(let spec):
            let omega = spec.angularFrequency
            let x0 = curPos - target
            mode = .spring(
                startTime: now,
                target: target,
                x0: x0,
                v0: curVel,
                omega: omega,
                zeta: spec.dampingFraction
            )
        case .timing(let spec):
            if spec.duration <= 0.001 {
                mode = .settled(target)
            } else {
                mode = .timing(
                    startTime: now,
                    from: curPos,
                    to: target,
                    duration: spec.duration,
                    easing: spec.easing
                )
            }
        }
    }

    public func sample(at now: Double) -> Double {
        switch mode {
        case .settled(let v):
            return v
        case .timing(let startTime, let from, let to, let duration, let easing):
            let dt = now - startTime
            if dt <= 0 { return from }
            if dt >= duration { return to }
            let p = easing.evaluate(dt / duration)
            return from + (to - from) * p
        case .spring(let startTime, let target, let x0, let v0, let omega, let zeta):
            let t = max(0.0, now - startTime)
            let (disp, _) = evalSpring(t: t, x0: x0, v0: v0, omega: omega, zeta: zeta)
            return target + disp
        }
    }

    public func velocity(at now: Double) -> Double {
        switch mode {
        case .settled:
            return 0
        case .timing(let startTime, let from, let to, let duration, let easing):
            let dt = now - startTime
            if dt < 0 || dt >= duration || duration <= 0 { return 0 }
            let d = easing.derivative(dt / duration)
            return ((to - from) / duration) * d
        case .spring(let startTime, _, let x0, let v0, let omega, let zeta):
            let t = max(0.0, now - startTime)
            let (_, vel) = evalSpring(t: t, x0: x0, v0: v0, omega: omega, zeta: zeta)
            return vel
        }
    }

    public func isSettled(at now: Double) -> Bool {
        switch mode {
        case .settled:
            return true
        case .timing(let startTime, _, _, let duration, _):
            return (now - startTime) >= duration
        case .spring(let startTime, _, let x0, let v0, let omega, let zeta):
            let t = now - startTime
            if t < 0 { return false }
            if t > 12.0 { return true }
            let (disp, vel) = evalSpring(t: t, x0: x0, v0: v0, omega: omega, zeta: zeta)
            return abs(disp) < 0.05 && abs(vel) < 0.5
        }
    }

    private func evalSpring(t: Double, x0: Double, v0: Double, omega: Double, zeta: Double) -> (Double, Double) {
        if zeta < 1.0 - 1e-6 {
            // Underdamped
            let wd = omega * sqrt(max(1e-12, 1.0 - zeta * zeta))
            let decay = exp(-zeta * omega * t)
            let c1 = x0
            let c2 = (v0 + zeta * omega * x0) / wd
            let cosT = cos(wd * t)
            let sinT = sin(wd * t)
            let x = decay * (c1 * cosT + c2 * sinT)
            let dx = decay * (
                (-zeta * omega * c1 + wd * c2) * cosT
                + (-zeta * omega * c2 - wd * c1) * sinT
            )
            return (x, dx)
        } else if zeta <= 1.0 + 1e-6 {
            // Critically damped
            let decay = exp(-omega * t)
            let c1 = x0
            let c2 = v0 + omega * x0
            let x = decay * (c1 + c2 * t)
            let dx = decay * (c2 - omega * (c1 + c2 * t))
            return (x, dx)
        } else {
            // Overdamped
            let s = omega * sqrt(zeta * zeta - 1.0)
            let r1 = -zeta * omega + s
            let r2 = -zeta * omega - s
            let denom = r1 - r2
            let c1 = (v0 - r2 * x0) / denom
            let c2 = (r1 * x0 - v0) / denom
            let e1 = exp(r1 * t)
            let e2 = exp(r2 * t)
            let x = c1 * e1 + c2 * e2
            let dx = c1 * r1 * e1 + c2 * r2 * e2
            return (x, dx)
        }
    }
}

// MARK: - Scroll & Finger Driven Piecewise-Linear Interpolation (Zero JS)

public enum WeltExtrapolateMode: String, Sendable {
    case clamp
    case extend
    case identity
}

public struct WeltMotionInterpolation: Equatable, Sendable {
    public let inputRange: [Double]
    public let outputRange: [Double]
    public let extrapolate: WeltExtrapolateMode

    public init(inputRange: [Double], outputRange: [Double], extrapolate: WeltExtrapolateMode = .clamp) {
        self.inputRange = inputRange
        self.outputRange = outputRange
        self.extrapolate = extrapolate
    }

    public func evaluate(_ input: Double) -> Double {
        let n = min(inputRange.count, outputRange.count)
        guard n >= 2 else { return outputRange.first ?? input }
        if !input.isFinite { return outputRange[0] }

        if input <= inputRange[0] {
            switch extrapolate {
            case .clamp: return outputRange[0]
            case .identity: return input
            case .extend:
                let dx = inputRange[1] - inputRange[0]
                if abs(dx) < 1e-9 { return outputRange[0] }
                let t = (input - inputRange[0]) / dx
                return outputRange[0] + t * (outputRange[1] - outputRange[0])
            }
        }
        if input >= inputRange[n - 1] {
            switch extrapolate {
            case .clamp: return outputRange[n - 1]
            case .identity: return input
            case .extend:
                let dx = inputRange[n - 1] - inputRange[n - 2]
                if abs(dx) < 1e-9 { return outputRange[n - 1] }
                let t = (input - inputRange[n - 2]) / dx
                return outputRange[n - 2] + t * (outputRange[n - 1] - outputRange[n - 2])
            }
        }

        for i in 0..<(n - 1) {
            let x0 = inputRange[i]
            let x1 = inputRange[i + 1]
            if input >= x0 && input <= x1 {
                let dx = x1 - x0
                if abs(dx) < 1e-9 { return outputRange[i + 1] }
                let t = (input - x0) / dx
                return outputRange[i] + t * (outputRange[i + 1] - outputRange[i])
            }
        }
        return outputRange[n - 1]
    }
}

// MARK: - Native UIKit Motion Engine (CADisplayLink on Main Thread, Zero JS per Frame)

#if canImport(UIKit)
import QuartzCore
import UIKit

public enum WeltAnimatedProperty: String, CaseIterable {
    case opacity
    case translateX
    case translateY
    case scaleX
    case scaleY
    case rotateDeg
    case borderRadius
    case frameX
    case frameY
    case frameW
    case frameH

    public var isSpatial: Bool {
        self != .opacity && self != .borderRadius
    }
}

public struct WeltScrollLinkBinding {
    public let sourceTestID: String
    public let sourceSlot: UInt32?
    public let targetSlot: UInt32
    public let axis: String // "x" or "y"
    public let property: WeltAnimatedProperty
    public let interpolation: WeltMotionInterpolation
}

public struct WeltGestureLinkBinding {
    public let sourceSlot: UInt32
    public let targetSlot: UInt32
    public let gesture: String // "pan", "pinch", "rotate"
    public let axis: String // "x", "y", "both", "scale", "rotation"
    public let property: WeltAnimatedProperty
    public let interpolation: WeltMotionInterpolation?
    public let snapBack: WeltTransitionSpec?
    public let rubberBandRange: (min: Double, max: Double)?
}

private final class WeltNodeMotionState {
    var tracks: [WeltAnimatedProperty: WeltAnimatedScalar] = [:]
    var baseTransformValues: (tx: Double, ty: Double, sx: Double, sy: Double, rot: Double) = (0, 0, 1, 1, 0)
    var drivenOffsets: [WeltAnimatedProperty: Double] = [:]
    var hasCommittedFrame = false
    var layoutTransition: WeltTransitionSpec?
    var exitConfig: [String: Any]?
    var sharedElementId: String?
    var didRunEnter = false
}

private final class WeltExitingItem {
    let view: UIView
    var tracks: [WeltAnimatedProperty: WeltAnimatedScalar]
    let baseCenter: CGPoint

    init(view: UIView, tracks: [WeltAnimatedProperty: WeltAnimatedScalar]) {
        self.view = view
        self.tracks = tracks
        self.baseCenter = view.center
    }
}

private final class WeltSharedFlight {
    let overlay: UIView
    weak var destView: UIView?
    var x: WeltAnimatedScalar
    var y: WeltAnimatedScalar
    var w: WeltAnimatedScalar
    var h: WeltAnimatedScalar
    var radius: WeltAnimatedScalar

    init(
        overlay: UIView,
        destView: UIView,
        from: CGRect,
        to: CGRect,
        fromRadius: Double,
        toRadius: Double,
        transition: WeltTransitionSpec,
        now: Double,
        reduceMotion: Bool
    ) {
        self.overlay = overlay
        self.destView = destView
        self.x = WeltAnimatedScalar(value: Double(from.origin.x), isSpatial: true)
        self.y = WeltAnimatedScalar(value: Double(from.origin.y), isSpatial: true)
        self.w = WeltAnimatedScalar(value: Double(from.size.width), isSpatial: true)
        self.h = WeltAnimatedScalar(value: Double(from.size.height), isSpatial: true)
        self.radius = WeltAnimatedScalar(value: fromRadius, isSpatial: false)
        self.x.animate(to: Double(to.origin.x), transition: transition, at: now, reduceMotion: reduceMotion)
        self.y.animate(to: Double(to.origin.y), transition: transition, at: now, reduceMotion: reduceMotion)
        self.w.animate(to: Double(to.size.width), transition: transition, at: now, reduceMotion: reduceMotion)
        self.h.animate(to: Double(to.size.height), transition: transition, at: now, reduceMotion: reduceMotion)
        self.radius.animate(to: toRadius, transition: transition, at: now, reduceMotion: reduceMotion)
    }
}

private struct DepartedSharedSnapshot {
    let frameInWindow: CGRect
    let cornerRadius: Double
    let snapshot: UIView?
    let backgroundColor: UIColor?
    let timestamp: CFTimeInterval
}

/// Main-thread native motion coordinator driven by `CADisplayLink`.
/// Animates springs, timing curves, enter/exit/layout transitions, shared elements,
/// scroll-linked values, and finger-linked values at 60/120 fps completely off the JS thread.
public final class WeltNativeMotionController: NSObject {
    public var reduceMotionOverride: Bool?
    public var reduceMotion: Bool {
        reduceMotionOverride ?? UIAccessibility.isReduceMotionEnabled
    }

    public weak var viewLookupHost: WeltViewTree?

    private var states: [UInt32: WeltNodeMotionState] = [:]
    private var exiting: [WeltExitingItem] = []
    private var sharedSnapshots: [String: DepartedSharedSnapshot] = [:]
    private var activeFlights: [String: WeltSharedFlight] = [:]
    private var scrollLinks: [WeltScrollLinkBinding] = []
    private var gestureLinks: [WeltGestureLinkBinding] = []
    private var displayLink: CADisplayLink?
    private var activeSlots: Set<UInt32> = []

    public private(set) var renderedFrameCount: Int = 0
    public var onTickHook: ((CFTimeInterval) -> Void)?
    public var hasRegisteredNodes: Bool { !states.isEmpty }

    public override init() {
        super.init()
    }

    deinit {
        displayLink?.invalidate()
    }

    private func state(for slot: UInt32) -> WeltNodeMotionState {
        if let existing = states[slot] { return existing }
        let s = WeltNodeMotionState()
        states[slot] = s
        return s
    }

    public func reset() {
        displayLink?.invalidate()
        displayLink = nil
        for item in exiting { item.view.removeFromSuperview() }
        exiting.removeAll()
        for (_, f) in activeFlights {
            f.destView?.weltSetHidden(.flight, false)
            f.overlay.removeFromSuperview()
        }
        activeFlights.removeAll()
        sharedSnapshots.removeAll()
        states.removeAll()
        scrollLinks.removeAll()
        gestureLinks.removeAll()
        activeSlots.removeAll()
    }

    // MARK: - Registration from ViewTree

    public func configureNode(
        slot: UInt32,
        view: UIView,
        enter: [String: Any]?,
        exit: [String: Any]?,
        layoutTransition: [String: Any]?,
        motion: [String: Any]?,
        sharedElementId: String?,
        scrollLinks newScrollLinks: [WeltScrollLinkBinding],
        gestureLinks newGestureLinks: [WeltGestureLinkBinding]
    ) {
        let st = state(for: slot)
        st.exitConfig = exit
        st.layoutTransition = layoutTransition.map { WeltTransitionSpec.parse(from: $0) }
        st.sharedElementId = sharedElementId

        // Replace bindings owned by this targetSlot
        scrollLinks.removeAll { $0.targetSlot == slot }
        scrollLinks.append(contentsOf: newScrollLinks)
        gestureLinks.removeAll { $0.sourceSlot == slot }
        gestureLinks.append(contentsOf: newGestureLinks)

        let now = CACurrentMediaTime()

        // Enter animation on first mount
        if !st.didRunEnter {
            st.didRunEnter = true
            if let enter {
                let trans = WeltTransitionSpec.parse(from: enter["transition"] as? [String: Any])
                if let op = enter["opacity"] as? Double {
                    var tr = WeltAnimatedScalar(value: op, isSpatial: false)
                    tr.animate(to: Double(view.alpha), transition: trans, at: now, reduceMotion: reduceMotion)
                    st.tracks[.opacity] = tr
                    view.alpha = CGFloat(tr.sample(at: now))
                }
                if !reduceMotion {
                    if let tx = enter["translateX"] as? Double {
                        var tr = WeltAnimatedScalar(value: tx, isSpatial: true)
                        tr.animate(to: st.baseTransformValues.tx, transition: trans, at: now, reduceMotion: false)
                        st.tracks[.translateX] = tr
                    }
                    if let ty = enter["translateY"] as? Double {
                        var tr = WeltAnimatedScalar(value: ty, isSpatial: true)
                        tr.animate(to: st.baseTransformValues.ty, transition: trans, at: now, reduceMotion: false)
                        st.tracks[.translateY] = tr
                    }
                    if let sc = enter["scale"] as? Double {
                        var sx = WeltAnimatedScalar(value: sc, isSpatial: true)
                        var sy = WeltAnimatedScalar(value: sc, isSpatial: true)
                        sx.animate(to: st.baseTransformValues.sx, transition: trans, at: now, reduceMotion: false)
                        sy.animate(to: st.baseTransformValues.sy, transition: trans, at: now, reduceMotion: false)
                        st.tracks[.scaleX] = sx
                        st.tracks[.scaleY] = sy
                    }
                    if let rot = enter["rotateDeg"] as? Double {
                        var r = WeltAnimatedScalar(value: rot, isSpatial: true)
                        r.animate(to: st.baseTransformValues.rot, transition: trans, at: now, reduceMotion: false)
                        st.tracks[.rotateDeg] = r
                    }
                }
                if !st.tracks.isEmpty {
                    activeSlots.insert(slot)
                    applyTracks(for: slot, view: view, at: now)
                    ensureDisplayLink()
                }
            }
        }

        // Explicit declarative motion targets (e.g. motion={{ translateX, translateY, scale, opacity, rotateDeg, transition }})
        if let motion {
            let trans = WeltTransitionSpec.parse(from: motion["transition"] as? [String: Any])
            let pairs: [(WeltAnimatedProperty, Double?)] = [
                (.opacity, motion["opacity"] as? Double),
                (.translateX, motion["translateX"] as? Double),
                (.translateY, motion["translateY"] as? Double),
                (.scaleX, (motion["scaleX"] as? Double) ?? (motion["scale"] as? Double)),
                (.scaleY, (motion["scaleY"] as? Double) ?? (motion["scale"] as? Double)),
                (.rotateDeg, motion["rotateDeg"] as? Double),
                (.borderRadius, motion["borderRadius"] as? Double),
            ]
            var started = false
            for (prop, maybeTarget) in pairs {
                guard let target = maybeTarget else { continue }
                let defaultCur: Double
                switch prop {
                case .opacity: defaultCur = Double(view.alpha)
                case .scaleX: defaultCur = st.baseTransformValues.sx
                case .scaleY: defaultCur = st.baseTransformValues.sy
                case .translateX: defaultCur = st.baseTransformValues.tx
                case .translateY: defaultCur = st.baseTransformValues.ty
                case .rotateDeg: defaultCur = st.baseTransformValues.rot
                case .borderRadius: defaultCur = Double(view.layer.cornerRadius)
                default: defaultCur = 0
                }
                var tr = st.tracks[prop] ?? WeltAnimatedScalar(value: defaultCur, isSpatial: prop.isSpatial)
                tr.animate(to: target, transition: trans, at: now, reduceMotion: reduceMotion)
                st.tracks[prop] = tr
                started = true
            }
            if started {
                activeSlots.insert(slot)
                applyTracks(for: slot, view: view, at: now)
                ensureDisplayLink()
            }
        }
    }

    public func animateProperty(
        slot: UInt32,
        view: UIView,
        property: WeltAnimatedProperty,
        to target: Double,
        transition: WeltTransitionSpec,
        initialVelocity: Double? = nil
    ) {
        let now = CACurrentMediaTime()
        let st = state(for: slot)
        let currentDefault: Double
        switch property {
        case .opacity: currentDefault = Double(view.alpha)
        case .borderRadius: currentDefault = Double(view.layer.cornerRadius)
        case .scaleX: currentDefault = st.baseTransformValues.sx
        case .scaleY: currentDefault = st.baseTransformValues.sy
        case .translateX: currentDefault = st.baseTransformValues.tx
        case .translateY: currentDefault = st.baseTransformValues.ty
        case .rotateDeg: currentDefault = st.baseTransformValues.rot
        case .frameX: currentDefault = Double(view.frame.origin.x)
        case .frameY: currentDefault = Double(view.frame.origin.y)
        case .frameW: currentDefault = Double(view.frame.size.width)
        case .frameH: currentDefault = Double(view.frame.size.height)
        }
        var tr = st.tracks[property] ?? WeltAnimatedScalar(value: currentDefault, isSpatial: property.isSpatial)
        tr.animate(to: target, transition: transition, at: now, initialVelocity: initialVelocity, reduceMotion: reduceMotion)
        st.tracks[property] = tr
        activeSlots.insert(slot)
        applyTracks(for: slot, view: view, at: now)
        ensureDisplayLink()
    }

    public func setBaseTransform(slot: UInt32, tx: Double, ty: Double, sx: Double, sy: Double, rot: Double) {
        guard let st = states[slot] else { return }
        st.baseTransformValues = (tx, ty, sx, sy, rot)
    }

    /// Applies layout rect to `view`, animating smoothly when `layoutTransition` is set
    /// and launching a shared-element flight when matching a recently departed `sharedElementId`.
    public func applyLaidOutFrame(_ rect: CGRect, forSlot slot: UInt32, view: UIView) {
        guard let st = states[slot] else {
            if view.frame != rect { view.frame = rect }
            return
        }

        let now = CACurrentMediaTime()

        // Check if this view enters with a sharedElementId that recently departed from another screen
        if let sharedId = st.sharedElementId,
           !st.hasCommittedFrame,
           let departed = sharedSnapshots.removeValue(forKey: sharedId),
           (now - departed.timestamp) < 0.75,
           let window = view.window {
            view.frame = rect
            st.hasCommittedFrame = true
            let destInWin = view.convert(view.bounds, to: window)
            if !reduceMotion && destInWin.width > 0 && destInWin.height > 0 {
                let overlay = departed.snapshot ?? UIView(frame: departed.frameInWindow)
                overlay.frame = departed.frameInWindow
                if departed.snapshot == nil {
                    overlay.backgroundColor = departed.backgroundColor ?? view.backgroundColor
                }
                overlay.layer.cornerRadius = CGFloat(departed.cornerRadius)
                overlay.clipsToBounds = true
                overlay.isUserInteractionEnabled = false
                window.addSubview(overlay)
                view.weltSetHidden(.flight, true)
                view.weltOnFlightCancellation { [weak self, weak overlay] in
                    overlay?.removeFromSuperview()
                    if self?.activeFlights[sharedId]?.overlay === overlay {
                        self?.activeFlights.removeValue(forKey: sharedId)
                    }
                }

                let flight = WeltSharedFlight(
                    overlay: overlay,
                    destView: view,
                    from: departed.frameInWindow,
                    to: destInWin,
                    fromRadius: departed.cornerRadius,
                    toRadius: Double(view.layer.cornerRadius),
                    transition: st.layoutTransition ?? .spring(WeltSpringSpec(response: 0.42, dampingFraction: 0.84)),
                    now: now,
                    reduceMotion: false
                )
                activeFlights[sharedId] = flight
                ensureDisplayLink()
                return
            }
            return
        }

        if let trans = st.layoutTransition, st.hasCommittedFrame, view.frame != rect, !reduceMotion {
            let curX = st.tracks[.frameX]?.sample(at: now) ?? Double(view.frame.origin.x)
            let curY = st.tracks[.frameY]?.sample(at: now) ?? Double(view.frame.origin.y)
            let curW = st.tracks[.frameW]?.sample(at: now) ?? Double(view.frame.size.width)
            let curH = st.tracks[.frameH]?.sample(at: now) ?? Double(view.frame.size.height)

            var tx = st.tracks[.frameX] ?? WeltAnimatedScalar(value: curX, isSpatial: true)
            var ty = st.tracks[.frameY] ?? WeltAnimatedScalar(value: curY, isSpatial: true)
            var tw = st.tracks[.frameW] ?? WeltAnimatedScalar(value: curW, isSpatial: true)
            var th = st.tracks[.frameH] ?? WeltAnimatedScalar(value: curH, isSpatial: true)

            tx.animate(to: Double(rect.origin.x), transition: trans, at: now, reduceMotion: false)
            ty.animate(to: Double(rect.origin.y), transition: trans, at: now, reduceMotion: false)
            tw.animate(to: Double(rect.size.width), transition: trans, at: now, reduceMotion: false)
            th.animate(to: Double(rect.size.height), transition: trans, at: now, reduceMotion: false)

            st.tracks[.frameX] = tx
            st.tracks[.frameY] = ty
            st.tracks[.frameW] = tw
            st.tracks[.frameH] = th
            activeSlots.insert(slot)
            ensureDisplayLink()
        } else {
            st.hasCommittedFrame = true
            let savedTransform = view.transform
            if savedTransform != .identity { view.transform = .identity }
            if view.frame != rect { view.frame = rect }
            if savedTransform != .identity { view.transform = savedTransform }
        }
    }

    /// Captures shared-element snapshot and/or runs exit animation before detaching a removed view.
    /// Returns `true` if the motion controller took ownership of removing `view` asynchronously.
    public func handleWillRemove(slot: UInt32, view: UIView) -> Bool {
        let now = CACurrentMediaTime()
        defer {
            states.removeValue(forKey: slot)
            activeSlots.remove(slot)
            scrollLinks.removeAll { $0.targetSlot == slot || $0.sourceSlot == slot }
            gestureLinks.removeAll { $0.sourceSlot == slot || $0.targetSlot == slot }
        }

        guard let st = states[slot] else { return false }

        if let sharedId = st.sharedElementId, let window = view.window {
            let winFrame = view.convert(view.bounds, to: window)
            let snap = view.snapshotView(afterScreenUpdates: false)
            sharedSnapshots[sharedId] = DepartedSharedSnapshot(
                frameInWindow: winFrame,
                cornerRadius: Double(view.layer.cornerRadius),
                snapshot: snap,
                backgroundColor: view.backgroundColor,
                timestamp: now
            )
        }

        guard let exitCfg = st.exitConfig, view.superview != nil else { return false }
        let trans = WeltTransitionSpec.parse(from: exitCfg["transition"] as? [String: Any])
        var exitTracks: [WeltAnimatedProperty: WeltAnimatedScalar] = [:]

        let targetOp = (exitCfg["opacity"] as? Double) ?? 0.0
        var opTrack = WeltAnimatedScalar(value: Double(view.alpha), isSpatial: false)
        opTrack.animate(to: targetOp, transition: trans, at: now, reduceMotion: reduceMotion)
        exitTracks[.opacity] = opTrack

        if !reduceMotion {
            if let tx = exitCfg["translateX"] as? Double {
                var t = WeltAnimatedScalar(value: st.baseTransformValues.tx, isSpatial: true)
                t.animate(to: tx, transition: trans, at: now, reduceMotion: false)
                exitTracks[.translateX] = t
            }
            if let ty = exitCfg["translateY"] as? Double {
                var t = WeltAnimatedScalar(value: st.baseTransformValues.ty, isSpatial: true)
                t.animate(to: ty, transition: trans, at: now, reduceMotion: false)
                exitTracks[.translateY] = t
            }
            if let sc = exitCfg["scale"] as? Double {
                var sx = WeltAnimatedScalar(value: st.baseTransformValues.sx, isSpatial: true)
                var sy = WeltAnimatedScalar(value: st.baseTransformValues.sy, isSpatial: true)
                sx.animate(to: sc, transition: trans, at: now, reduceMotion: false)
                sy.animate(to: sc, transition: trans, at: now, reduceMotion: false)
                exitTracks[.scaleX] = sx
                exitTracks[.scaleY] = sy
            }
        }

        view.isUserInteractionEnabled = false
        exiting.append(WeltExitingItem(view: view, tracks: exitTracks))
        ensureDisplayLink()
        return true
    }

    // MARK: - Zero-JS Scroll & Gesture Drivers

    public func notifyScroll(sourceSlot: UInt32, sourceTestID: String?, offsetX: CGFloat, offsetY: CGFloat) {
        guard !scrollLinks.isEmpty else { return }
        let now = CACurrentMediaTime()
        for link in scrollLinks {
            let matchSlot = link.sourceSlot == sourceSlot
            let matchId = !link.sourceTestID.isEmpty && link.sourceTestID == sourceTestID
            guard matchSlot || matchId else { continue }
            guard let targetView = viewLookupHost?.view(forSlot: link.targetSlot) else { continue }
            let input = link.axis == "x" ? Double(offsetX) : Double(offsetY)
            let value = link.interpolation.evaluate(input)
            let st = state(for: link.targetSlot)
            if reduceMotion && link.property.isSpatial { continue }
            st.drivenOffsets[link.property] = value
            applyTracks(for: link.targetSlot, view: targetView, at: now)
        }
    }

    public func notifyGestureDrive(
        sourceSlot: UInt32,
        gesture: String,
        translation: CGPoint,
        velocity: CGPoint,
        scale: CGFloat,
        rotationRad: CGFloat,
        ended: Bool
    ) {
        let matching = gestureLinks.filter { $0.sourceSlot == sourceSlot && $0.gesture == gesture }
        guard !matching.isEmpty else { return }
        let now = CACurrentMediaTime()

        for link in matching {
            guard let targetView = viewLookupHost?.view(forSlot: link.targetSlot) else { continue }
            if reduceMotion && link.property.isSpatial { continue }
            let rawInput: Double
            let rawVel: Double
            switch link.gesture {
            case "pinch":
                rawInput = Double(scale)
                rawVel = Double(velocity.x)
            case "rotate":
                rawInput = Double(rotationRad * 180.0 / .pi)
                rawVel = Double(velocity.x)
            default:
                if link.axis == "y" {
                    rawInput = Double(translation.y)
                    rawVel = Double(velocity.y)
                } else {
                    rawInput = Double(translation.x)
                    rawVel = Double(velocity.x)
                }
            }

            var val = link.interpolation?.evaluate(rawInput) ?? rawInput
            if let range = link.rubberBandRange {
                if val < range.min {
                    let excess = range.min - val
                    val = range.min - excess * 0.35
                } else if val > range.max {
                    let excess = val - range.max
                    val = range.max + excess * 0.35
                }
            }

            let st = state(for: link.targetSlot)
            if ended, let snapBack = link.snapBack {
                let targetRest: Double = (link.property == .scaleX || link.property == .scaleY || link.property == .opacity) ? 1.0 : 0.0
                st.drivenOffsets.removeValue(forKey: link.property)
                var tr = WeltAnimatedScalar(value: val, isSpatial: link.property.isSpatial)
                tr.animate(to: targetRest, transition: snapBack, at: now, initialVelocity: rawVel, reduceMotion: reduceMotion)
                st.tracks[link.property] = tr
                activeSlots.insert(link.targetSlot)
                applyTracks(for: link.targetSlot, view: targetView, at: now)
                ensureDisplayLink()
            } else if ended {
                st.drivenOffsets[link.property] = val
                applyTracks(for: link.targetSlot, view: targetView, at: now)
            } else {
                st.tracks.removeValue(forKey: link.property)
                st.drivenOffsets[link.property] = val
                applyTracks(for: link.targetSlot, view: targetView, at: now)
            }
        }
    }

    // MARK: - CADisplayLink Tick

    public func ensureDisplayLink() {
        guard displayLink == nil else { return }
        let link = CADisplayLink(target: self, selector: #selector(handleDisplayLink(_:)))
        link.add(to: .main, forMode: .common)
        displayLink = link
    }

    @objc private func handleDisplayLink(_ link: CADisplayLink) {
        let now = CACurrentMediaTime()
        renderedFrameCount += 1
        onTickHook?(now)

        var stillActive: Set<UInt32> = []
        for slot in activeSlots {
            guard let view = viewLookupHost?.view(forSlot: slot), let st = states[slot] else { continue }
            applyTracks(for: slot, view: view, at: now)
            let anyRunning = st.tracks.values.contains { !$0.isSettled(at: now) }
            if anyRunning {
                stillActive.insert(slot)
            } else {
                // Keep final settled values applied, remove settled tracks
                for (prop, tr) in st.tracks {
                    if prop == .translateX { st.baseTransformValues.tx = tr.targetValue }
                    else if prop == .translateY { st.baseTransformValues.ty = tr.targetValue }
                    else if prop == .scaleX { st.baseTransformValues.sx = tr.targetValue }
                    else if prop == .scaleY { st.baseTransformValues.sy = tr.targetValue }
                    else if prop == .rotateDeg { st.baseTransformValues.rot = tr.targetValue }
                }
                st.tracks.removeAll()
            }
        }
        activeSlots = stillActive

        // Step exiting views
        var remainingExiting: [WeltExitingItem] = []
        for item in exiting {
            if let op = item.tracks[.opacity] {
                item.view.alpha = CGFloat(max(0, min(1, op.sample(at: now))))
            }
            let tx = item.tracks[.translateX]?.sample(at: now) ?? 0
            let ty = item.tracks[.translateY]?.sample(at: now) ?? 0
            let sx = item.tracks[.scaleX]?.sample(at: now) ?? 1
            let sy = item.tracks[.scaleY]?.sample(at: now) ?? 1
            var t = CGAffineTransform.identity
            t = t.translatedBy(x: CGFloat(tx), y: CGFloat(ty))
            t = t.scaledBy(x: CGFloat(sx), y: CGFloat(sy))
            item.view.transform = t

            if item.tracks.values.contains(where: { !$0.isSettled(at: now) }) {
                remainingExiting.append(item)
            } else {
                item.view.removeFromSuperview()
            }
        }
        exiting = remainingExiting

        // Step shared-element flights
        var finishedFlights: [String] = []
        for (id, flight) in activeFlights {
            let rx = flight.x.sample(at: now)
            let ry = flight.y.sample(at: now)
            let rw = max(1, flight.w.sample(at: now))
            let rh = max(1, flight.h.sample(at: now))
            flight.overlay.frame = CGRect(x: rx, y: ry, width: rw, height: rh)
            flight.overlay.layer.cornerRadius = CGFloat(max(0, flight.radius.sample(at: now)))
            let settled = flight.x.isSettled(at: now)
                && flight.y.isSettled(at: now)
                && flight.w.isSettled(at: now)
                && flight.h.isSettled(at: now)
            if settled {
                flight.destView?.weltSetHidden(.flight, false)
                flight.overlay.removeFromSuperview()
                finishedFlights.append(id)
            }
        }
        for id in finishedFlights {
            activeFlights.removeValue(forKey: id)
        }

        if activeSlots.isEmpty && exiting.isEmpty && activeFlights.isEmpty && onTickHook == nil {
            link.invalidate()
            displayLink = nil
        }
    }

    private func applyTracks(for slot: UInt32, view: UIView, at now: Double) {
        guard let st = states[slot] else { return }

        if let drivenOp = st.drivenOffsets[.opacity] {
            view.alpha = CGFloat(max(0, min(1, drivenOp)))
        } else if let tr = st.tracks[.opacity] {
            view.alpha = CGFloat(max(0, min(1, tr.sample(at: now))))
        }

        if let drivenRad = st.drivenOffsets[.borderRadius] {
            view.layer.cornerRadius = CGFloat(max(0, drivenRad))
        } else if let tr = st.tracks[.borderRadius] {
            view.layer.cornerRadius = CGFloat(max(0, tr.sample(at: now)))
        }

        if st.tracks[.frameX] != nil || st.tracks[.frameY] != nil || st.tracks[.frameW] != nil || st.tracks[.frameH] != nil {
            let fx = st.tracks[.frameX]?.sample(at: now) ?? Double(view.frame.origin.x)
            let fy = st.tracks[.frameY]?.sample(at: now) ?? Double(view.frame.origin.y)
            let fw = max(0, st.tracks[.frameW]?.sample(at: now) ?? Double(view.frame.size.width))
            let fh = max(0, st.tracks[.frameH]?.sample(at: now) ?? Double(view.frame.size.height))
            let saved = view.transform
            if saved != .identity { view.transform = .identity }
            view.frame = CGRect(x: fx, y: fy, width: fw, height: fh)
            if saved != .identity { view.transform = saved }
        }

        let tx = (st.tracks[.translateX]?.sample(at: now) ?? st.baseTransformValues.tx) + (st.drivenOffsets[.translateX] ?? 0)
        let ty = (st.tracks[.translateY]?.sample(at: now) ?? st.baseTransformValues.ty) + (st.drivenOffsets[.translateY] ?? 0)
        let sx = st.drivenOffsets[.scaleX] ?? st.tracks[.scaleX]?.sample(at: now) ?? st.baseTransformValues.sx
        let sy = st.drivenOffsets[.scaleY] ?? st.tracks[.scaleY]?.sample(at: now) ?? st.baseTransformValues.sy
        let rot = (st.tracks[.rotateDeg]?.sample(at: now) ?? st.baseTransformValues.rot) + (st.drivenOffsets[.rotateDeg] ?? 0)

        if abs(tx) > 1e-4 || abs(ty) > 1e-4 || abs(sx - 1) > 1e-4 || abs(sy - 1) > 1e-4 || abs(rot) > 1e-4 {
            var t = CGAffineTransform.identity
            t = t.translatedBy(x: CGFloat(tx), y: CGFloat(ty))
            t = t.rotated(by: CGFloat(rot * .pi / 180.0))
            t = t.scaledBy(x: CGFloat(sx), y: CGFloat(sy))
            view.transform = t
        } else {
            view.transform = .identity
        }
    }
}
#endif
