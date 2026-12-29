#if canImport(UIKit)
import UIKit

private var shadowKey: UInt8 = 0

extension UIView {
    func weltShadow(_ color: UIColor?, opacity: Float) {
        if color != nil, objc_getAssociatedObject(self, &shadowKey) == nil {
            if #available(iOS 17, *) {
                registerForTraitChanges([UITraitUserInterfaceStyle.self]) { (view: UIView, _: UITraitCollection) in
                    view.weltLayoutShadow()
                }
            }
        }
        layer.shadowOpacity = opacity
        objc_setAssociatedObject(self, &shadowKey, color ?? UIColor.clear, .OBJC_ASSOCIATION_RETAIN_NONATOMIC)
        if opacity > 0 { weltLayoutShadow() }
        else { layer.shadowPath = nil }
    }

    func weltLayoutShadow() {
        guard layer.shadowOpacity > 0, let ink = objc_getAssociatedObject(self, &shadowKey) as? UIColor else { return }
        layer.shadowColor = ink.resolvedColor(with: traitCollection).cgColor
        layer.shadowPath = (backgroundColor?.cgColor.alpha ?? 0) > 0
            ? UIBezierPath(roundedRect: bounds, cornerRadius: layer.cornerRadius).cgPath : nil
    }
}
#endif
