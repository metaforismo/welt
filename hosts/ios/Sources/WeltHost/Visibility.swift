#if canImport(UIKit)
import UIKit

struct WeltHideReason: OptionSet {
    let rawValue: UInt8
    static let style = Self(rawValue: 1)
    static let flight = Self(rawValue: 2)
}

private final class Visibility {
    static var key: UInt8 = 0
    var reasons: WeltHideReason = []
    var cancel: (() -> Void)?
}

extension UIView {
    private var visibility: Visibility? {
        objc_getAssociatedObject(self, &Visibility.key) as? Visibility
    }

    func weltOnFlightCancellation(_ cancel: @escaping () -> Void) {
        visibility?.cancel = cancel
    }

    func weltSetHidden(_ reason: WeltHideReason, _ on: Bool) {
        if !on && !isHidden { return }
        let state = visibility ?? Visibility()
        guard state.reasons.contains(reason) != on else { return }
        if on {
            state.reasons.insert(reason)
            if reason == .style {
                resignFocusedDescendant()
                state.reasons.remove(.flight)
                state.cancel?()
                state.cancel = nil
            }
        } else {
            state.reasons.remove(reason)
            if reason == .flight { state.cancel = nil }
        }
        let hidden = !state.reasons.isEmpty
        objc_setAssociatedObject(self, &Visibility.key, hidden ? state : nil, .OBJC_ASSOCIATION_RETAIN_NONATOMIC)
        if isHidden != hidden { isHidden = hidden }
    }

    private func resignFocusedDescendant() {
        if isFirstResponder { resignFirstResponder(); return }
        for child in subviews { child.resignFocusedDescendant() }
    }
}
#endif
