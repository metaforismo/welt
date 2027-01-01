#if canImport(UIKit)
import CoreText
import CWeltLayout
import UIKit
import WeltProtocol

#if DEBUG
final class WeltPropertyWarnings {
    static let shared = WeltPropertyWarnings()
    private var reported: [WeltElementKind: Set<String>] = [:]

    private func known(_ key: String, on kind: WeltElementKind) -> Bool {
        switch key {
        case "accessible", "accessibilityLevel", "accessibilityLanguage", "accessibilityExpanded",
             "accessibilityChecked", "accessibilityPressed", "accessibilityRequired", "accessibilityInvalid",
             "accessibilityValueNow", "accessibilityValueMin", "accessibilityValueMax", "accessibilityLiveRegion",
             "accessibilityViewIsModal", "accessibilityLabel", "accessibilityHint", "accessibilityValue", "accessibilityHidden",
             "accessibilityRole", "accessibilityActions", "role", "selected", "disabled",
             "testID", "glassEffect", "enter", "exit", "layoutTransition", "motion", "sharedElementId",
             "scrollLink", "gestureLink", "draggable", "droppable", "cwhtTableId", "dragPayload",
             "longPressMinDuration", "placeholder", "value":
            return true
        case "keyboardType", "returnKeyType", "autocapitalize", "autocorrect", "contentType",
             "readOnly", "maxLength", "focused":
            return kind == .textField || kind == .textArea
        case "secure", "type":
            return kind == .textField
        default:
            return false
        }
    }

    func check(_ kind: WeltElementKind, _ keys: some Sequence<String>, warn: (String) -> Void) {
        let field = kind == .textField || kind == .textArea
        for key in keys where field || key.hasPrefix("accessibility") || key == "accessible" {
            if known(key, on: kind) { continue }
            if reported[kind, default: []].insert(key).inserted {
                warn("Welt: \(kind) cannot display \(key)")
            }
        }
    }
}
#endif

let datePrompts = ["date": "Choose a date", "time": "Choose a time"]

private let stateWords: [(String, String, String?, String?)] = [
    ("accessibilityExpanded", "Expanded", "Collapsed", nil),
    ("accessibilityChecked", "Checked", "Not checked", "Mixed"),
    ("accessibilityPressed", "Pressed", nil, "Mixed"),
    ("accessibilityRequired", "Required", nil, nil),
    ("accessibilityInvalid", "Invalid", nil, nil),
]

public struct WeltEnvironmentTraits {
    public var colorScheme: String = "light"
    public var fontScale: CGFloat = 1.0
    public var boldText: Bool = false
    public var isRTL: Bool = false
    public var reduceMotion: Bool = false
    public var highContrast: Bool = false
    public var safeArea: UIEdgeInsets = .zero
    public var keyboardHeight: CGFloat = 0
}

public struct WeltCommitTiming: Sendable {
    public var decodeMs: Double = 0
    public var stateApplyMs: Double = 0
    public var reconcileViewsMs: Double = 0
    public var syncHierarchyMs: Double = 0
    public var layoutMs: Double = 0
    public var totalMs: Double = 0
}

public struct WeltFrameEntry: Encodable {
    public let slot: UInt32
    public let kind: String
    public let testID: String
    public let label: String
    public let x: Double
    public let y: Double
    public let width: Double
    public let height: Double
}

/// Applies validated Welt protocol commits to real UIKit views and navigation controllers,
/// runs the Rust CSS Flexbox layout engine with CoreText measurement, and updates frames.
public final class WeltViewTree {
    var announce: (UIAccessibility.Notification, Any?) -> Void = UIAccessibility.post
    private var liveRegions: [UInt32: (assertive: Bool, text: String?)] = [:]
    private var accessibility: [UInt32: (element: Bool, added: UIAccessibilityTraits)] = [:]
    public let state = WeltProtocolState()
    public let layoutEngine = WeltLayoutEngine()
    public let motion = WeltNativeMotionController()
    public var emitEvent: WeltEventEmitter?
    public var traits = WeltEnvironmentTraits()
    public private(set) var cwhtBundle: WeltCwhtBundle?
    public private(set) var rootThemeId: UInt16 = 0
    public private(set) var lastTiming = WeltCommitTiming()

    public weak var rootContainerView: UIView?
    public weak var hostViewController: UIViewController?

    private var views: [UInt32: UIView] = [:]
    private var gestures: [UInt32: WeltGestureAttachment] = [:]
    private var nodeStateBits: [UInt32: UInt16] = [:]
    private var controlMeasurements: [UInt32: WeltControlSize] = [:]
    private var navStacks: [UInt32: WeltNavStackController] = [:]
    private var navScreens: [UInt32: WeltScreenViewController] = [:]
    private var tabBars: [UInt32: WeltTabBarController] = [:]
    private var tabWrappers: [UInt32: UIViewController] = [:]
    private var presentedSheets: [UInt32: WeltSheetViewController] = [:]
    private var presentedAlerts: [UInt32: UIAlertController] = [:]
    private var activeRootController: UIViewController?
    private var lastBounds: CGSize = .zero

    public init() {
        motion.viewLookupHost = self
    }

    public func loadCwhtBundle(_ data: Data) -> String? {
        switch WeltCwhtBundle.decode(data) {
        case .failure(let err):
            return "\(err.code): \(err.reason)"
        case .success(let bundle):
            self.cwhtBundle = bundle
            refreshTraits()
            return nil
        }
    }

    /// Switches root theme directly in native code with zero JS re-renders.
    public func setRootTheme(_ themeId: UInt16) {
        rootThemeId = themeId
        if let bundle = cwhtBundle {
            traits.colorScheme = bundle.themeScheme(for: themeId) == 1 ? "dark" : "light"
        }
        for (_, node) in state.nodes {
            if let v = views[node.slot] {
                applyStyleAndProps(node: node, view: v, allowCwhtAnimation: true)
            }
        }
        layoutNow()
    }

    public func setNodeStateBit(slot: UInt32, bit: UInt16, active: Bool) {
        let prev = nodeStateBits[slot] ?? 0
        let next = active ? (prev | bit) : (prev & ~bit)
        guard next != prev else { return }
        nodeStateBits[slot] = next
        if let node = state.nodes[slot], let v = views[slot] {
            applyStyleAndProps(node: node, view: v, allowCwhtAnimation: true)
        }
    }

    public func effectiveEnvBits() -> UInt16 {
        var bits: UInt16 = WeltCwhtEnvBit.ios | WeltCwhtEnvBit.touch
        bits |= (traits.colorScheme == "dark") ? WeltCwhtEnvBit.dark : WeltCwhtEnvBit.light
        if traits.isRTL { bits |= WeltCwhtEnvBit.rtl }
        if lastBounds.width > lastBounds.height && lastBounds.height > 0 {
            bits |= WeltCwhtEnvBit.landscape
        } else {
            bits |= WeltCwhtEnvBit.portrait
        }
        if traits.highContrast { bits |= WeltCwhtEnvBit.contrast }
        if traits.reduceMotion || motion.reduceMotion { bits |= WeltCwhtEnvBit.reduced }
        return bits
    }

    public func effectiveThemeId(for node: WeltLiveNode) -> UInt16 {
        var cur: WeltLiveNode? = node
        while let n = cur {
            if let tid = intProp(n, "themeId"), tid >= 0 {
                return UInt16(clamping: tid)
            }
            if let pSlot = n.parentSlot, pSlot != 0 {
                cur = state.nodes[pSlot]
            } else {
                break
            }
        }
        return rootThemeId
    }

    private func resolvedStyleMap(for node: WeltLiveNode, containerWidth: Double? = nil) -> (records: [UInt16: WeltStyleRecord], cwhtEval: WeltCwhtEvalResult?) {
        if cwhtBundle == nil && node.styleId == 0 {
            return (node.inlineStyles, nil)
        }
        let cwhtId = UInt16(clamping: max(0, intProp(node, "cwhtTableId") ?? Int(node.styleId)))
        if let bundle = cwhtBundle, cwhtId > 0, bundle.tables[cwhtId] != nil {
            var stateBits = nodeStateBits[node.slot] ?? 0
            if boolProp(node, "disabled") == true { stateBits |= WeltCwhtStateBit.disabled }
            if boolProp(node, "selected") == true { stateBits |= WeltCwhtStateBit.selected }
            if boolProp(node, "checked") == true || boolProp(node, "value") == true { stateBits |= WeltCwhtStateBit.checked }
            if boolProp(node, "open") == true { stateBits |= WeltCwhtStateBit.open }
            if boolProp(node, "invalid") == true { stateBits |= WeltCwhtStateBit.invalid }
            let vpW = lastBounds.width > 0 ? Double(lastBounds.width) : 393.0
            let cW = containerWidth ?? Double(views[node.slot]?.superview?.bounds.width ?? lastBounds.width)
            if let eval = bundle.evaluate(
                tableId: cwhtId,
                themeId: effectiveThemeId(for: node),
                stateBits: stateBits,
                envBits: effectiveEnvBits(),
                viewportWidth: vpW,
                containerWidth: cW > 0 ? cW : vpW,
                fontScale: Double(traits.fontScale)
            ) {
                var merged = eval.records
                for (k, v) in node.inlineStyles {
                    merged[k] = v
                }
                return (merged, eval)
            }
        }
        return (state.resolvedStyles(for: node), nil)
    }

    public func applyCommit(_ data: Data) -> WeltProtocolError? {
        let t0 = CACurrentMediaTime()
        switch decodeWeltCommit(data) {
        case .failure(let err):
            return err
        case .success(let commit):
            let decodeMs = (CACurrentMediaTime() - t0) * 1000.0
            return applyDecodedCommit(commit, decodeMs: decodeMs)
        }
    }

    public func applyDecodedCommit(_ commit: WeltDecodedCommit, decodeMs: Double = 0) -> WeltProtocolError? {
        let tStart = CACurrentMediaTime()
        switch state.applyDecoded(commit) {
        case .failure(let err):
            return err
        case .success(let applied):
            let t1 = CACurrentMediaTime()
            let (reconcileMs, hierarchyMs) = reconcileUIKit(after: applied)
            let t2 = CACurrentMediaTime()
            layoutNow()
            announceChanges()
            for op in applied.ops {
                switch op {
                case .create(let slot, let gen, _, _, let props), .updateProps(let slot, let gen, _, let props):
                    if props["seekTo"] != nil, let node = state.nodes[slot], node.gen == gen,
                       let video = views[slot] as? WeltVideoView, let time = doubleProp(node,"seekTo") { video.seek(time) }
                    guard case .bool(let focus) = props["focused"], state.nodes[slot]?.gen == gen,
                          let field = views[slot] as? WeltInput else { continue }
                    if focus {
                        var ancestor: UIView? = field
                        while let view = ancestor, !view.isHidden { ancestor = view.superview }
                        if ancestor == nil { field.becomeFirstResponder() }
                    } else { field.resignFirstResponder() }
                default: break
                }
            }
            let t3 = CACurrentMediaTime()
            lastTiming = WeltCommitTiming(
                decodeMs: decodeMs,
                stateApplyMs: (t1 - tStart) * 1000.0,
                reconcileViewsMs: reconcileMs,
                syncHierarchyMs: hierarchyMs,
                layoutMs: (t3 - t2) * 1000.0,
                totalMs: decodeMs + (t3 - tStart) * 1000.0
            )
            return nil
        }
    }

