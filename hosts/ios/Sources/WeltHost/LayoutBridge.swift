import CoreText
import CWeltLayout
import Foundation
import WeltProtocol

#if canImport(UIKit)
import UIKit
#elseif canImport(AppKit)
import AppKit
#endif

/// Describes text styling for CoreText measurement during Rust CSS Flexbox layout.
public struct WeltTextMeasureInput {
    public let text: String
    public let fontSize: CGFloat
    public let fontWeight: Int
    public let isItalic: Bool
    public let isMonospace: Bool
    public let lineHeight: CGFloat?
    public let letterSpacing: CGFloat
    public let numberOfLines: Int
    public let fontScale: CGFloat
    public let boldText: Bool

    public init(
        text: String,
        fontSize: CGFloat = 17,
        fontWeight: Int = 400,
        isItalic: Bool = false,
        isMonospace: Bool = false,
        lineHeight: CGFloat? = nil,
        letterSpacing: CGFloat = 0,
        numberOfLines: Int = 0,
        fontScale: CGFloat = 1.0,
        boldText: Bool = false
    ) {
        self.text = text
        self.fontSize = fontSize
        self.fontWeight = fontWeight
        self.isItalic = isItalic
        self.isMonospace = isMonospace
        self.lineHeight = lineHeight
        self.letterSpacing = letterSpacing
        self.numberOfLines = numberOfLines
        self.fontScale = fontScale
        self.boldText = boldText
    }
}

/// CoreText-backed text measurement used as the synchronous callback from Rust `welt-layout`.
public enum WeltCoreTextMeasurer {
    public static func makeCTFont(
        size: CGFloat,
        weight: Int,
        italic: Bool,
        monospace: Bool,
        fontScale: CGFloat,
        boldText: Bool
    ) -> CTFont {
        let scaledSize = max(1, size * max(0.5, fontScale))
        let effectiveWeight = boldText ? max(weight, 600) : weight

        #if canImport(UIKit)
        let uiWeight: UIFont.Weight = {
            switch effectiveWeight {
            case ..<150: return .ultraLight
            case 150..<250: return .thin
            case 250..<350: return .light
            case 350..<450: return .regular
            case 450..<550: return .medium
            case 550..<650: return .semibold
            case 650..<750: return .bold
            case 750..<850: return .heavy
            default: return .black
            }
        }()
        var font: UIFont = monospace
            ? UIFont.monospacedSystemFont(ofSize: scaledSize, weight: uiWeight)
            : UIFont.systemFont(ofSize: scaledSize, weight: uiWeight)
        if italic, let desc = font.fontDescriptor.withSymbolicTraits(font.fontDescriptor.symbolicTraits.union(.traitItalic)) {
            font = UIFont(descriptor: desc, size: scaledSize)
        }
        return font as CTFont
        #else
        let nsWeight: NSFont.Weight = {
            switch effectiveWeight {
            case ..<250: return .thin
            case 250..<350: return .light
            case 350..<450: return .regular
            case 450..<550: return .medium
            case 550..<650: return .semibold
            case 650..<750: return .bold
            default: return .heavy
            }
        }()
        let font: NSFont = monospace
            ? NSFont.monospacedSystemFont(ofSize: scaledSize, weight: nsWeight)
            : NSFont.systemFont(ofSize: scaledSize, weight: nsWeight)
        return font as CTFont
        #endif
    }

