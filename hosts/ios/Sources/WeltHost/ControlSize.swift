#if canImport(UIKit)
import UIKit

final class WeltControlSize {
    private var size: CGSize?
    private var category: UIContentSizeCategory?
    private var scale: CGFloat = 0
    private(set) var calls = 0

    func invalidate() { size = nil }

    func measure(_ view: UIView) -> CGSize {
        let traits = view.traitCollection
        let pixels = max(1, view.window?.screen.scale ?? traits.displayScale)
        if let size, category == traits.preferredContentSizeCategory, scale == pixels { return size }
        calls += 1
        category = traits.preferredContentSizeCategory
        scale = pixels
        let fit = view.sizeThatFits(UIView.layoutFittingExpandedSize)
        let intrinsic = view.intrinsicContentSize
        let tall = (view as? WeltDateControl)?.picker.preferredDatePickerStyle
        let minHeight: CGFloat = tall == .inline || tall == .wheels ? 0 : 34
        let width = intrinsic.width > 0 ? intrinsic.width : fit.width
        let height = intrinsic.height > 0 ? intrinsic.height : fit.height
        let result = CGSize(width: ceil(max(0,width) * pixels) / pixels,
                            height: ceil(max(minHeight,height) * pixels) / pixels)
        size = result
        return result
    }
}
#endif