    public func layoutNow(bounds: CGSize? = nil) {
        if let b = bounds, b.width > 0, b.height > 0 {
            lastBounds = b
        } else if let root = rootContainerView, root.bounds.width > 0, root.bounds.height > 0 {
            lastBounds = root.bounds.size
        }
        guard lastBounds.width > 0, lastBounds.height > 0 else { return }

        // Layout standalone root content views
        if let rootView = rootContainerView, activeRootController == nil {
            layoutSubtree(rootSlots: state.rootChildren, in: rootView, size: lastBounds)
        }

        // Layout active navigation screens
        for (slot, screenVC) in navScreens {
            guard state.nodes[slot] != nil else { continue }
            let sz = screenVC.contentRoot.bounds.size
            if sz.width > 0, sz.height > 0 {
                let kids = state.nodes[slot]?.children ?? []
                layoutSubtree(rootSlots: kids, in: screenVC.contentRoot, size: sz)
            }
        }

        // Layout active sheets
        for (slot, sheetVC) in presentedSheets {
            guard let node = state.nodes[slot] else { continue }
            let sz = sheetVC.contentRoot.bounds.size
            if sz.width > 0, sz.height > 0 {
                layoutSubtree(rootSlots: node.children, in: sheetVC.contentRoot, size: sz)
            }
        }

        // Layout plain tab wrappers (tabs without a nested NavStack)
        for (slot, wrapperVC) in tabWrappers {
            guard let node = state.nodes[slot] else { continue }
            let sz = wrapperVC.view.bounds.size
            if sz.width > 0, sz.height > 0 {
                layoutSubtree(rootSlots: node.children, in: wrapperVC.view, size: sz)
            }
        }
    }

    public func refreshTraits() {
        // Re-apply dynamic fonts, RTL, and semantic colors, then relayout
        for (_, node) in state.nodes {
            if let v = views[node.slot] {
                applyStyleAndProps(node: node, view: v)
            }
        }
        layoutNow()
    }

    public func view(forSlot slot: UInt32) -> UIView? {
        views[slot]
    }

    public func findSlot(testID: String) -> UInt32? {
        for (slot, node) in state.nodes {
            if case .string(let tid) = node.props["testID"], tid == testID {
                return slot
            }
        }
        return nil
    }

    private func activeVisibleRootViews() -> [UIView] {
        var roots: [UIView] = []
        if let active = activeRootController {
            if let tb = active as? WeltTabBarController, let sel = tb.selectedViewController {
                if let nav = sel as? WeltNavStackController, let top = nav.topViewController as? WeltScreenViewController {
                    roots.append(top.contentRoot)
                } else {
                    roots.append(sel.view)
                }
            } else if let nav = active as? WeltNavStackController, let top = nav.topViewController as? WeltScreenViewController {
                roots.append(top.contentRoot)
            } else {
                roots.append(active.view)
            }
        } else if let root = rootContainerView {
            roots.append(root)
        }
        for sheetVC in presentedSheets.values where sheetVC.presentingViewController != nil || sheetVC.view.window != nil {
            roots.append(sheetVC.contentRoot)
        }
        return roots
    }

    public func dumpFrames() -> [WeltFrameEntry] {
        guard let window = hostViewController?.view.window ?? rootContainerView?.window else {
            return []
        }
        let activeRoots = activeVisibleRootViews()
        var out: [WeltFrameEntry] = []
        let sortedSlots = state.nodes.keys.sorted()
        for slot in sortedSlots {
            guard let node = state.nodes[slot],
                  node.kind != .rawText,
                  let view = views[slot],
                  view.window != nil,
                  !view.isHidden,
                  activeRoots.contains(where: { view.isDescendant(of: $0) }) else { continue }
            let r = view.convert(view.bounds, to: window)
            let testID: String
            if case .string(let s) = node.props["testID"] { testID = s } else { testID = "" }
            let label = view.accessibilityLabel ?? node.text
            out.append(WeltFrameEntry(
                slot: slot,
                kind: kindName(node.kind),
                testID: testID,
                label: label,
                x: Double(r.origin.x),
                y: Double(r.origin.y),
                width: Double(r.size.width),
                height: Double(r.size.height)
            ))
        }
        return out
    }

    // MARK: - Reconciliation

    private func reconcileUIKit(after commit: WeltDecodedCommit) -> (reconcileMs: Double, hierarchyMs: Double) {
        let t0 = CACurrentMediaTime()
        let isReset = (commit.header.flags & WeltProtocolConstants.flagReset) != 0
        if isReset {
            teardownAll()
        }

        // Collect exact dirty sets from commit ops to avoid O(N) full-tree scans on incremental commits.
        // On a reset commit, we rebuild everything directly and skip per-op Set insertions.
        var dirtyStyleSlots = Set<UInt32>()
        var dirtyParentSlots = Set<UInt32>()
        var removedAny = false
        var touchedNavOrModal = isReset
        var definedStyleTable = false
        if !isReset {
            dirtyStyleSlots.reserveCapacity(min(commit.ops.count, 4096))
            for op in commit.ops {
                switch op {
                case .create(let slot, _, let kind, _, _):
                    dirtyStyleSlots.insert(slot)
                    if kind == .navStack || kind == .navScreen || kind == .tabBar || kind == .tabItem || kind == .sheet || kind == .alert {
                        touchedNavOrModal = true
                    }
                case .updateProps(let slot, _, _, _):
                    dirtyStyleSlots.insert(slot)
                    if let k = state.nodes[slot]?.kind,
                       (k == .navStack || k == .navScreen || k == .tabBar || k == .tabItem || k == .sheet || k == .alert) {
                        touchedNavOrModal = true
                    }
                case .insert(let slot, _, let parentSlot, _, _):
                    dirtyParentSlots.insert(parentSlot)
                    if let pKind = state.nodes[parentSlot]?.kind, pKind == .text {
                        dirtyStyleSlots.insert(parentSlot)
                    } else if let pKind = state.nodes[parentSlot]?.kind,
                              (pKind == .navStack || pKind == .tabBar || pKind == .tabItem || pKind == .sheet) {
                        touchedNavOrModal = true
                    } else if parentSlot == 0 {
                        touchedNavOrModal = true
                    }
                    if state.nodes[slot]?.kind == .rawText {
                        dirtyStyleSlots.insert(parentSlot)
                    }
                case .remove(_, _, let destroy):
                    removedAny = true
                    if destroy { touchedNavOrModal = true }
                case .move(_, _, let parentSlot, _, _):
                    dirtyParentSlots.insert(parentSlot)
                    if parentSlot == 0 { touchedNavOrModal = true }
                case .text(let slot, _, _, _):
                    dirtyStyleSlots.insert(slot)
                    if let p = state.nodes[slot]?.parentSlot, p != 0 {
                        dirtyStyleSlots.insert(p)
                    }
                case .defineStyleTable:
                    definedStyleTable = true
                case .setNodeStyle(let slot, _, _, _, _):
                    dirtyStyleSlots.insert(slot)
                case .eventReg(let slot, _, _, _):
                    dirtyStyleSlots.insert(slot)
                }
            }
        }

        // Remove views/controllers for destroyed slots (skipped entirely on reset or add-only commits)
        if !isReset && removedAny {
            let liveSlots = Set(state.nodes.keys)
            for slot in Array(views.keys) where !liveSlots.contains(slot) {
                controlMeasurements[slot] = nil
                liveRegions[slot] = nil
                accessibility[slot] = nil
                gestures[slot]?.detach()
                gestures.removeValue(forKey: slot)
                nodeStateBits.removeValue(forKey: slot)
                if let v = views.removeValue(forKey: slot) {
                    (v as? WeltVideoView)?.stop()
                    if !motion.handleWillRemove(slot: slot, view: v) {
                        v.removeFromSuperview()
                    }
                }
            }
            for slot in Array(navScreens.keys) where !liveSlots.contains(slot) { navScreens.removeValue(forKey: slot) }
            for slot in Array(navStacks.keys) where !liveSlots.contains(slot) {
                navStacks[slot]?.willMove(toParent: nil)
                navStacks[slot]?.view.removeFromSuperview()
                navStacks[slot]?.removeFromParent()
                navStacks.removeValue(forKey: slot)
            }
            for slot in Array(tabBars.keys) where !liveSlots.contains(slot) {
                tabBars[slot]?.willMove(toParent: nil)
                tabBars[slot]?.view.removeFromSuperview()
                tabBars[slot]?.removeFromParent()
                tabBars.removeValue(forKey: slot)
            }
            for slot in Array(tabWrappers.keys) where !liveSlots.contains(slot) { tabWrappers.removeValue(forKey: slot) }
            for slot in Array(presentedSheets.keys) where !liveSlots.contains(slot) {
                presentedSheets[slot]?.dismiss(animated: true)
                presentedSheets.removeValue(forKey: slot)
            }
            for slot in Array(presentedAlerts.keys) where !liveSlots.contains(slot) {
                presentedAlerts[slot]?.dismiss(animated: true)
                presentedAlerts.removeValue(forKey: slot)
            }
        }

        if isReset {
            views.reserveCapacity(state.nodes.count)
        }

        // Pre-resolve default plain text font once per commit to skip 1,000 NSLock+FontKey lookups
        let defaultTextFont = WeltCoreTextMeasurer.makeCTFont(
            size: 16,
            weight: 400,
            italic: false,
            monospace: false,
            fontScale: traits.fontScale,
            boldText: traits.boldText
        ) as UIFont

        // Create missing UIKit views / controllers and apply style+props ONLY for touched slots
        if isReset || definedStyleTable {
            for (slot, node) in state.nodes {
                ensureBackingObject(for: node)
                if let v = views[slot] {
                    applyStyleAndProps(node: node, view: v, defaultTextFont: defaultTextFont)
                }
            }
        } else {
            for slot in dirtyStyleSlots {
                guard let node = state.nodes[slot] else { continue }
                ensureBackingObject(for: node)
                if let v = views[slot] {
                    applyStyleAndProps(node: node, view: v, defaultTextFont: defaultTextFont)
                }
            }
        }

        let t1 = CACurrentMediaTime()

        // Rebuild view hierarchy ONLY for dirty containers (or all containers on reset/remove).
        // On reset, attach all child subviews to their detached parents BEFORE attaching rootChildren
        // to `rootContainerView`, avoiding N separate window-attachment traversals.
        if isReset {
            for (_, node) in state.nodes {
                let kids = node.children
                guard !kids.isEmpty else { continue }
                switch node.kind {
                case .view, .pressable, .scroll, .swiftView, .contextMenu, .video:
                    guard let parentView = containerTargetView(for: node) else { continue }
                    for cSlot in kids {
                        if let childView = views[cSlot] {
                            parentView.addSubview(childView)
                        }
                    }
                case .navScreen:
                    if let screenVC = navScreens[node.slot] {
                        syncSubviews(of: screenVC.contentRoot, childSlots: kids)
                        configureNavScreen(node: node, vc: screenVC)
                    }
                case .sheet:
                    if let sheetVC = presentedSheets[node.slot] {
                        syncSubviews(of: sheetVC.contentRoot, childSlots: kids)
                    }
                default:
                    break
                }
            }
            for (slot, screenVC) in navScreens {
                if let node = state.nodes[slot], node.children.isEmpty {
                    configureNavScreen(node: node, vc: screenVC)
                }
            }
        } else if removedAny {
            for (_, node) in state.nodes {
                switch node.kind {
                case .view, .pressable, .scroll, .swiftView, .contextMenu, .video:
                    if !node.children.isEmpty || (views[node.slot]?.subviews.isEmpty == false) {
                        guard let parentView = containerTargetView(for: node) else { continue }
                        syncSubviews(of: parentView, childSlots: node.children)
                    }
                case .navScreen:
                    if let screenVC = navScreens[node.slot] {
                        syncSubviews(of: screenVC.contentRoot, childSlots: node.children)
                        configureNavScreen(node: node, vc: screenVC)
                    }
                case .sheet:
                    if let sheetVC = presentedSheets[node.slot] {
                        syncSubviews(of: sheetVC.contentRoot, childSlots: node.children)
                    }
                default:
                    break
                }
            }
        } else {
            for pSlot in dirtyParentSlots where pSlot != 0 {
                guard let node = state.nodes[pSlot] else { continue }
                switch node.kind {
                case .view, .pressable, .scroll, .swiftView, .contextMenu, .video:
                    guard let parentView = containerTargetView(for: node) else { continue }
                    syncSubviews(of: parentView, childSlots: node.children)
                case .navScreen:
                    if let screenVC = navScreens[node.slot] {
                        syncSubviews(of: screenVC.contentRoot, childSlots: node.children)
                        configureNavScreen(node: node, vc: screenVC)
                    }
                case .sheet:
                    if let sheetVC = presentedSheets[node.slot] {
                        syncSubviews(of: sheetVC.contentRoot, childSlots: node.children)
                    }
                default:
                    break
                }
            }
            for slot in dirtyStyleSlots {
                if let node = state.nodes[slot], node.kind == .navScreen, let vc = navScreens[slot] {
                    configureNavScreen(node: node, vc: vc)
                }
            }
        }

        // Fast-path root sync when there are no nav/tab/modal controllers
        let hasAnyNavOrModal = !navStacks.isEmpty || !tabBars.isEmpty || !presentedSheets.isEmpty || !presentedAlerts.isEmpty || activeRootController != nil
        if touchedNavOrModal || isReset || hasAnyNavOrModal {
            if !hasAnyNavOrModal && !state.nodes.values.contains(where: { $0.kind == .sheet }) {
                if let container = rootContainerView {
                    syncSubviews(of: container, childSlots: state.rootChildren)
                }
            } else {
                reconcileNavigationAndModals()
            }
        }

        let t2 = CACurrentMediaTime()
        return ((t1 - t0) * 1000.0, (t2 - t1) * 1000.0)
    }

