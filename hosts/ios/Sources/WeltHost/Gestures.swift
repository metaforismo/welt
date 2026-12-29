#if canImport(UIKit)
import UIKit
import UniformTypeIdentifiers
import WeltProtocol

/// Coordinates native UIKit gestures (pan, pinch, rotate, longPress, hover, drag & drop)
/// directly on UIViews, driving finger-linked motion with zero JS per frame and respecting
/// UINavigationController's interactive swipe-back edge gesture.
public final class WeltGestureAttachment: NSObject, UIGestureRecognizerDelegate, UIDragInteractionDelegate, UIDropInteractionDelegate {
    public weak var view: UIView?
    public let slot: UInt32
    public let gen: UInt32
    public weak var motionController: WeltNativeMotionController?
    public var emitEvent: WeltEventEmitter?
    public var onCwhtStateChange: ((_ slot: UInt32, _ bit: UInt16, _ active: Bool) -> Void)?
    public var findDropTarget: ((_ pointInWindow: CGPoint, _ excludingSlot: UInt32) -> (slot: UInt32, gen: UInt32, view: UIView)?)?

    private var panGR: UIPanGestureRecognizer?
    private var pinchGR: UIPinchGestureRecognizer?
    private var rotateGR: UIRotationGestureRecognizer?
    private var longPressGR: UILongPressGestureRecognizer?
    private var hoverGR: UIHoverGestureRecognizer?
    private var dragPanGR: UIPanGestureRecognizer?
    private var dragInteraction: UIDragInteraction?
    private var dropInteraction: UIDropInteraction?

    public var dragPayload: String = ""
    public var isDropTarget: Bool = false
    private var dragGhost: UIView?
    private var activeDropHighlightSlot: UInt32?
    private var emitPanToJS: Bool = false
    private var emitPinchToJS: Bool = false
    private var emitRotateToJS: Bool = false
    private var emitHoverToJS: Bool = false
    private var emitDragToJS: Bool = false

    public init(slot: UInt32, gen: UInt32, view: UIView) {
        self.slot = slot
        self.gen = gen
        self.view = view
        super.init()
    }

