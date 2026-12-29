#if canImport(UIKit)
import UIKit

final class WeltSymbolView: UIImageView {
    private var angle: Double?
    private static var warned = Set<String>()

    func configure(_ name: String, size: Double, weight: String?, rotation: Double, duration: Double) {
        contentMode = .scaleAspectFit
        let weights: [String:UIImage.SymbolWeight] = ["light":.light,"medium":.medium,"semibold":.semibold,"bold":.bold,"heavy":.heavy]
        let points = UIFontMetrics.default.scaledValue(for: min(512,max(1,size)),compatibleWith:traitCollection)
        let config = UIImage.SymbolConfiguration(pointSize:points,weight:weights[weight ?? ""] ?? .regular)
        image = UIImage(systemName:name,withConfiguration:config)
        #if DEBUG
        if image == nil, Self.warned.insert(name).inserted { print("WELT_SYMBOL: Unknown symbol \(name). Use an SF Symbols name.") }
        #endif
        guard angle != rotation else { return }
        let animate = angle != nil && !UIAccessibility.isReduceMotionEnabled && duration > 0
        angle = rotation
        let turn = { self.transform = CGAffineTransform(rotationAngle:rotation * .pi / 180) }
        if animate { UIView.animate(withDuration:min(duration,60),delay:0,options:[.curveEaseInOut,.beginFromCurrentState],animations:turn) }
        else { turn() }
    }
}
#endif