    private func teardownAll() {
        motion.reset()
        for (_, g) in gestures { g.detach() }
        gestures.removeAll()
        nodeStateBits.removeAll()
        for (_, v) in views { (v as? WeltVideoView)?.stop(); v.removeFromSuperview() }
        controlMeasurements.removeAll()
        views.removeAll()
        liveRegions.removeAll()
        accessibility.removeAll()
        for (_, vc) in presentedSheets { vc.dismiss(animated: false) }
        presentedSheets.removeAll()
        for (_, ac) in presentedAlerts { ac.dismiss(animated: false) }
        presentedAlerts.removeAll()
        if let rc = activeRootController {
            rc.willMove(toParent: nil)
            rc.view.removeFromSuperview()
            rc.removeFromParent()
            activeRootController = nil
        }
        navStacks.removeAll()
        navScreens.removeAll()
        tabBars.removeAll()
        tabWrappers.removeAll()
    }

    private func ensureBackingObject(for node: WeltLiveNode) {
        switch node.kind {
        case .rawText:
            return
        case .navStack:
            if navStacks[node.slot] == nil {
                let nav = WeltNavStackController(slot: node.slot, gen: node.gen)
                nav.onNativePop = { [weak self] remaining, topKey in
                    guard let self else { return }
                    self.emitEvent?(node.slot, node.gen, "navPop", weltJSON(["count": remaining, "topKey": topKey]))
                }
                navStacks[node.slot] = nav
            }
            return
        case .navScreen:
            if navScreens[node.slot] == nil {
                let key = stringProp(node, "screenKey") ?? "screen-\(node.slot)"
                let vc = WeltScreenViewController(slot: node.slot, gen: node.gen, screenKey: key)
                vc.onLayoutBoundsChange = { [weak self] size, _ in
                    guard let self, let live = self.state.nodes[node.slot] else { return }
                    self.layoutSubtree(rootSlots: live.children, in: vc.contentRoot, size: size)
                }
                vc.barEvent = { [weak self] in self?.emitEvent?($0, $1, $2, $3) }
                navScreens[node.slot] = vc
            }
            return
        case .tabBar:
            if tabBars[node.slot] == nil {
                let tb = WeltTabBarController(slot: node.slot, gen: node.gen)
                tb.onNativeSelectTab = { [weak self] index in
                    self?.emitEvent?(node.slot, node.gen, "tabSelect", "{\"index\":\(index)}")
                }
                tabBars[node.slot] = tb
            }
            return
        case .tabItem, .sheet, .alert:
            return
        default:
            break
        }

        if views[node.slot] != nil { return }

        let v: UIView
        switch node.kind {
        case .view:
            v = WeltContainerView()
        case .pressable:
            let c = WeltContainerView()
            c.isPressable = true
            c.isAccessibilityElement = true
            c.accessibilityTraits = .button
            v = c
        case .text:
            v = WeltTextView()
        case .image:
            v = WeltImageView(frame: .zero)
        case .scroll:
            v = WeltScrollView()
        case .list:
            v = WeltListView()
        case .textField:
            v = WeltTextField()
        case .textArea:
            v = WeltTextArea()
        case .switch:
            v = WeltSwitch()
        case .slider:
            v = WeltSlider()
        case .button:
            v = WeltButton()
        case .picker:
            v = WeltPicker()
        case .datePicker:
            let date = WeltDateControl()
            date.onSizeChange = { [weak self] in self?.controlMeasurements[node.slot]?.invalidate() }
            v = date
        case .swiftView:
            v = WeltSwiftHostView()
        case .canvas:
            v = WeltCanvasView()
        case .webView:
            v = WeltWebView()
        case .map:
            v = WeltMapView()
        case .video:
            v = WeltVideoView()
        case .segmentedControl:
            v = WeltSegmentedControl()
        case .stepper:
            v = WeltStepper()
        case .menu:
            v = WeltMenuView()
        case .contextMenu:
            v = WeltContextMenuView()
        case .toolbar:
            v = WeltToolbarView()
        case .searchField:
            v = WeltSearchField()
        case .progressView:
            v = WeltProgressView()
        case .colorPicker:
            v = WeltColorPicker()
        case .shareLink:
            v = WeltShareLinkButton()
        case .icon: v = WeltSymbolView()
        case .gauge:
            v = WeltGaugeView()
        default:
            v = WeltContainerView()
        }

        if let nv = v as? WeltNodeView {
            nv.weltSlot = node.slot
            nv.weltGen = node.gen
            // Skip allocating event closures for non-interactive plain View/Text nodes with eventMaskLo == 0
            if node.eventMaskLo != 0 || (node.kind != .view && node.kind != .text && node.kind != .image) {
                nv.weltEmit = { [weak self] slot, gen, event, payload in
                    self?.emitEvent?(slot, gen, event, payload)
                }
            }
        }
        if node.kind == .pressable, let cv = v as? WeltContainerView {
            let s = node.slot
            cv.onPressStateChange = { [weak self] pressed in
                self?.setNodeStateBit(slot: s, bit: WeltCwhtStateBit.press, active: pressed)
            }
        }
        if let sv = v as? WeltScrollView {
            let s = node.slot
            sv.onNativeScroll = { [weak self] ox, oy in
                guard let self else { return }
                let tid = self.state.nodes[s].flatMap { self.stringProp($0, "testID") }
                self.motion.notifyScroll(sourceSlot: s, sourceTestID: tid, offsetX: ox, offsetY: oy)
            }
        }
        if let lv = v as? WeltListView {
            let s = node.slot
            lv.onNativeScroll = { [weak self] ox, oy in
                guard let self else { return }
                let tid = self.state.nodes[s].flatMap { self.stringProp($0, "testID") }
                self.motion.notifyScroll(sourceSlot: s, sourceTestID: tid, offsetX: ox, offsetY: oy)
            }
        }
        views[node.slot] = v
    }

    private func containerTargetView(for node: WeltLiveNode) -> UIView? {
        if let video = views[node.slot] as? WeltVideoView { return video.childrenContainer }
        if let scroll = views[node.slot] as? WeltScrollView {
            return scroll.contentContainer
        }
        if let swiftHost = views[node.slot] as? WeltSwiftHostView {
            return swiftHost.childrenContainer
        }
        return views[node.slot]
    }

    private func syncSubviews(of parentView: UIView, childSlots: [UInt32]) {
        if childSlots.isEmpty {
            if !parentView.subviews.isEmpty {
                for existing in parentView.subviews where existing.tag != 0x5747_4C53 {
                    existing.removeFromSuperview()
                }
            }
            return
        }

        var desired: [UIView] = []
        desired.reserveCapacity(childSlots.count)
        for cSlot in childSlots {
            guard let childNode = state.nodes[cSlot] else { continue }
            let k = childNode.kind
            if k == .rawText || k == .sheet || k == .alert
                || k == .navStack || k == .tabBar
                || k == .navScreen || k == .tabItem {
                continue
            }
            if let v = views[cSlot] {
                desired.append(v)
            }
        }

        let currentSubs = parentView.subviews
        // Fast path 1: empty container bulk insert in O(N) instead of O(N^2)
        if currentSubs.isEmpty {
            for sub in desired {
                parentView.addSubview(sub)
            }
            return
        }

        // Fast path 2: exact order match -> zero UIKit mutations
        if currentSubs.count == desired.count {
            var allSame = true
            for i in 0..<desired.count where currentSubs[i] !== desired[i] {
                allSame = false
                break
            }
            if allSame { return }
        }

        let desiredSet = Set(desired.map(ObjectIdentifier.init))
        for existing in currentSubs where existing.tag != 0x5747_4C53 && !desiredSet.contains(ObjectIdentifier(existing)) {
            existing.removeFromSuperview()
        }
        let hasGlassBackdrop = parentView.subviews.first?.tag == 0x5747_4C53
        let baseOffset = hasGlassBackdrop ? 1 : 0
        for (idx, sub) in desired.enumerated() {
            let targetIdx = idx + baseOffset
            if sub.superview !== parentView {
                parentView.insertSubview(sub, at: targetIdx)
            } else {
                let subs = parentView.subviews
                if targetIdx >= subs.count || subs[targetIdx] !== sub {
                    parentView.insertSubview(sub, at: targetIdx)
                }
            }
        }
    }

    private func configureNavScreen(node: WeltLiveNode, vc: WeltScreenViewController) {
        vc.configureBarItems(stringProp(node, "barItems"))
        vc.configureTitle(stringProp(node, "title"), large: boolProp(node, "largeTitle") == true,
                          back: stringProp(node, "backTitle"))
    }