    public func configure(
        eventMask: UInt32,
        hasPanLink: Bool,
        hasPinchLink: Bool,
        hasRotateLink: Bool,
        hasCwhtHover: Bool,
        draggable: Bool,
        dragPayload: String,
        droppable: Bool,
        longPressMinDuration: Double
    ) {
        guard let view else { return }
        self.dragPayload = dragPayload
        self.isDropTarget = droppable || (eventMask & (1 << 20)) != 0
        self.emitPanToJS = (eventMask & (1 << 15)) != 0
        self.emitPinchToJS = (eventMask & (1 << 16)) != 0
        self.emitRotateToJS = (eventMask & (1 << 17)) != 0
        self.emitHoverToJS = (eventMask & (1 << 18)) != 0
        self.emitDragToJS = (eventMask & (1 << 19)) != 0

        let wantsPan = emitPanToJS || hasPanLink
        let wantsPinch = emitPinchToJS || hasPinchLink
        let wantsRotate = emitRotateToJS || hasRotateLink
        let wantsLongPress = (eventMask & (1 << 1)) != 0
        let wantsHover = emitHoverToJS || hasCwhtHover
        let wantsDrag = draggable || emitDragToJS

        if wantsPan && panGR == nil {
            let gr = UIPanGestureRecognizer(target: self, action: #selector(handlePan(_:)))
            gr.delegate = self
            gr.cancelsTouchesInView = false
            view.addGestureRecognizer(gr)
            view.isUserInteractionEnabled = true
            panGR = gr
        } else if !wantsPan, let gr = panGR {
            view.removeGestureRecognizer(gr)
            panGR = nil
        }

        if wantsPinch && pinchGR == nil {
            let gr = UIPinchGestureRecognizer(target: self, action: #selector(handlePinch(_:)))
            gr.delegate = self
            view.addGestureRecognizer(gr)
            view.isUserInteractionEnabled = true
            pinchGR = gr
        } else if !wantsPinch, let gr = pinchGR {
            view.removeGestureRecognizer(gr)
            pinchGR = nil
        }

        if wantsRotate && rotateGR == nil {
            let gr = UIRotationGestureRecognizer(target: self, action: #selector(handleRotate(_:)))
            gr.delegate = self
            view.addGestureRecognizer(gr)
            view.isUserInteractionEnabled = true
            rotateGR = gr
        } else if !wantsRotate, let gr = rotateGR {
            view.removeGestureRecognizer(gr)
            rotateGR = nil
        }

        if wantsLongPress {
            let gr = longPressGR ?? {
                let lp = UILongPressGestureRecognizer(target: self, action: #selector(handleLongPress(_:)))
                lp.delegate = self
                view.addGestureRecognizer(lp)
                view.isUserInteractionEnabled = true
                return lp
            }()
            gr.minimumPressDuration = max(0.1, longPressMinDuration)
            longPressGR = gr
        } else if let gr = longPressGR {
            view.removeGestureRecognizer(gr)
            longPressGR = nil
        }

        if wantsHover && hoverGR == nil {
            let gr = UIHoverGestureRecognizer(target: self, action: #selector(handleHover(_:)))
            view.addGestureRecognizer(gr)
            view.isUserInteractionEnabled = true
            hoverGR = gr
        } else if !wantsHover, let gr = hoverGR {
            view.removeGestureRecognizer(gr)
            hoverGR = nil
        }

        if wantsDrag {
            if dragInteraction == nil {
                let di = UIDragInteraction(delegate: self)
                di.isEnabled = true
                view.addInteraction(di)
                dragInteraction = di
            }
            if dragPanGR == nil {
                let dpan = UIPanGestureRecognizer(target: self, action: #selector(handleTouchDrag(_:)))
                dpan.delegate = self
                view.addGestureRecognizer(dpan)
                view.isUserInteractionEnabled = true
                dragPanGR = dpan
            }
        } else {
            if let di = dragInteraction {
                view.removeInteraction(di)
                dragInteraction = nil
            }
            if let dpan = dragPanGR {
                view.removeGestureRecognizer(dpan)
                dragPanGR = nil
            }
        }

        if isDropTarget && dropInteraction == nil {
            let drop = UIDropInteraction(delegate: self)
            view.addInteraction(drop)
            view.isUserInteractionEnabled = true
            dropInteraction = drop
        } else if !isDropTarget, let drop = dropInteraction {
            view.removeInteraction(drop)
            dropInteraction = nil
        }
    }

    public func detach() {
        guard let view else { return }
        if let g = panGR { view.removeGestureRecognizer(g) }
        if let g = pinchGR { view.removeGestureRecognizer(g) }
        if let g = rotateGR { view.removeGestureRecognizer(g) }
        if let g = longPressGR { view.removeGestureRecognizer(g) }
        if let g = hoverGR { view.removeGestureRecognizer(g) }
        if let g = dragPanGR { view.removeGestureRecognizer(g) }
        if let i = dragInteraction { view.removeInteraction(i) }
        if let i = dropInteraction { view.removeInteraction(i) }
        dragGhost?.removeFromSuperview()
        dragGhost = nil
    }

    // MARK: - UIGestureRecognizerDelegate

    public func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
        // Never steal UINavigationController's left-edge interactive swipe-back gesture!
        if gestureRecognizer === panGR || gestureRecognizer === dragPanGR,
           let win = view?.window {
            let loc = gestureRecognizer.location(in: win)
            if loc.x < 24 {
                return false
            }
        }
        return true
    }

    public func gestureRecognizer(
        _ gestureRecognizer: UIGestureRecognizer,
        shouldRecognizeSimultaneouslyWith otherGestureRecognizer: UIGestureRecognizer
    ) -> Bool {
        if (gestureRecognizer === pinchGR && otherGestureRecognizer === rotateGR)
            || (gestureRecognizer === rotateGR && otherGestureRecognizer === pinchGR) {
            return true
        }
        if otherGestureRecognizer is UIScreenEdgePanGestureRecognizer {
            return false
        }
        return false
    }

    public func gestureRecognizer(
        _ gestureRecognizer: UIGestureRecognizer,
        shouldRequireFailureOf otherGestureRecognizer: UIGestureRecognizer
    ) -> Bool {
        // Let screen-edge swipe-back win over inner horizontal pans
        if (gestureRecognizer === panGR || gestureRecognizer === dragPanGR)
            && otherGestureRecognizer is UIScreenEdgePanGestureRecognizer {
            return true
        }
        return false
    }

    // MARK: - Native Gesture Handlers

    private func stateName(_ s: UIGestureRecognizer.State) -> String {
        switch s {
        case .began: return "began"
        case .changed: return "changed"
        case .ended: return "ended"
        case .cancelled: return "cancelled"
        default: return "failed"
        }
    }

    @objc private func handlePan(_ gr: UIPanGestureRecognizer) {
        guard let view, let host = view.superview ?? view.window else { return }
        let trans = gr.translation(in: host)
        let vel = gr.velocity(in: host)
        let ended = gr.state == .ended || gr.state == .cancelled || gr.state == .failed

        // Drive finger-linked native properties directly on main thread (ZERO JS per frame!)
        motionController?.notifyGestureDrive(
            sourceSlot: slot,
            gesture: "pan",
            translation: trans,
            velocity: vel,
            scale: 1,
            rotationRad: 0,
            ended: ended
        )

        guard emitPanToJS else { return }
        let payload = "{\"state\":\"\(stateName(gr.state))\",\"translationX\":\(trans.x),\"translationY\":\(trans.y),\"velocityX\":\(vel.x),\"velocityY\":\(vel.y)}"
        emitEvent?(slot, gen, "pan", payload)
    }

    @objc private func handlePinch(_ gr: UIPinchGestureRecognizer) {
        let ended = gr.state == .ended || gr.state == .cancelled || gr.state == .failed
        motionController?.notifyGestureDrive(
            sourceSlot: slot,
            gesture: "pinch",
            translation: .zero,
            velocity: CGPoint(x: gr.velocity, y: 0),
            scale: gr.scale,
            rotationRad: 0,
            ended: ended
        )
        guard emitPinchToJS else { return }
        let payload = "{\"state\":\"\(stateName(gr.state))\",\"scale\":\(gr.scale),\"velocity\":\(gr.velocity)}"
        emitEvent?(slot, gen, "pinch", payload)
    }

    @objc private func handleRotate(_ gr: UIRotationGestureRecognizer) {
        let ended = gr.state == .ended || gr.state == .cancelled || gr.state == .failed
        motionController?.notifyGestureDrive(
            sourceSlot: slot,
            gesture: "rotate",
            translation: .zero,
            velocity: CGPoint(x: gr.velocity, y: 0),
            scale: 1,
            rotationRad: gr.rotation,
            ended: ended
        )
        guard emitRotateToJS else { return }
        let deg = gr.rotation * 180.0 / .pi
        let payload = "{\"state\":\"\(stateName(gr.state))\",\"rotation\":\(gr.rotation),\"rotationDeg\":\(deg),\"velocity\":\(gr.velocity)}"
        emitEvent?(slot, gen, "rotate", payload)
    }

    @objc private func handleLongPress(_ gr: UILongPressGestureRecognizer) {
        guard let view else { return }
        if gr.state == .began {
            let loc = gr.location(in: view)
            let payload = "{\"state\":\"began\",\"x\":\(loc.x),\"y\":\(loc.y)}"
            emitEvent?(slot, gen, "longPress", payload)
        }
    }

    @objc private func handleHover(_ gr: UIHoverGestureRecognizer) {
        guard let view else { return }
        let isHovering = gr.state == .began || gr.state == .changed
        onCwhtStateChange?(slot, WeltCwhtStateBit.hover, isHovering)
        guard emitHoverToJS else { return }
        let loc = gr.location(in: view)
        let phase = gr.state == .began ? "entered" : (gr.state == .changed ? "moved" : "exited")
        let payload = "{\"state\":\"\(phase)\",\"x\":\(loc.x),\"y\":\(loc.y)}"
        emitEvent?(slot, gen, "hover", payload)
    }

    @objc private func handleTouchDrag(_ gr: UIPanGestureRecognizer) {
        guard let view, let window = view.window else { return }
        let pt = gr.location(in: window)
        let escapedPayload = dragPayload.replacingOccurrences(of: "\"", with: "\\\"")

        switch gr.state {
        case .began:
            let ghost = view.snapshotView(afterScreenUpdates: false) ?? UIView(frame: view.bounds)
            ghost.center = pt
            ghost.alpha = 0.85
            if motionController?.reduceMotion != true {
                ghost.transform = CGAffineTransform(scaleX: 1.05, y: 1.05)
            }
            ghost.isUserInteractionEnabled = false
            window.addSubview(ghost)
            dragGhost = ghost
            emitEvent?(slot, gen, "drag", "{\"phase\":\"start\",\"payload\":\"\(escapedPayload)\",\"x\":\(pt.x),\"y\":\(pt.y)}")

        case .changed:
            dragGhost?.center = pt
            let hit = findDropTarget?(pt, slot)
            if hit?.slot != activeDropHighlightSlot {
                if let prev = activeDropHighlightSlot {
                    onCwhtStateChange?(prev, WeltCwhtStateBit.hover, false)
                }
                activeDropHighlightSlot = hit?.slot
                if let next = hit?.slot {
                    onCwhtStateChange?(next, WeltCwhtStateBit.hover, true)
                }
            }
            emitEvent?(slot, gen, "drag", "{\"phase\":\"move\",\"payload\":\"\(escapedPayload)\",\"x\":\(pt.x),\"y\":\(pt.y)}")

        case .ended:
            if let prev = activeDropHighlightSlot {
                onCwhtStateChange?(prev, WeltCwhtStateBit.hover, false)
                activeDropHighlightSlot = nil
            }
            let hit = findDropTarget?(pt, slot)
            dragGhost?.removeFromSuperview()
            dragGhost = nil
            if let target = hit {
                emitEvent?(target.slot, target.gen, "drop", "{\"payload\":\"\(escapedPayload)\",\"sourceSlot\":\(slot),\"x\":\(pt.x),\"y\":\(pt.y)}")
            }
            emitEvent?(slot, gen, "drag", "{\"phase\":\"end\",\"dropped\":\(hit != nil ? "true" : "false"),\"payload\":\"\(escapedPayload)\"}")

        default:
            if let prev = activeDropHighlightSlot {
                onCwhtStateChange?(prev, WeltCwhtStateBit.hover, false)
                activeDropHighlightSlot = nil
            }
            dragGhost?.removeFromSuperview()
            dragGhost = nil
            emitEvent?(slot, gen, "drag", "{\"phase\":\"cancel\",\"payload\":\"\(escapedPayload)\"}")
        }
    }

    // MARK: - UIDragInteractionDelegate & UIDropInteractionDelegate (System Drag & Drop)

    public func dragInteraction(_ interaction: UIDragInteraction, itemsForBeginning session: UIDragSession) -> [UIDragItem] {
        let provider = NSItemProvider(object: dragPayload as NSString)
        let item = UIDragItem(itemProvider: provider)
        item.localObject = dragPayload
        let escaped = dragPayload.replacingOccurrences(of: "\"", with: "\\\"")
        emitEvent?(slot, gen, "drag", "{\"phase\":\"start\",\"payload\":\"\(escaped)\"}")
        return [item]
    }

    public func dropInteraction(_ interaction: UIDropInteraction, canHandle session: UIDropSession) -> Bool {
        session.canLoadObjects(ofClass: NSString.self)
    }

    public func dropInteraction(_ interaction: UIDropInteraction, sessionDidUpdate session: UIDropSession) -> UIDropProposal {
        onCwhtStateChange?(slot, WeltCwhtStateBit.hover, true)
        return UIDropProposal(operation: .copy)
    }

    public func dropInteraction(_ interaction: UIDropInteraction, sessionDidExit session: UIDropSession) {
        onCwhtStateChange?(slot, WeltCwhtStateBit.hover, false)
    }

    public func dropInteraction(_ interaction: UIDropInteraction, performDrop session: UIDropSession) {
        onCwhtStateChange?(slot, WeltCwhtStateBit.hover, false)
        let loc = session.location(in: view ?? UIView())
        session.loadObjects(ofClass: NSString.self) { [weak self] items in
            guard let self else { return }
            let text = (items.first as? String) ?? ""
            let escaped = text.replacingOccurrences(of: "\"", with: "\\\"")
            self.emitEvent?(self.slot, self.gen, "drop", "{\"payload\":\"\(escaped)\",\"x\":\(loc.x),\"y\":\(loc.y)}")
        }
    }
}
#endif
