#if canImport(UIKit)
import UIKit
import UIKit.UIGestureRecognizerSubclass

// Observe contact without competing with tap or the scroll view's pan.
final class WeltPress: UIGestureRecognizer {
    private var start: CGPoint?
    private var mask: UInt32 = 0

    static func install(on view: UIView, mask: UInt32) {
        let existing = view.gestureRecognizers?.first { $0 is WeltPress } as? WeltPress
        if mask & (3 << 26) == 0 {
            if let existing { view.removeGestureRecognizer(existing) }
            return
        }
        let observer = existing ?? WeltPress(target:nil,action:nil)
        observer.mask = mask
        if existing == nil { view.addGestureRecognizer(observer) }
        view.isUserInteractionEnabled = true
    }

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
        guard let view, let node = view as? WeltNodeView, let touch = touches.first,
              (view as? WeltContainerView)?.isDisabled != true else { state = .failed; return }
        let point = touch.location(in:view)
        start = point
        if mask & (1 << 26) != 0 {
            node.weltEmit?(node.weltSlot,node.weltGen,"pressIn","{\"x\":\(point.x),\"y\":\(point.y)}")
        }
    }

    override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent) {
        guard let start, let point = touches.first?.location(in:view) else { return }
        if hypot(point.x-start.x,point.y-start.y) > 10 { state = .failed }
    }

    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) {
        start = nil
        state = .failed
    }

    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) { state = .failed }

    override func reset() {
        if start != nil, mask & (1 << 27) != 0, let node = view as? WeltNodeView {
            node.weltEmit?(node.weltSlot,node.weltGen,"pressCancel","{}")
        }
        start = nil
        super.reset()
    }
}
#endif