    private func reconcileNavigationAndModals() {
        // 1. Sync every NavStack with its child NavScreens
        for (slot, nav) in navStacks {
            guard let node = state.nodes[slot] else { continue }
            let screens: [WeltScreenViewController] = node.children.compactMap { cSlot in
                guard let screenVC = navScreens[cSlot], let screenNode = state.nodes[cSlot] else { return nil }
                configureNavScreen(node: screenNode, vc: screenVC)
                return screenVC
            }
            let animated = boolProp(node, "animated") ?? true
            let animateBar = animated && !nav.viewControllers.isEmpty &&
                nav.viewControllers.compactMap { ($0 as? WeltScreenViewController)?.screenKey } != screens.map(\.screenKey)
            nav.syncScreens(screens, animated: animated)
            if let topScreenSlot = node.children.last, let topNode = state.nodes[topScreenSlot] {
                let headerShown = boolProp(topNode, "headerShown") ?? true
                nav.setNavigationBarHidden(!headerShown, animated: animateBar)
            }
        }

        // 2. Sync every TabBar with its child TabItems
        for (slot, tb) in tabBars {
            guard let node = state.nodes[slot] else { continue }
            var tabControllers: [UIViewController] = []
            for (idx, itemSlot) in node.children.enumerated() {
                guard let itemNode = state.nodes[itemSlot], itemNode.kind == .tabItem else { continue }
                let title = stringProp(itemNode, "title") ?? "Tab \(idx + 1)"
                let iconName = stringProp(itemNode, "icon")
                let badge = stringProp(itemNode, "badge")

                // TabItem hosts either a nested NavStack or a plain content VC
                let childVC: UIViewController
                if let firstChild = itemNode.children.first, let nav = navStacks[firstChild] {
                    childVC = nav
                } else {
                    let wrapper = tabWrappers[itemSlot] ?? {
                        let vc = UIViewController()
                        vc.view.backgroundColor = .systemBackground
                        tabWrappers[itemSlot] = vc
                        return vc
                    }()
                    syncSubviews(of: wrapper.view, childSlots: itemNode.children)
                    childVC = wrapper
                }
                let img = iconName.flatMap { UIImage(systemName: $0) }
                childVC.tabBarItem = UITabBarItem(title: title, image: img, tag: idx)
                childVC.tabBarItem.badgeValue = (badge?.isEmpty == false) ? badge : nil
                childVC.tabBarItem.accessibilityIdentifier = stringProp(itemNode, "testID") ?? "tab-\(title.lowercased())"
                tabControllers.append(childVC)
            }
            let activeIndex = intProp(node, "activeTab") ?? 0
            tb.syncTabs(tabControllers, activeIndex: activeIndex)
        }

        // 3. Attach root controller (TabBar or NavStack) or direct root views
        var desiredRootVC: UIViewController?
        for rootSlot in state.rootChildren {
            if let tb = tabBars[rootSlot] {
                desiredRootVC = tb
                break
            }
            if let nav = navStacks[rootSlot] {
                desiredRootVC = nav
                break
            }
        }

        if let hostVC = hostViewController, let container = rootContainerView {
            if activeRootController !== desiredRootVC {
                if let old = activeRootController {
                    old.willMove(toParent: nil)
                    old.view.removeFromSuperview()
                    old.removeFromParent()
                }
                activeRootController = desiredRootVC
                if let next = desiredRootVC {
                    for sub in container.subviews { sub.removeFromSuperview() }
                    hostVC.addChild(next)
                    next.view.frame = container.bounds
                    next.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
                    container.addSubview(next.view)
                    next.didMove(toParent: hostVC)
                }
            }
            if desiredRootVC == nil {
                syncSubviews(of: container, childSlots: state.rootChildren)
            }
        }

        // 4. Sheets (UISheetPresentationController)
        for (slot, node) in state.nodes where node.kind == .sheet {
            let isOpen = boolProp(node, "open") ?? true
            if isOpen {
                let key = stringProp(node, "sheetKey") ?? "sheet-\(slot)"
                let detents = stringArrayProp(node, "detents") ?? ["medium", "large"]
                let grabber = boolProp(node, "grabber") ?? true
                let cancel = node.eventMaskLo & (1 << 25) != 0
                if let existing = presentedSheets[slot] {
                    existing.update(key: key, detents: detents, grabber: grabber, cancel: cancel)
                } else if let presenter = topPresenter() {
                    let sheetVC = WeltSheetViewController(slot: slot, gen: node.gen, sheetKey: key, detentNames: detents, grabberVisible: grabber)
                    sheetVC.isModalInPresentation = cancel
                    sheetVC.onCancel = { [weak self] key in
                        self?.emitEvent?(slot, node.gen, "cancel", weltJSON(["key": key]))
                    }
                    sheetVC.onNativeDismiss = { [weak self, weak sheetVC] in
                        guard let self, let sheetVC else { return }
                        self.presentedSheets.removeValue(forKey: slot)
                        self.emitEvent?(slot, node.gen, "dismiss", weltJSON(["key": sheetVC.sheetKey]))
                    }
                    sheetVC.onLayoutBoundsChange = { [weak self] size in
                        guard let self, let live = self.state.nodes[slot] else { return }
                        self.layoutSubtree(rootSlots: live.children, in: sheetVC.contentRoot, size: size)
                    }
                    syncSubviews(of: sheetVC.contentRoot, childSlots: node.children)
                    presentedSheets[slot] = sheetVC
                    presenter.present(sheetVC, animated: true)
                }
            } else if let existing = presentedSheets.removeValue(forKey: slot) {
                existing.dismiss(animated: true)
            }
        }

        // 5. Alerts (UIAlertController)
        for (slot, node) in state.nodes where node.kind == .alert {
            let isOpen = boolProp(node, "open") ?? false
            if isOpen {
                if presentedAlerts[slot] == nil, let presenter = topPresenter() {
                    let title = stringProp(node, "title")
                    let message = stringProp(node, "message")
                    let styleStr = stringProp(node, "preferredStyle") ?? "alert"
                    let ac = UIAlertController(title: title, message: message, preferredStyle: styleStr == "actionSheet" ? .actionSheet : .alert)
                    let actions = parseAlertActions(node)
                    if actions.isEmpty {
                        ac.addAction(UIAlertAction(title: "OK", style: .default) { [weak self] _ in
                            self?.presentedAlerts.removeValue(forKey: slot)
                            self?.emitEvent?(slot, node.gen, "action", "{\"index\":0,\"title\":\"OK\"}")
                            self?.emitEvent?(slot, node.gen, "dismiss", "{}")
                        })
                    } else {
                        for (idx, item) in actions.enumerated() {
                            let uiStyle: UIAlertAction.Style = item.style == "destructive" ? .destructive : item.style == "cancel" ? .cancel : .default
                            ac.addAction(UIAlertAction(title: item.title, style: uiStyle) { [weak self] _ in
                                self?.presentedAlerts.removeValue(forKey: slot)
                                self?.emitEvent?(slot, node.gen, "action", weltJSON(["index": idx, "title": item.title]))
                                self?.emitEvent?(slot, node.gen, "dismiss", "{}")
                            })
                        }
                    }
                    presentedAlerts[slot] = ac
                    presenter.present(ac, animated: true)
                }
            } else if let existing = presentedAlerts.removeValue(forKey: slot) {
                existing.dismiss(animated: true)
            }
        }
    }

    private func topPresenter() -> UIViewController? {
        var top = hostViewController
        while let next = top?.presentedViewController {
            top = next
        }
        return top
    }

    // MARK: - Style, Props, & Accessibility