    public static func measure(
        _ input: WeltTextMeasureInput,
        maxWidth: CGFloat,
        widthMode: UInt8,
        maxHeight: CGFloat,
        heightMode: UInt8
    ) -> WeltSize {
        let ctFont = makeCTFont(
            size: input.fontSize,
            weight: input.fontWeight,
            italic: input.isItalic,
            monospace: input.isMonospace,
            fontScale: input.fontScale,
            boldText: input.boldText
        )

        let text = input.text.isEmpty ? " " : input.text
        var attrs: [NSAttributedString.Key: Any] = [
            NSAttributedString.Key(kCTFontAttributeName as String): ctFont
        ]
        if input.letterSpacing != 0 {
            attrs[NSAttributedString.Key(kCTKernAttributeName as String)] = input.letterSpacing
        }
        let paragraph = NSMutableParagraphStyle()
        if let lh = input.lineHeight, lh > 0 {
            let scaledLh = lh * max(0.5, input.fontScale)
            paragraph.minimumLineHeight = scaledLh
            paragraph.maximumLineHeight = scaledLh
        }
        attrs[.paragraphStyle] = paragraph

        let attrStr = NSAttributedString(string: text, attributes: attrs)
        let framesetter = CTFramesetterCreateWithAttributedString(attrStr as CFAttributedString)

        let constraintW: CGFloat = (widthMode == 0 || !maxWidth.isFinite) ? CGFloat.greatestFiniteMagnitude : max(0, maxWidth)
        let constraintH: CGFloat = (heightMode == 0 || !maxHeight.isFinite) ? CGFloat.greatestFiniteMagnitude : max(0, maxHeight)

        if input.numberOfLines > 0 {
            let path = CGPath(rect: CGRect(x: 0, y: 0, width: min(constraintW, 100_000), height: 100_000), transform: nil)
            let frame = CTFramesetterCreateFrame(framesetter, CFRange(location: 0, length: 0), path, nil)
            let lines = CTFrameGetLines(frame) as! [CTLine]
            let usedCount = min(lines.count, input.numberOfLines)
            var maxLineW: CGFloat = 0
            var totalH: CGFloat = 0
            for idx in 0..<usedCount {
                var ascent: CGFloat = 0
                var descent: CGFloat = 0
                var leading: CGFloat = 0
                let w = CGFloat(CTLineGetTypographicBounds(lines[idx], &ascent, &descent, &leading))
                maxLineW = max(maxLineW, w)
                let lh = input.lineHeight.map { $0 * max(0.5, input.fontScale) } ?? (ascent + descent + leading)
                totalH += lh
            }
            if input.text.isEmpty { maxLineW = 0 }
            let outW = widthMode == 1 ? constraintW : min(ceil(maxLineW), constraintW)
            let outH = heightMode == 1 ? constraintH : min(ceil(totalH), constraintH)
            return WeltSize(width: Float(outW), height: Float(outH))
        }

        var fitRange = CFRange(location: 0, length: 0)
        let suggested = CTFramesetterSuggestFrameSizeWithConstraints(
            framesetter,
            CFRange(location: 0, length: attrStr.length),
            nil,
            CGSize(width: min(constraintW, 100_000), height: min(constraintH, 100_000)),
            &fitRange
        )
        let measuredW = input.text.isEmpty ? 0 : ceil(suggested.width)
        let measuredH = ceil(suggested.height)
        let outW = widthMode == 1 ? constraintW : min(measuredW, constraintW)
        let outH = heightMode == 1 ? constraintH : min(measuredH, constraintH)
        return WeltSize(width: Float(outW), height: Float(outH))
    }
}

private final class MeasureCallbackBox {
    let measureHandler: (UInt64, Float, UInt8, Float, UInt8) -> WeltSize
    init(_ handler: @escaping (UInt64, Float, UInt8, Float, UInt8) -> WeltSize) {
        self.measureHandler = handler
    }
}

private func cMeasureTrampoline(
    nodeTag: UInt64,
    maxWidth: Float,
    widthMode: UInt8,
    maxHeight: Float,
    heightMode: UInt8,
    userData: UnsafeMutableRawPointer?
) -> WeltSize {
    guard let ptr = userData else { return WeltSize(width: 0, height: 0) }
    let box = Unmanaged<MeasureCallbackBox>.fromOpaque(ptr).takeUnretainedValue()
    return box.measureHandler(nodeTag, maxWidth, widthMode, maxHeight, heightMode)
}

/// Safe Swift wrapper around the Rust `welt-layout` C library.
public final class WeltLayoutEngine {
    private let tree: OpaquePointer

    public init() {
        guard let t = welt_layout_tree_new() else {
            fatalError("Failed to allocate WeltLayoutTree")
        }
        self.tree = t
    }

    deinit {
        welt_layout_tree_free(tree)
    }

    public func clear() {
        welt_layout_tree_clear(tree)
    }

    public func addNode(tag: UInt64, style: WeltStyle, hasMeasure: Bool) -> UInt32 {
        var s = style
        return welt_layout_add_node(tree, tag, &s, hasMeasure ? 1 : 0)
    }

    @discardableResult
    public func setChildren(parentId: UInt32, children: [UInt32]) -> Bool {
        if children.isEmpty {
            return welt_layout_set_children(tree, parentId, nil, 0) == 0
        }
        return children.withUnsafeBufferPointer { buf in
            welt_layout_set_children(tree, parentId, buf.baseAddress, buf.count) == 0
        }
    }

