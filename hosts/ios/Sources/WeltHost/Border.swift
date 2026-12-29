#if canImport(UIKit)
import UIKit

private final class WeltBorder {
    static var key: UInt8 = 0
    var edges = UIEdgeInsets.zero
    var color: UIColor?
    var shape: CAShapeLayer?
}

extension UIView {
    private var border: WeltBorder? {
        objc_getAssociatedObject(self, &WeltBorder.key) as? WeltBorder
    }

    func weltBorder(_ edges: UIEdgeInsets, color: UIColor?) {
        let equal = edges.top == edges.left && edges.top == edges.right && edges.top == edges.bottom
        let width = equal ? edges.top : 0
        if layer.borderWidth != width { layer.borderWidth = width }
        if edges == .zero {
            guard let old = border else { return }
            old.shape?.removeFromSuperlayer()
            layer.borderColor = nil
            old.shape = nil
            old.color = nil
            old.edges = .zero
            return
        }
        let state: WeltBorder
        if let existing = border { state = existing }
        else {
            state = WeltBorder()
            objc_setAssociatedObject(self, &WeltBorder.key, state, .OBJC_ASSOCIATION_RETAIN_NONATOMIC)
            if #available(iOS 17, *) {
                registerForTraitChanges([UITraitUserInterfaceStyle.self]) { (view: UIView, _: UITraitCollection) in
                    view.weltLayoutBorder()
                }
            }
        }
        state.edges = edges
        state.color = color
        if equal {
            state.shape?.removeFromSuperlayer()
            state.shape = nil
        } else if state.shape == nil {
            let shape = CAShapeLayer()
            shape.fillRule = .evenOdd
            layer.insertSublayer(shape, at: 0)
            state.shape = shape
        }
        weltLayoutBorder()
    }

    func weltLayoutBorder() {
        guard let state = border, state.edges != .zero else { return }
        let ink = state.color?.resolvedColor(with: traitCollection).cgColor
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        defer { CATransaction.commit() }
        guard let shape = state.shape else {
            if layer.borderColor != ink { layer.borderColor = ink }
            return
        }
        shape.frame = bounds
        shape.fillColor = ink ?? UIColor.black.cgColor
        let box = shape.bounds
        let radius = min(layer.cornerRadius, box.width/2, box.height/2)
        let path = UIBezierPath(roundedRect: box, cornerRadius: radius)
        let edges = state.edges
        let inner = box.inset(by: edges)
        if box.width > edges.left + edges.right && box.height > edges.top + edges.bottom {
            let x = inner.minX, y = inner.minY, right = inner.maxX, bottom = inner.maxY
            let l = min(inner.width/2, max(0, radius - edges.left))
            let r = min(inner.width/2, max(0, radius - edges.right))
            let t = min(inner.height/2, max(0, radius - edges.top))
            let b = min(inner.height/2, max(0, radius - edges.bottom))
            path.move(to: CGPoint(x:x+l, y:y))
            path.addLine(to: CGPoint(x:right-r, y:y))
            path.addQuadCurve(to: CGPoint(x:right,y:y+t), controlPoint: CGPoint(x:right,y:y))
            path.addLine(to: CGPoint(x:right,y:bottom-b))
            path.addQuadCurve(to: CGPoint(x:right-r,y:bottom), controlPoint: CGPoint(x:right,y:bottom))
            path.addLine(to: CGPoint(x:x+l,y:bottom))
            path.addQuadCurve(to: CGPoint(x:x,y:bottom-b), controlPoint: CGPoint(x:x,y:bottom))
            path.addLine(to: CGPoint(x:x,y:y+t))
            path.addQuadCurve(to: CGPoint(x:x+l,y:y), controlPoint: CGPoint(x:x,y:y))
            path.close()
        }
        shape.path = path.cgPath
    }
}
#endif