    private func applyStyleAndProps(node: WeltLiveNode, view: UIView, allowCwhtAnimation: Bool = false, defaultTextFont: UIFont? = nil) {
        #if DEBUG
        if !node.props.isEmpty {
            WeltPropertyWarnings.shared.check(node.kind, node.props.keys) { print($0) }
        }
        #endif
        if node.eventMaskLo != 0, let nv = view as? WeltNodeView, nv.weltEmit == nil {
            nv.weltEmit = { [weak self] slot, gen, event, payload in
                self?.emitEvent?(slot, gen, event, payload)
            }
        }
        controlMeasurements[node.slot]?.invalidate()
        let resolved = resolvedStyleMap(for: node)
        let styles = resolved.records
        let cwhtEval = resolved.cwhtEval

        let edges = UIEdgeInsets(top: CGFloat(max(0, styles[27]?.floatValue ?? 0)),
                                 left: CGFloat(max(0, styles[30]?.floatValue ?? 0)),
                                 bottom: CGFloat(max(0, styles[29]?.floatValue ?? 0)),
                                 right: CGFloat(max(0, styles[28]?.floatValue ?? 0)))
        view.weltBorder(edges, color: WeltColorResolver.resolve(styles[44]))
        if (styles[60]?.floatValue ?? 0) <= 0, view.layer.shadowOpacity > 0 { view.weltShadow(nil, opacity: 0) }

        // Visual styles (skip dictionary lookups completely when styles is empty)
        if !styles.isEmpty {
            if let bg = WeltColorResolver.resolve(styles[42]) {
                if view.backgroundColor != bg { view.backgroundColor = bg }
            } else if (node.kind == .view || node.kind == .pressable) && view.backgroundColor != nil && view.backgroundColor != .clear {
                view.backgroundColor = .clear
            }
            if let radius = styles[45]?.floatValue {
                let rVal = max(0, Double(radius))
                if allowCwhtAnimation, let ce = cwhtEval, ce.shouldAnimate {
                    let trans = WeltSpringSpec.fromCwht(durationMs: ce.motionDurationMs, bounceQ8: ce.motionBounceQ8)
                    motion.animateProperty(slot: node.slot, view: view, property: .borderRadius, to: rVal, transition: trans)
                } else if view.layer.cornerRadius != CGFloat(rVal) {
                    view.layer.cornerRadius = CGFloat(rVal)
                }
            }
            if let overflow = styles[37]?.uintValue {
                let clip = (overflow == 1 || overflow == 2)
                if view.clipsToBounds != clip { view.clipsToBounds = clip }
            }
            let opacity = CGFloat(styles[50]?.floatValue ?? 1.0)
            if allowCwhtAnimation, let ce = cwhtEval, ce.shouldAnimate {
                let trans = WeltSpringSpec.fromCwht(durationMs: ce.motionDurationMs, bounceQ8: ce.motionBounceQ8)
                motion.animateProperty(slot: node.slot, view: view, property: .opacity, to: Double(opacity), transition: trans)
                if let container = view as? WeltContainerView {
                    container.baseOpacity = opacity
                    if (node.propFlags & WeltPropFlag.extraAccessibility) != 0 {
                        let disabled = boolProp(node, "disabled") ?? false
                        if container.isDisabled != disabled { container.isDisabled = disabled }
                    }
                    if node.eventMaskLo != 0 { container.configureEvents(mask: node.eventMaskLo) }
                }
            } else if let container = view as? WeltContainerView {
                // A finger on it, or `disabled`, holds the view at a strength of its own until it lets go.
                if container.baseOpacity != opacity {
                    let rests = abs(container.alpha - container.baseOpacity) < 0.001
                    container.baseOpacity = opacity
                    if rests { container.alpha = opacity }
                }
                if (node.propFlags & WeltPropFlag.extraAccessibility) != 0 {
                    let disabled = boolProp(node, "disabled") ?? false
                    if container.isDisabled != disabled { container.isDisabled = disabled }
                }
                if node.eventMaskLo != 0 { container.configureEvents(mask: node.eventMaskLo) }
            } else if view.alpha != opacity {
                view.alpha = opacity
            }
            if let z = styles[41]?.intValue, view.layer.zPosition != CGFloat(z) {
                view.layer.zPosition = CGFloat(z)
            }
            if let shadowOp = styles[60]?.floatValue, shadowOp > 0 {
                view.layer.shadowRadius = CGFloat(styles[61]?.floatValue ?? 4)
                view.layer.shadowOffset = CGSize(
                    width: CGFloat(styles[62]?.floatValue ?? 0),
                    height: CGFloat(styles[63]?.floatValue ?? 2)
                )
                view.weltShadow(WeltColorResolver.resolve(styles[59]) ?? .black, opacity: shadowOp)
            }
            if let tint = WeltColorResolver.resolve(styles[64]) {
                view.tintColor = tint
            }

            let hasTransformStyle = styles[65] != nil || styles[66] != nil || styles[67] != nil || styles[68] != nil || styles[69] != nil
            if node.kind != .icon, hasTransformStyle || allowCwhtAnimation || view.transform != .identity {
                let sx = Double(styles[65]?.floatValue ?? 1)
                let sy = Double(styles[66]?.floatValue ?? 1)
                let tx = Double(styles[67]?.floatValue ?? 0)
                let ty = Double(styles[68]?.floatValue ?? 0)
                let rot = Double(styles[69]?.floatValue ?? 0)
                motion.setBaseTransform(slot: node.slot, tx: tx, ty: ty, sx: sx, sy: sy, rot: rot)
                if allowCwhtAnimation, let ce = cwhtEval, ce.shouldAnimate {
                    let trans = WeltSpringSpec.fromCwht(durationMs: ce.motionDurationMs, bounceQ8: ce.motionBounceQ8)
                    motion.animateProperty(slot: node.slot, view: view, property: .translateX, to: tx, transition: trans)
                    motion.animateProperty(slot: node.slot, view: view, property: .translateY, to: ty, transition: trans)
                    motion.animateProperty(slot: node.slot, view: view, property: .scaleX, to: sx, transition: trans)
                    motion.animateProperty(slot: node.slot, view: view, property: .scaleY, to: sy, transition: trans)
                    motion.animateProperty(slot: node.slot, view: view, property: .rotateDeg, to: rot, transition: trans)
                } else if sx != 1 || sy != 1 || tx != 0 || ty != 0 || rot != 0 {
                    var t = CGAffineTransform.identity
                    t = t.translatedBy(x: CGFloat(tx), y: CGFloat(ty))
                    t = t.rotated(by: CGFloat(rot * .pi / 180.0))
                    t = t.scaledBy(x: CGFloat(sx), y: CGFloat(sy))
                    view.transform = t
                } else if view.transform != .identity {
                    view.transform = .identity
                }
            }

            if let dir = styles[38]?.uintValue {
                let attr: UISemanticContentAttribute = dir == 1 ? .forceRightToLeft : .forceLeftToRight
                if view.semanticContentAttribute != attr { view.semanticContentAttribute = attr }
            } else if traits.isRTL && view.semanticContentAttribute != .forceRightToLeft {
                view.semanticContentAttribute = .forceRightToLeft
            }
        } else {
            if let container = view as? WeltContainerView {
                if (node.propFlags & WeltPropFlag.extraAccessibility) != 0 {
                    let disabled = boolProp(node, "disabled") ?? false
                    if container.isDisabled != disabled { container.isDisabled = disabled }
                }
                if node.eventMaskLo != 0 { container.configureEvents(mask: node.eventMaskLo) }
            }
            if traits.isRTL && view.semanticContentAttribute != .forceRightToLeft {
                view.semanticContentAttribute = .forceRightToLeft
            }
        }

        // Configure declarative native motion, links, and gestures (O(1) bitmask skip on plain nodes)
        if (node.propFlags & WeltPropFlag.glassEffect) != 0, let glass = stringProp(node, "glassEffect") {
            WeltLiquidGlass.applyGlassBackdropIfRequested(to: view, style: glass)
        }
        let gestureBits: UInt32 = (1 << 1) | (1 << 15) | (1 << 16) | (1 << 17) | (1 << 18) | (1 << 19) | (1 << 20)
        if (node.propFlags & WeltPropFlag.motionOrGesture) != 0
            || (node.eventMaskLo & gestureBits) != 0
            || cwhtBundle != nil
            || gestures[node.slot] != nil {
            configureMotionAndGestures(node: node, view: view)
        }

        // Control-specific props
        switch node.kind {
        case .text:
            if let tv = view as? WeltTextView {
                let numLines = node.props.isEmpty ? 0 : (intProp(node, "numberOfLines") ?? 0)
                let align: NSTextAlignment = styles.isEmpty ? (traits.isRTL ? .right : .natural) : textAlignment(from: styles[57]?.uintValue)
                let canUsePlain = !node.selectable
                    && node.children.isEmpty
                    && (styles.isEmpty || (styles[55] == nil && styles[56] == nil && styles[58] == nil))
                if canUsePlain {
                    let font: UIFont
                    if styles.isEmpty, let df = defaultTextFont {
                        font = df
                    } else if styles[51] == nil && styles[52] == nil && styles[53] == nil && styles[54] == nil, let df = defaultTextFont {
                        font = df
                    } else {
                        let fontSize = CGFloat(styles[51]?.floatValue ?? 16)
                        let fontWeight = Int(styles[52]?.intValue ?? 400)
                        let isItalic = (styles[53]?.uintValue ?? 0) == 1
                        let isMono = (styles[54]?.uintValue ?? 0) == 1
                        font = WeltCoreTextMeasurer.makeCTFont(
                            size: fontSize,
                            weight: fontWeight,
                            italic: isItalic,
                            monospace: isMono,
                            fontScale: traits.fontScale,
                            boldText: traits.boldText
                        ) as UIFont
                    }
                    let color = styles.isEmpty ? UIColor.label : (WeltColorResolver.resolve(styles[43]) ?? .label)
                    tv.updatePlain(text: node.text, font: font, color: color, numberOfLines: numLines, alignment: align)
                } else {
                    let attr = buildAttributedText(for: node, inheritedStyles: styles)
                    tv.update(attributedText: attr, selectable: node.selectable, numberOfLines: numLines, alignment: align)
                }
                if node.eventMaskLo != 0 { tv.configureEvents(mask: node.eventMaskLo) }
            }
        case .image:
            if let iv = view as? WeltImageView {
                let src = stringProp(node, "source") ?? stringProp(node, "src") ?? ""
                iv.setSource(src, contentModeName: stringProp(node, "resizeMode") ?? stringProp(node, "contentMode"))
            }
        case .scroll:
            if let sv = view as? WeltScrollView {
                sv.configure(
                    horizontal: boolProp(node, "horizontal") ?? false,
                    showsIndicators: boolProp(node, "showsIndicators") ?? true,
                    paging: boolProp(node, "paging") ?? false,
                    refreshable: (node.eventMaskLo & (1 << 8)) != 0,
                    refreshing: boolProp(node, "refreshing") ?? false,
                    mask: node.eventMaskLo
                )
            }
        case .list:
            if let lv = view as? WeltListView {
                let items = parseListItems(node)
                let rowH = CGFloat(doubleProp(node, "rowHeight") ?? 60)
                lv.configure(items: items, rowHeight: rowH, mask: node.eventMaskLo)
            }
        case .textField:
            if let tf = view as? WeltTextField {
                tf.placeholder = stringProp(node, "placeholder")
                if let val = stringProp(node, "value") {
                    tf.applyTextValue(val)
                }
                tf.isSecureTextEntry = boolProp(node, "secure") ?? (stringProp(node, "type") == "password")
                tf.isEnabled = !(boolProp(node, "disabled") ?? false)
                tf.textColor = WeltColorResolver.resolve(styles[43]) ?? .label
                let size = CGFloat(styles[51]?.floatValue ?? 16) * traits.fontScale
                tf.font = .systemFont(ofSize: size)
                tf.textInsets = UIEdgeInsets(
                    top: CGFloat(styles[23]?.floatValue ?? 8),
                    left: CGFloat(styles[26]?.floatValue ?? 12),
                    bottom: CGFloat(styles[25]?.floatValue ?? 8),
                    right: CGFloat(styles[24]?.floatValue ?? 12)
                )
                tf.readOnly = boolProp(node, "readOnly") == true
            }
        case .textArea:
            if let ta = view as? WeltTextArea {
                ta.setPlaceholder(stringProp(node, "placeholder") ?? "")
                if let val = stringProp(node, "value") {
                    ta.applyTextValue(val)
                }
                let editable = boolProp(node, "disabled") != true && boolProp(node, "readOnly") != true
                if ta.isEditable != editable { ta.isEditable = editable }
                ta.textColor = WeltColorResolver.resolve(styles[43]) ?? .label
                let size = CGFloat(styles[51]?.floatValue ?? 16) * traits.fontScale
                ta.font = .systemFont(ofSize: size)
            }
        case .switch:
            if let sw = view as? WeltSwitch {
                let on = boolProp(node, "value") ?? boolProp(node, "checked") ?? false
                if sw.isOn != on { sw.setOn(on, animated: true) }
                sw.isEnabled = !(boolProp(node, "disabled") ?? false)
                if let tint = WeltColorResolver.resolve(styles[64]) { sw.onTintColor = tint }
            }
        case .slider:
            if let sl = view as? WeltSlider {
                sl.minimumValue = Float(doubleProp(node, "min") ?? 0)
                sl.maximumValue = Float(doubleProp(node, "max") ?? 100)
                sl.stepValue = Float(doubleProp(node, "step") ?? 0)
                if let v = doubleProp(node, "value") {
                    sl.value = Float(v)
                }
                sl.isEnabled = !(boolProp(node, "disabled") ?? false)
            }
        case .button:
            if let btn = view as? WeltButton {
                let title = stringProp(node, "title") ?? (node.text.isEmpty ? collectPlainText(for: node) : node.text)
                btn.configure(
                    title: title,
                    variant: stringProp(node, "variant") ?? "filled",
                    role: stringProp(node, "role"),
                    symbol: stringProp(node, "icon"),
                    disabled: boolProp(node, "disabled") ?? false,
                    tint: WeltColorResolver.resolve(styles[64]) ?? WeltColorResolver.resolve(styles[42])
                )
            }
        case .picker:
            if let pk = view as? WeltPicker {
                let options = stringArrayProp(node, "options") ?? []
                let selected = intProp(node, "selectedIndex") ?? 0
                let mode = stringProp(node, "pickerStyle") ?? "segmented"
                pk.configure(options: options, selectedIndex: selected, mode: mode, disabled: boolProp(node, "disabled") == true)
            }
        case .datePicker:
            if let dp = view as? WeltDateControl {
                dp.configure(
                    timestampMs: doubleProp(node, "value"),
                    mode: stringProp(node, "mode"),
                    style: stringProp(node, "pickerStyle"),
                    disabled: boolProp(node, "disabled") == true,
                    min: doubleProp(node, "min"), max: doubleProp(node, "max")
                )
            }
        case .swiftView:
            if let sw = view as? WeltSwiftHostView {
                let typeName = stringProp(node, "typeName") ?? stringProp(node, "moduleName") ?? "SwiftView"
                let swiftProps = jsonDictProp(node, "swiftProps") ?? [:]
                sw.configure(typeName: typeName, props: swiftProps, parentController: hostViewController)
            }
        case .canvas:
            if let cv = view as? WeltCanvasView {
                if case .json(let raw) = node.props["commands"] {
                    cv.setCommands(json: raw)
                } else {
                    cv.setCommands(json: nil)
                }
            }
        case .webView:
            if let wv = view as? WeltWebView {
                let srcDict = jsonDictProp(node, "source")
                let uri = srcDict?["uri"] as? String ?? stringProp(node, "source") ?? stringProp(node, "uri")
                let html = srcDict?["html"] as? String ?? stringProp(node, "html")
                let baseUrl = srcDict?["baseUrl"] as? String
                wv.configure(
                    uri: uri,
                    html: html,
                    baseUrl: baseUrl,
                    injectedJS: stringProp(node, "injectedJavaScript"),
                    allowsGestures: boolProp(node, "allowsBackForwardNavigationGestures") ?? true
                )
            }
        case .map:
            if let mv = view as? WeltMapView {
                mv.configure(
                    region: jsonDictProp(node, "region"),
                    annotations: jsonListOrDictProp(node, "annotations"),
                    mapType: stringProp(node, "mapType"),
                    showsUserLocation: boolProp(node, "showsUserLocation") ?? false,
                    zoomEnabled: boolProp(node, "zoomEnabled") ?? true,
                    scrollEnabled: boolProp(node, "scrollEnabled") ?? true
                )
            }
        case .video:
            if let vv = view as? WeltVideoView {
                vv.configure(
                    source: stringProp(node, "source") ?? "",
                    paused: boolProp(node, "paused") ?? false,
                    muted: boolProp(node, "muted") ?? false,
                    loop: boolProp(node, "loop") ?? false,
                    rate: Float(doubleProp(node, "rate") ?? 1.0),
                    resizeMode: stringProp(node, "resizeMode"),
                    controls: boolProp(node, "controls") ?? false,
                    audioOnly: boolProp(node, "audioOnly") ?? false,
                    onTimeUpdate: boolProp(node, "onTimeUpdate") ?? false
                )
            }
        case .segmentedControl:
            if let sc = view as? WeltSegmentedControl {
                sc.configure(
                    segments: stringArrayProp(node, "segments") ?? [],
                    selectedIndex: intProp(node, "selectedIndex") ?? 0,
                    disabled: boolProp(node, "disabled") ?? false,
                    momentary: boolProp(node, "momentary") ?? false
                )
            }
        case .stepper:
            if let st = view as? WeltStepper {
                st.minimumValue = doubleProp(node, "min") ?? 0
                st.maximumValue = doubleProp(node, "max") ?? 100
                st.stepValue = max(0.001, doubleProp(node, "step") ?? 1)
                st.wraps = boolProp(node, "wraps") ?? false
                st.autorepeat = boolProp(node, "autorepeat") ?? true
                st.isEnabled = !(boolProp(node, "disabled") ?? false)
                if let v = doubleProp(node, "value") { st.value = v }
            }
        case .menu:
            if let mv = view as? WeltMenuView {
                mv.configure(
                    title: stringProp(node, "title") ?? "Menu",
                    icon: stringProp(node, "icon"),
                    variant: stringProp(node, "variant") ?? "glass",
                    items: jsonListOrDictProp(node, "items"),
                    disabled: boolProp(node, "disabled") ?? false
                )
            }
        case .contextMenu:
            if let cm = view as? WeltContextMenuView {
                cm.configure(title: stringProp(node, "title") ?? "", items: jsonListOrDictProp(node, "items"))
            }
        case .toolbar:
            if let tb = view as? WeltToolbarView {
                tb.configure(items: jsonListOrDictProp(node, "items"))
            }
        case .searchField:
            if let sf = view as? WeltSearchField {
                sf.configure(
                    value: stringProp(node, "value"),
                    placeholder: stringProp(node, "placeholder"),
                    showsCancelButton: boolProp(node, "showsCancelButton") ?? false,
                    disabled: boolProp(node, "disabled") ?? false
                )
            }
        case .progressView:
            if let pv = view as? WeltProgressView {
                pv.configure(
                    value: doubleProp(node, "value"),
                    total: doubleProp(node, "total") ?? 1.0,
                    indeterminate: boolProp(node, "indeterminate") ?? false,
                    tint: WeltColorResolver.resolve(styles[64]),
                    trackTint: WeltColorResolver.resolve(styles[42])
                )
            }
        case .colorPicker:
            if let cp = view as? WeltColorPicker {
                cp.configure(
                    value: stringProp(node, "value"),
                    title: stringProp(node, "title"),
                    supportsAlpha: boolProp(node, "supportsAlpha") ?? true,
                    disabled: boolProp(node, "disabled") ?? false
                )
            }
        case .shareLink:
            if let sl = view as? WeltShareLinkButton {
                sl.presenterController = hostViewController
                sl.configure(
                    title: stringProp(node, "title") ?? "Share",
                    icon: stringProp(node, "icon"),
                    variant: stringProp(node, "variant") ?? "glass",
                    url: stringProp(node, "url"),
                    text: stringProp(node, "text"),
                    subject: stringProp(node, "subject")
                )
            }
        case .icon:
            if let icon = view as? WeltSymbolView {
                icon.tintColor = WeltColorResolver.resolve(styles[43]) ?? .secondaryLabel
                icon.configure(stringProp(node,"name") ?? "", size: doubleProp(node,"size") ?? 13,
                    weight: stringProp(node,"weight"), rotation: doubleProp(node,"rotation") ?? 0,
                    duration: doubleProp(node,"duration") ?? 0.25)
            }
        case .gauge:
            if let gv = view as? WeltGaugeView {
                gv.configure(
                    value: doubleProp(node, "value") ?? 0,
                    minVal: doubleProp(node, "min") ?? 0,
                    maxVal: doubleProp(node, "max") ?? 100,
                    label: stringProp(node, "label") ?? "",
                    currentValueLabel: stringProp(node, "currentValueLabel") ?? "",
                    minLabel: stringProp(node, "minimumValueLabel") ?? "",
                    maxLabel: stringProp(node, "maximumValueLabel") ?? "",
                    styleName: stringProp(node, "gaugeStyle") ?? "linearCapacity",
                    tint: WeltColorResolver.resolve(styles[64]),
                    parentController: hostViewController
                )
            }
        default:
            break
        }

        if let field = view as? WeltInput {
            field.configureInput(keyboard: stringProp(node, "keyboardType"), caps: stringProp(node, "autocapitalize"),
                                 correct: boolProp(node, "autocorrect"), content: stringProp(node, "contentType"),
                                 submit: stringProp(node, "returnKeyType"), limit: intProp(node, "maxLength"))
        }

        let hasAccessibility = node.propFlags & WeltPropFlag.extraAccessibility != 0
            || node.props.keys.contains { $0 == "accessible" || $0.hasPrefix("accessibility") }
        if hasAccessibility || accessibility[node.slot] != nil {
            applyAccessibility(node: node, view: view)
            if !hasAccessibility { accessibility[node.slot] = nil }
        } else if let tid = stringProp(node, "testID") {
            view.accessibilityIdentifier = tid
        }
    }