    @discardableResult
    public func compute(
        rootId: UInt32,
        availWidth: Float,
        availHeight: Float,
        measure: @escaping (UInt64, Float, UInt8, Float, UInt8) -> WeltSize
    ) -> Bool {
        let box = MeasureCallbackBox(measure)
        return withExtendedLifetime(box) {
            let opaque = Unmanaged.passUnretained(box).toOpaque()
            return welt_layout_compute(tree, rootId, availWidth, availHeight, cMeasureTrampoline, opaque) == 0
        }
    }

    public func rect(for nodeId: UInt32) -> CGRect {
        let r = welt_layout_get_rect(tree, nodeId)
        return CGRect(x: CGFloat(r.x), y: CGFloat(r.y), width: CGFloat(r.width), height: CGFloat(r.height))
    }

    public func absRect(for nodeId: UInt32) -> CGRect {
        let r = welt_layout_get_abs_rect(tree, nodeId)
        return CGRect(x: CGFloat(r.x), y: CGFloat(r.y), width: CGFloat(r.width), height: CGFloat(r.height))
    }

    public func contentSize(for nodeId: UInt32) -> CGSize {
        let s = welt_layout_get_content_size(tree, nodeId)
        return CGSize(width: CGFloat(s.width), height: CGFloat(s.height))
    }

    /// Converts protocol binary style records into a `WeltStyle` struct for Rust layout.
    public static func style(from records: [UInt16: WeltStyleRecord], defaultDirection: UInt8 = 0, isColumnDefault: Bool = true) -> WeltStyle {
        var s = welt_style_default()
        s.flex_direction = isColumnDefault ? 2 : 0 // Column default for phone containers unless overridden
        s.direction = defaultDirection

        func dim(_ r: WeltStyleRecord) -> WeltDimension {
            switch r.tag {
            case .px: return WeltDimension(unit: 1, _pad: (0, 0, 0), value: r.floatValue)
            case .percent: return WeltDimension(unit: 2, _pad: (0, 0, 0), value: r.floatValue)
            default: return WeltDimension(unit: 0, _pad: (0, 0, 0), value: 0)
            }
        }

        for (propId, r) in records {
            switch propId {
            case 1: s.display = UInt8(clamping: r.uintValue)
            case 2: s.position = UInt8(clamping: r.uintValue)
            case 3: s.flex_direction = UInt8(clamping: r.uintValue)
            case 4: s.flex_wrap = UInt8(clamping: r.uintValue)
            case 5: s.justify_content = UInt8(clamping: r.uintValue)
            case 6: s.align_items = UInt8(clamping: r.uintValue)
            case 7: s.align_self = UInt8(clamping: r.uintValue)
            case 8: s.align_content = UInt8(clamping: r.uintValue)
            case 9: s.flex_grow = r.floatValue
            case 10: s.flex_shrink = r.floatValue
            case 11: s.flex_basis = dim(r)
            case 12: s.width = dim(r)
            case 13: s.height = dim(r)
            case 14: s.min_width = dim(r)
            case 15: s.min_height = dim(r)
            case 16: s.max_width = dim(r)
            case 17: s.max_height = dim(r)
            case 18: s.aspect_ratio = r.floatValue
            case 19: s.margin.0 = dim(r)
            case 20: s.margin.1 = dim(r)
            case 21: s.margin.2 = dim(r)
            case 22: s.margin.3 = dim(r)
            case 23: s.padding.0 = dim(r)
            case 24: s.padding.1 = dim(r)
            case 25: s.padding.2 = dim(r)
            case 26: s.padding.3 = dim(r)
            case 27: s.border.0 = r.floatValue
            case 28: s.border.1 = r.floatValue
            case 29: s.border.2 = r.floatValue
            case 30: s.border.3 = r.floatValue
            case 31: s.inset.0 = dim(r)
            case 32: s.inset.1 = dim(r)
            case 33: s.inset.2 = dim(r)
            case 34: s.inset.3 = dim(r)
            case 35: s.row_gap = dim(r)
            case 36: s.column_gap = dim(r)
            case 37: s.overflow = UInt8(clamping: r.uintValue)
            case 38: s.direction = UInt8(clamping: r.uintValue)
            case 39: s.box_sizing = UInt8(clamping: r.uintValue)
            case 40: s.order = r.intValue
            default: break
            }
        }
        return s
    }
}