    private func regionText(_ node: WeltLiveNode) -> String {
        var result = node.text
        for slot in node.children {
            if let child = state.nodes[slot] { result += regionText(child) }
        }
        return result
    }

    private func announceChanges() {
        for (slot, region) in liveRegions {
            guard let node = state.nodes[slot] else { continue }
            let text = regionText(node)
            guard region.text != text else { continue }
            liveRegions[slot]?.text = text
            guard region.text != nil, !text.isEmpty else { continue }
            if region.assertive, #available(iOS 17, *) {
                announce(.announcement, NSAttributedString(string: text, attributes: [
                    .accessibilitySpeechAnnouncementPriority: UIAccessibilityPriority.high
                ]))
            } else {
                announce(.announcement, text)
            }
        }
    }

    private func spokenValue(_ node: WeltLiveNode, control: UIView) -> String? {
        var value = stringProp(node, "accessibilityValue")
        if value == nil, let now = doubleProp(node, "accessibilityValueNow") {
            if let min = doubleProp(node, "accessibilityValueMin"),
               let max = doubleProp(node, "accessibilityValueMax"), max > min {
                value = String(format: "%.0f%%", (now - min) / (max - min) * 100)
            } else { value = String(format: "%g", now) }
        }
        var words = [value].compactMap { $0 }
        for (key, yes, no, mixed) in stateWords {
            if control is UISwitch && key == "accessibilityChecked" { continue }
            if let flag = boolProp(node, key) {
                if let word = flag ? yes : no { words.append(word) }
            } else if let mixed, stringProp(node, key) == "mixed" { words.append(mixed) }
        }
        return words.isEmpty ? nil : words.joined(separator: ", ")
    }

    private func applyAccessibility(node: WeltLiveNode, view: UIView) {
        let slot = node.slot
        let previous = accessibility[slot] ?? (element: view.isAccessibilityElement, added: [])
        let role = stringProp(node, "accessibilityRole") ?? stringProp(node, "role")
        let label = stringProp(node, "accessibilityLabel")
        view.accessibilityIdentifier = stringProp(node, "testID")
        view.isAccessibilityElement = boolProp(node, "accessible") ?? (label != nil || previous.element)
        if node.kind == .view {
            switch role {
            case "banner", "navigation", "main", "contentinfo", "complementary", "search":
                // Keep the children reachable when VoiceOver names the landmark.
                view.accessibilityContainerType = .landmark
                view.isAccessibilityElement = false
            default: view.accessibilityContainerType = .none
            }
        }
        view.accessibilityHint = stringProp(node, "accessibilityHint")
        view.accessibilityLanguage = stringProp(node, "accessibilityLanguage")
        view.accessibilityViewIsModal = boolProp(node, "accessibilityViewIsModal") == true
        view.accessibilityElementsHidden = boolProp(node, "accessibilityHidden") == true
        view.accessibilityValue = spokenValue(node, control: view)
        let own = view is WeltContainerView || view is WeltTextView
        let base: UIAccessibilityTraits = own ? [] : view.accessibilityTraits.subtracting(previous.added)
        var traits = base
        switch role {
        case "button", "tab": traits.insert(.button)
        case "link": traits.insert(.link)
        case "header", "heading": traits.insert(.header)
        case "image": traits.insert(.image)
        case "text": traits.insert(.staticText)
        case "adjustable", "slider": traits.insert(.adjustable)
        case "search" where node.kind != .view: traits.insert(.searchField)
        case "checkbox", "radio", "switch":
            traits.insert(.button)
            if #available(iOS 17, *) { traits.insert(.toggleButton) }
        case nil where node.kind == .pressable: traits.insert(.button)
        default: break
        }
        if boolProp(node, "selected") == true { traits.insert(.selected) }
        if boolProp(node, "disabled") == true { traits.insert(.notEnabled) }
        view.accessibilityTraits = traits
        accessibility[slot] = (previous.element, traits.subtracting(base))
        if traits.contains(.header), let level = intProp(node, "accessibilityLevel"), (1...6).contains(level) {
            view.accessibilityAttributedLabel = NSAttributedString(string: label ?? collectPlainText(for: node),
                attributes: [.accessibilityTextHeadingLevel: level])
        } else {
            view.accessibilityAttributedLabel = nil
            view.accessibilityLabel = label
        }
        let live = stringProp(node, "accessibilityLiveRegion") ?? (role == "alert" ? "assertive" : role == "status" ? "polite" : nil)
        if live == "assertive" || live == "polite" {
            liveRegions[slot] = (live == "assertive", liveRegions[slot]?.text)
        } else { liveRegions[slot] = nil }
        view.accessibilityCustomActions = nil
        if let actionNames = stringArrayProp(node, "accessibilityActions"), !actionNames.isEmpty {
            view.accessibilityCustomActions = actionNames.map { name in
                UIAccessibilityCustomAction(name: name) { [weak self] _ in
                    self?.emitEvent?(node.slot, node.gen, "action", weltJSON(["name": name]))
                    return true
                }
            }
        }
    }

    // MARK: - Rust Flexbox Layout + CoreText Callback

    private func layoutSubtree(rootSlots: [UInt32], in containerView: UIView, size: CGSize) {
        layoutEngine.clear()

        var rootStyle = welt_style_default()
        rootStyle.display = 0
        rootStyle.flex_direction = 2 // column
        rootStyle.width = WeltDimension(unit: 1, _pad: (0, 0, 0), value: Float(size.width))
        rootStyle.height = WeltDimension(unit: 1, _pad: (0, 0, 0), value: Float(size.height))
        rootStyle.direction = traits.isRTL ? 1 : 0
        let syntheticRoot = layoutEngine.addNode(tag: 0, style: rootStyle, hasMeasure: false)

        struct LayoutEntry {
            let slot: UInt32
            let gen: UInt32
            let lid: UInt32
            let view: UIView
            let isScroll: Bool
            let hasLayoutEvent: Bool
        }
        var layoutEntries: [LayoutEntry] = []
        layoutEntries.reserveCapacity(state.nodes.count)
        var measureInputs: [WeltTextMeasureInput] = []
        measureInputs.reserveCapacity(state.nodes.count / 2)
        var controlSizes: [WeltSize] = []
        let hasCwht = cwhtBundle != nil
        let defDir: UInt8 = traits.isRTL ? 1 : 0
        let controlTagMask: UInt64 = 1 << 62

        func buildLayoutNode(_ slot: UInt32) -> UInt32? {
            guard let node = state.nodes[slot] else { return nil }
            let kind = node.kind
            if kind == .rawText || kind == .sheet || kind == .alert
                || kind == .navStack || kind == .navScreen
                || kind == .tabBar || kind == .tabItem {
                return nil
            }

            let style: WeltStyle
            var textStyles: [UInt16: WeltStyleRecord]? = nil
            if hasCwht {
                let resolved = resolvedStyleMap(for: node, containerWidth: Double(size.width)).records
                style = WeltLayoutEngine.style(from: resolved, defaultDirection: defDir, isColumnDefault: true)
                if kind == .text { textStyles = resolved }
            } else {
                let baseRecs = node.styleId != 0 ? state.styleTable[node.styleId] : nil
                style = WeltLayoutEngine.style(baseRecords: baseRecs, inlineRecords: node.inlineStyles, defaultDirection: defDir, isColumnDefault: true)
            }
            var hasMeasure = false
            var tag: UInt64 = 0

            switch kind {
            case .text:
                hasMeasure = true
                let plain = node.children.isEmpty ? node.text : collectPlainText(for: node)
                let numLines = node.props.isEmpty ? 0 : (intProp(node, "numberOfLines") ?? 0)
                tag = UInt64(measureInputs.count)
                if textStyles == nil && node.styleId == 0 && node.inlineStyles.isEmpty {
                    measureInputs.append(WeltTextMeasureInput(
                        text: plain,
                        fontSize: 16,
                        fontWeight: 400,
                        isItalic: false,
                        isMonospace: false,
                        lineHeight: nil,
                        letterSpacing: 0,
                        numberOfLines: numLines,
                        fontScale: traits.fontScale,
                        boldText: traits.boldText
                    ))
                } else {
                    let st = textStyles ?? (node.styleId == 0 ? node.inlineStyles : state.resolvedStyles(for: node))
                    let fontSize = CGFloat(st[51]?.floatValue ?? 16)
                    let fontWeight = Int(st[52]?.intValue ?? 400)
                    let isItalic = (st[53]?.uintValue ?? 0) == 1
                    let isMono = (st[54]?.uintValue ?? 0) == 1
                    let lineH = st[55].map { CGFloat($0.floatValue) }
                    let spacing = CGFloat(st[56]?.floatValue ?? 0)
                    measureInputs.append(WeltTextMeasureInput(
                        text: plain,
                        fontSize: fontSize,
                        fontWeight: fontWeight,
                        isItalic: isItalic,
                        isMonospace: isMono,
                        lineHeight: lineH,
                        letterSpacing: spacing,
                        numberOfLines: numLines,
                        fontScale: traits.fontScale,
                        boldText: traits.boldText
                    ))
                }
            case .switch:
                hasMeasure = true
                tag = controlTagMask | UInt64(controlSizes.count)
                controlSizes.append(WeltSize(width: 51, height: 31))
            case .slider:
                hasMeasure = true
                tag = controlTagMask | UInt64(controlSizes.count)
                controlSizes.append(WeltSize(width: 200, height: 34))
            case .button:
                hasMeasure = true
                tag = controlTagMask | UInt64(controlSizes.count)
                let title = stringProp(node, "title") ?? (node.text.isEmpty ? collectPlainText(for: node) : node.text)
                let approxW = max(64, Float(title.count) * 9.5 + 32)
                controlSizes.append(WeltSize(width: approxW, height: 44))
            case .textField:
                hasMeasure = true
                tag = controlTagMask | UInt64(controlSizes.count)
                controlSizes.append(WeltSize(width: 200, height: 44))
            case .textArea:
                hasMeasure = true
                tag = controlTagMask | UInt64(controlSizes.count)
                controlSizes.append(WeltSize(width: 200, height: 96))
            case .picker, .datePicker, .segmentedControl, .stepper, .menu:
                if let view = views[slot] {
                    let cache = controlMeasurements[slot] ?? WeltControlSize()
                    controlMeasurements[slot] = cache
                    let size = cache.measure(view)
                    hasMeasure = true
                    tag = controlTagMask | UInt64(controlSizes.count)
                    controlSizes.append(WeltSize(width: Float(size.width), height: Float(size.height)))
                }
            case .shareLink:
                hasMeasure = true
                tag = controlTagMask | UInt64(controlSizes.count)
                controlSizes.append(WeltSize(width: 120, height: 40))
            case .toolbar:
                hasMeasure = true
                tag = controlTagMask | UInt64(controlSizes.count)
                controlSizes.append(WeltSize(width: Float(size.width), height: 44))
            case .searchField:
                hasMeasure = true
                tag = controlTagMask | UInt64(controlSizes.count)
                controlSizes.append(WeltSize(width: Float(size.width), height: 44))
            case .progressView:
                hasMeasure = true
                tag = controlTagMask | UInt64(controlSizes.count)
                controlSizes.append(WeltSize(width: 200, height: 12))
            case .colorPicker:
                hasMeasure = true
                tag = controlTagMask | UInt64(controlSizes.count)
                controlSizes.append(WeltSize(width: 36, height: 36))
            case .gauge:
                hasMeasure = true
                tag = controlTagMask | UInt64(controlSizes.count)
                controlSizes.append(WeltSize(width: 200, height: 44))
            default:
                break
            }

            let layoutId = layoutEngine.addNode(tag: tag, style: style, hasMeasure: hasMeasure)
            if let v = views[slot] {
                v.weltSetHidden(.style, style.display == 2)
                layoutEntries.append(LayoutEntry(
                    slot: slot,
                    gen: node.gen,
                    lid: layoutId,
                    view: v,
                    isScroll: kind == .scroll,
                    hasLayoutEvent: (node.eventMaskLo & (1 << 7)) != 0
                ))
            }

            if kind != .text && kind != .button && kind != .list && !node.children.isEmpty {
                var childLayoutIds: [UInt32] = []
                childLayoutIds.reserveCapacity(node.children.count)
                for cSlot in node.children {
                    if let cid = buildLayoutNode(cSlot) {
                        childLayoutIds.append(cid)
                    }
                }
                if !childLayoutIds.isEmpty {
                    layoutEngine.setChildren(parentId: layoutId, children: childLayoutIds)
                }
            }
            return layoutId
        }

        let topLayoutIds = rootSlots.compactMap(buildLayoutNode)
        layoutEngine.setChildren(parentId: syntheticRoot, children: topLayoutIds)

        layoutEngine.compute(rootId: syntheticRoot, availWidth: Float(size.width), availHeight: Float(size.height)) { tag, maxW, wMode, maxH, hMode in
            if (tag & controlTagMask) != 0 {
                let idx = Int(tag & ~controlTagMask)
                if idx < controlSizes.count {
                    let ctrl = controlSizes[idx]
                    let w = wMode == 1 ? maxW : (wMode == 2 ? min(ctrl.width, maxW) : ctrl.width)
                    let h = hMode == 1 ? maxH : ctrl.height
                    return WeltSize(width: w, height: h)
                }
                return WeltSize(width: 0, height: 0)
            }
            let idx = Int(tag)
            if idx < measureInputs.count {
                return WeltCoreTextMeasurer.measure(
                    measureInputs[idx],
                    maxWidth: CGFloat(maxW),
                    widthMode: wMode,
                    maxHeight: CGFloat(maxH),
                    heightMode: hMode
                )
            }
            return WeltSize(width: 0, height: 0)
        }

        let hasMotion = motion.hasRegisteredNodes
        for entry in layoutEntries {
            let rect = layoutEngine.rect(for: entry.lid)
            if hasMotion {
                motion.applyLaidOutFrame(rect, forSlot: entry.slot, view: entry.view)
            } else if entry.view.frame != rect {
                entry.view.frame = rect
            }
            entry.view.weltLayoutBorder()
            entry.view.weltLayoutShadow()
            if entry.isScroll, let sv = entry.view as? WeltScrollView {
                let contentSz = layoutEngine.contentSize(for: entry.lid)
                let cw = max(rect.width, contentSz.width)
                let ch = max(rect.height, contentSz.height)
                sv.contentSize = CGSize(width: cw, height: ch)
                sv.contentContainer.frame = CGRect(x: 0, y: 0, width: cw, height: ch)
            }
            if entry.hasLayoutEvent {
                let payload = "{\"x\":\(rect.origin.x),\"y\":\(rect.origin.y),\"width\":\(rect.size.width),\"height\":\(rect.size.height)}"
                emitEvent?(entry.slot, entry.gen, "layout", payload)
            }
        }
    }

    // MARK: - Motion & Gesture Parsing

    private func jsonDictProp(_ node: WeltLiveNode, _ key: String) -> [String: Any]? {
        guard case .json(let str) = node.props[key],
              let data = str.data(using: .utf8),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            return nil
        }
        return obj
    }

    private func jsonListOrDictProp(_ node: WeltLiveNode, _ key: String) -> [[String: Any]] {
        guard case .json(let str) = node.props[key],
              let data = str.data(using: .utf8),
              let raw = try? JSONSerialization.jsonObject(with: data) else {
            return []
        }
        if let arr = raw as? [[String: Any]] { return arr }
        if let dict = raw as? [String: Any] { return [dict] }
        return []
    }

    private func parseInterpolation(_ dict: [String: Any]) -> WeltMotionInterpolation? {
        guard let ins = dict["inputRange"] as? [Double],
              let outs = dict["outputRange"] as? [Double],
              ins.count >= 2, outs.count >= 2 else {
            return nil
        }
        let mode = WeltExtrapolateMode(rawValue: (dict["extrapolate"] as? String) ?? "clamp") ?? .clamp
        return WeltMotionInterpolation(inputRange: ins, outputRange: outs, extrapolate: mode)
    }

    private func configureMotionAndGestures(node: WeltLiveNode, view: UIView) {
        let enterCfg = jsonDictProp(node, "enter")
        let exitCfg = jsonDictProp(node, "exit")
        let layoutTrans = jsonDictProp(node, "layoutTransition")
        let motionCfg = jsonDictProp(node, "motion")
        let sharedId = stringProp(node, "sharedElementId")

        let scrollLinkDicts = jsonListOrDictProp(node, "scrollLink")
        var parsedScrollLinks: [WeltScrollLinkBinding] = []
        for d in scrollLinkDicts {
            guard let propName = d["property"] as? String,
                  let prop = WeltAnimatedProperty(rawValue: propName),
                  let interp = parseInterpolation(d) else { continue }
            let srcTid = (d["sourceTestID"] as? String) ?? ""
            let srcSlot = (d["sourceSlot"] as? Int).map { UInt32($0) }
            let axis = (d["axis"] as? String) ?? "y"
            parsedScrollLinks.append(WeltScrollLinkBinding(
                sourceTestID: srcTid,
                sourceSlot: srcSlot,
                targetSlot: node.slot,
                axis: axis,
                property: prop,
                interpolation: interp
            ))
        }

        let gestureLinkDicts = jsonListOrDictProp(node, "gestureLink")
        var parsedGestureLinks: [WeltGestureLinkBinding] = []
        var hasPanLink = false
        var hasPinchLink = false
        var hasRotateLink = false
        for d in gestureLinkDicts {
            let gesture = (d["gesture"] as? String) ?? "pan"
            let axis = (d["axis"] as? String) ?? "x"
            let propName = (d["property"] as? String) ?? (gesture == "pinch" ? "scaleX" : gesture == "rotate" ? "rotateDeg" : axis == "y" ? "translateY" : "translateX")
            guard let prop = WeltAnimatedProperty(rawValue: propName) else { continue }
            let targetSlot: UInt32 = {
                if let tid = d["targetTestID"] as? String, let found = findSlot(testID: tid) { return found }
                return node.slot
            }()
            let snapBack = (d["snapBack"] as? [String: Any]).map { WeltTransitionSpec.parse(from: $0) }
            var rb: (Double, Double)?
            if let rArr = d["rubberBand"] as? [Double], rArr.count == 2 {
                rb = (rArr[0], rArr[1])
            }
            parsedGestureLinks.append(WeltGestureLinkBinding(
                sourceSlot: node.slot,
                targetSlot: targetSlot,
                gesture: gesture,
                axis: axis,
                property: prop,
                interpolation: parseInterpolation(d),
                snapBack: snapBack,
                rubberBandRange: rb
            ))
            if gesture == "pan" { hasPanLink = true }
            if gesture == "pinch" { hasPinchLink = true }
            if gesture == "rotate" { hasRotateLink = true }
        }

        if enterCfg != nil || exitCfg != nil || layoutTrans != nil || motionCfg != nil
            || sharedId != nil || !parsedScrollLinks.isEmpty || !parsedGestureLinks.isEmpty {
            motion.configureNode(
                slot: node.slot,
                view: view,
                enter: enterCfg,
                exit: exitCfg,
                layoutTransition: layoutTrans,
                motion: motionCfg,
                sharedElementId: sharedId,
                scrollLinks: parsedScrollLinks,
                gestureLinks: parsedGestureLinks
            )
        }

        let draggable = boolProp(node, "draggable") ?? false
        let droppable = boolProp(node, "droppable") ?? false
        let cwhtId = UInt16(clamping: max(0, intProp(node, "cwhtTableId") ?? Int(node.styleId)))
        let hasCwhtHover = cwhtBundle?.tables[cwhtId]?.variants.contains { ($0.stateMask & WeltCwhtStateBit.hover) != 0 } ?? false
        let gestureBits: UInt32 = (1 << 1) | (1 << 15) | (1 << 16) | (1 << 17) | (1 << 18) | (1 << 19) | (1 << 20)
        let needsGesture = (node.eventMaskLo & gestureBits) != 0
            || hasPanLink || hasPinchLink || hasRotateLink || hasCwhtHover || draggable || droppable

        if needsGesture {
            let att = gestures[node.slot] ?? {
                let a = WeltGestureAttachment(slot: node.slot, gen: node.gen, view: view)
                a.motionController = motion
                a.emitEvent = { [weak self] s, g, name, payload in
                    self?.emitEvent?(s, g, name, payload)
                }
                a.onCwhtStateChange = { [weak self] s, bit, active in
                    self?.setNodeStateBit(slot: s, bit: bit, active: active)
                }
                a.findDropTarget = { [weak self] pt, excluding in
                    self?.findDropTarget(at: pt, excluding: excluding)
                }
                gestures[node.slot] = a
                return a
            }()
            att.configure(
                eventMask: node.eventMaskLo,
                hasPanLink: hasPanLink,
                hasPinchLink: hasPinchLink,
                hasRotateLink: hasRotateLink,
                hasCwhtHover: hasCwhtHover,
                draggable: draggable,
                dragPayload: stringProp(node, "dragPayload") ?? stringProp(node, "testID") ?? "\(node.slot)",
                droppable: droppable,
                longPressMinDuration: doubleProp(node, "longPressMinDuration") ?? 0.45
            )
        } else if let existing = gestures.removeValue(forKey: node.slot) {
            existing.detach()
        }
    }

    private func findDropTarget(at pointInWindow: CGPoint, excluding: UInt32) -> (slot: UInt32, gen: UInt32, view: UIView)? {
        for (slot, att) in gestures where slot != excluding && att.isDropTarget {
            guard let v = views[slot], let win = v.window, !v.isHidden, let node = state.nodes[slot] else { continue }
            let frameInWin = v.convert(v.bounds, to: win)
            if frameInWin.contains(pointInWindow) {
                return (slot, node.gen, v)
            }
        }
        return nil
    }

    // MARK: - Helpers

    private func collectPlainText(for node: WeltLiveNode) -> String {
        if node.children.isEmpty {
            return node.text
        }
        var out = node.text
        for cSlot in node.children {
            if let child = state.nodes[cSlot], (child.kind == .text || child.kind == .rawText) {
                out += collectPlainText(for: child)
            }
        }
        return out
    }

    private func buildAttributedText(for node: WeltLiveNode, inheritedStyles: [UInt16: WeltStyleRecord]) -> NSAttributedString {
        let merged = inheritedStyles.merging(state.resolvedStyles(for: node)) { _, newer in newer }
        let fontSize = CGFloat(merged[51]?.floatValue ?? 16)
        let fontWeight = Int(merged[52]?.intValue ?? 400)
        let isItalic = (merged[53]?.uintValue ?? 0) == 1
        let isMono = (merged[54]?.uintValue ?? 0) == 1
        let color = WeltColorResolver.resolve(merged[43]) ?? .label
        let ctFont = WeltCoreTextMeasurer.makeCTFont(
            size: fontSize,
            weight: fontWeight,
            italic: isItalic,
            monospace: isMono,
            fontScale: traits.fontScale,
            boldText: traits.boldText
        )

        var attrs: [NSAttributedString.Key: Any] = [
            .font: ctFont as UIFont,
            .foregroundColor: color,
        ]
        if let spacing = merged[56]?.floatValue, spacing != 0 {
            attrs[.kern] = CGFloat(spacing)
        }
        if let deco = merged[58]?.uintValue {
            if deco == 1 { attrs[.underlineStyle] = NSUnderlineStyle.single.rawValue }
            else if deco == 2 { attrs[.strikethroughStyle] = NSUnderlineStyle.single.rawValue }
        }
        if let lh = merged[55]?.floatValue, lh > 0 {
            let p = NSMutableParagraphStyle()
            let scaled = CGFloat(lh) * traits.fontScale
            p.minimumLineHeight = scaled
            p.maximumLineHeight = scaled
            p.alignment = textAlignment(from: merged[57]?.uintValue)
            attrs[.paragraphStyle] = p
        }

        let result = NSMutableAttributedString()
        if !node.text.isEmpty {
            result.append(NSAttributedString(string: node.text, attributes: attrs))
        }
        for cSlot in node.children {
            guard let child = state.nodes[cSlot] else { continue }
            if child.kind == .rawText {
                result.append(NSAttributedString(string: child.text, attributes: attrs))
            } else if child.kind == .text {
                result.append(buildAttributedText(for: child, inheritedStyles: merged))
            }
        }
        return result
    }

    private func textAlignment(from enumVal: UInt32?) -> NSTextAlignment {
        switch enumVal {
        case 1: return .center
        case 2: return .right
        case 3: return .left
        default: return traits.isRTL ? .right : .natural
        }
    }

    private func stringProp(_ node: WeltLiveNode, _ key: String) -> String? {
        if case .string(let s) = node.props[key] { return s }
        return nil
    }

    private func boolProp(_ node: WeltLiveNode, _ key: String) -> Bool? {
        if case .bool(let b) = node.props[key] { return b }
        return nil
    }

    private func intProp(_ node: WeltLiveNode, _ key: String) -> Int? {
        switch node.props[key] {
        case .int32(let i): return Int(i)
        case .float64(let d): return Int(d)
        default: return nil
        }
    }

    private func doubleProp(_ node: WeltLiveNode, _ key: String) -> Double? {
        switch node.props[key] {
        case .float64(let d): return d
        case .int32(let i): return Double(i)
        default: return nil
        }
    }

    private func stringArrayProp(_ node: WeltLiveNode, _ key: String) -> [String]? {
        if case .stringArray(let arr) = node.props[key] { return arr }
        return nil
    }

    private func parseListItems(_ node: WeltLiveNode) -> [WeltListRowItem] {
        guard case .json(let jsonStr) = node.props["items"],
              let data = jsonStr.data(using: .utf8),
              let raw = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] else {
            return []
        }
        return raw.enumerated().map { idx, d in
            WeltListRowItem(
                id: String(describing: d["id"] ?? idx),
                title: d["title"] as? String ?? "",
                subtitle: d["subtitle"] as? String ?? "",
                badge: d["badge"] as? String ?? "",
                testID: d["testID"] as? String ?? ""
            )
        }
    }

    private func parseAlertActions(_ node: WeltLiveNode) -> [(title: String, style: String)] {
        guard case .json(let jsonStr) = node.props["actions"],
              let data = jsonStr.data(using: .utf8),
              let raw = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] else {
            return []
        }
        return raw.map { d in
            (title: d["title"] as? String ?? "OK", style: d["style"] as? String ?? "default")
        }
    }

    private func kindName(_ k: WeltElementKind) -> String {
        switch k {
        case .view: return "View"
        case .text: return "Text"
        case .image: return "Image"
        case .scroll: return "Scroll"
        case .list: return "List"
        case .textField: return "TextField"
        case .textArea: return "TextArea"
        case .pressable: return "Pressable"
        case .switch: return "Switch"
        case .slider: return "Slider"
        case .button: return "Button"
        case .picker: return "Picker"
        case .datePicker: return "DatePicker"
        case .alert: return "Alert"
        case .sheet: return "Sheet"
        case .navStack: return "NavStack"
        case .navScreen: return "NavScreen"
        case .tabBar: return "TabBar"
        case .tabItem: return "TabItem"
        case .rawText: return "RawText"
        case .swiftView: return "SwiftView"
        case .canvas: return "Canvas"
        case .webView: return "WebView"
        case .map: return "Map"
        case .video: return "Video"
        case .segmentedControl: return "SegmentedControl"
        case .stepper: return "Stepper"
        case .menu: return "Menu"
        case .contextMenu: return "ContextMenu"
        case .toolbar: return "Toolbar"
        case .searchField: return "SearchField"
        case .progressView: return "ProgressView"
        case .colorPicker: return "ColorPicker"
        case .shareLink: return "ShareLink"
        case .icon: return "Icon"
        case .gauge: return "Gauge"
        }
    }
}
#endif
