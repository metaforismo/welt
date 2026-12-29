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
/// Uses a bounded CTFont+CFDictionary cache, an unconstrained single-line measurement cache
/// (reused across all width constraints where text fits on one line), and falls back to
/// `CTFramesetter` only when multi-line wrapping is needed.
public enum WeltCoreTextMeasurer {
    private struct FontKey: Hashable {
        let sizeQ: Int32
        let weight: Int
        let italic: Bool
        let monospace: Bool
        let scaleQ: Int32
        let boldText: Bool
    }

    private struct CachedFont {
        let ctFont: CTFont
        let plainAttrs: CFDictionary
        let lineHeight: CGFloat
    }

    private struct SingleLineKey: Hashable {
        let text: String
        let fontKey: FontKey
        let spacingQ: Int32
    }

    private struct MeasureKey: Hashable {
        let text: String
        let fontKey: FontKey
        let lineHeightQ: Int32
        let spacingQ: Int32
        let numberOfLines: Int
        let widthQ: Int32
        let widthMode: UInt8
        let heightQ: Int32
        let heightMode: UInt8
    }

    private static let cacheLock = NSLock()
    private static var fontCache: [FontKey: CachedFont] = [:]
    private static var singleLineCache: [SingleLineKey: (width: CGFloat, height: CGFloat)] = [:]
    private static var measureCache: [MeasureKey: WeltSize] = [:]

    private static func cachedFont(for key: FontKey, size: CGFloat, weight: Int, italic: Bool, monospace: Bool, fontScale: CGFloat, boldText: Bool) -> CachedFont {
        if let hit = cacheLock.withLock({ fontCache[key] }) {
            return hit
        }

        let scaledSize = max(1, size * max(0.5, fontScale))
        let effectiveWeight = boldText ? max(weight, 600) : weight

        let ctFont: CTFont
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
        ctFont = font as CTFont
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
        ctFont = font as CTFont
        #endif

        let plainAttrs = [kCTFontAttributeName: ctFont] as CFDictionary
        let lineH = ceil(CTFontGetAscent(ctFont) + CTFontGetDescent(ctFont) + CTFontGetLeading(ctFont))
        let entry = CachedFont(ctFont: ctFont, plainAttrs: plainAttrs, lineHeight: lineH)
        cacheLock.withLock {
            if fontCache.count > 256 {
                fontCache.removeAll(keepingCapacity: true)
            }
            fontCache[key] = entry
        }
        return entry
    }

    public static func makeCTFont(
        size: CGFloat,
        weight: Int,
        italic: Bool,
        monospace: Bool,
        fontScale: CGFloat,
        boldText: Bool
    ) -> CTFont {
        let key = FontKey(
            sizeQ: Int32((size * 10).rounded()),
            weight: weight,
            italic: italic,
            monospace: monospace,
            scaleQ: Int32((fontScale * 100).rounded()),
            boldText: boldText
        )
        return cachedFont(for: key, size: size, weight: weight, italic: italic, monospace: monospace, fontScale: fontScale, boldText: boldText).ctFont
    }

    public static func measure(
        _ input: WeltTextMeasureInput,
        maxWidth: CGFloat,
        widthMode: UInt8,
        maxHeight: CGFloat,
        heightMode: UInt8
    ) -> WeltSize {
        let fontKey = FontKey(
            sizeQ: Int32((input.fontSize * 10).rounded()),
            weight: input.fontWeight,
            italic: input.isItalic,
            monospace: input.isMonospace,
            scaleQ: Int32((input.fontScale * 100).rounded()),
            boldText: input.boldText
        )
        let constraintW: CGFloat = (widthMode == 0 || !maxWidth.isFinite) ? CGFloat.greatestFiniteMagnitude : max(0, maxWidth)
        let constraintH: CGFloat = (heightMode == 0 || !maxHeight.isFinite) ? CGFloat.greatestFiniteMagnitude : max(0, maxHeight)
        let spacingQ = Int32((input.letterSpacing * 10).rounded())

        let fontEntry = cachedFont(
            for: fontKey,
            size: input.fontSize,
            weight: input.fontWeight,
            italic: input.isItalic,
            monospace: input.isMonospace,
            fontScale: input.fontScale,
            boldText: input.boldText
        )

        if input.text.isEmpty {
            let singleH = input.lineHeight.map { ceil($0 * max(0.5, input.fontScale)) } ?? fontEntry.lineHeight
            let outW = widthMode == 1 ? constraintW : 0
            let outH = heightMode == 1 ? constraintH : min(singleH, constraintH)
            return WeltSize(width: Float(outW), height: Float(outH))
        }

        // Fast path: single-line CoreText measurement cached independently of width/height constraints.
        // Whenever the string fits on one line (or numberOfLines == 1), return immediately without CTFramesetter.
        if !input.text.contains("\n") {
            let sKey = SingleLineKey(text: input.text, fontKey: fontKey, spacingQ: spacingQ)
            let measuredSingle: (width: CGFloat, height: CGFloat)?
            if let hit = cacheLock.withLock({ singleLineCache[sKey] }) {
                measuredSingle = hit
            } else {
                let cfAttrs: CFDictionary = input.letterSpacing == 0
                    ? fontEntry.plainAttrs
                    : ([kCTFontAttributeName: fontEntry.ctFont, kCTKernAttributeName: input.letterSpacing] as CFDictionary)
                if let cfAttrStr = CFAttributedStringCreate(nil, input.text as CFString, cfAttrs) {
                    let line = CTLineCreateWithAttributedString(cfAttrStr)
                    var ascent: CGFloat = 0
                    var descent: CGFloat = 0
                    var leading: CGFloat = 0
                    let typographicW = CGFloat(CTLineGetTypographicBounds(line, &ascent, &descent, &leading))
                    let pair = (width: ceil(typographicW), height: ceil(ascent + descent + leading))
                    cacheLock.withLock {
                        if singleLineCache.count >= 8192 { singleLineCache.removeAll(keepingCapacity: true) }
                        singleLineCache[sKey] = pair
                    }
                    measuredSingle = pair
                } else {
                    measuredSingle = nil
                }
            }

            if let pair = measuredSingle, pair.width <= constraintW || input.numberOfLines == 1 {
                let singleH = input.lineHeight.map { ceil($0 * max(0.5, input.fontScale)) } ?? pair.height
                let outW = widthMode == 1 ? constraintW : min(pair.width, constraintW)
                let outH = heightMode == 1 ? constraintH : min(singleH, constraintH)
                return WeltSize(width: Float(outW), height: Float(outH))
            }
        }

        // General multi-line path via CTFramesetter (with bounded cache)
        let mKey = MeasureKey(
            text: input.text,
            fontKey: fontKey,
            lineHeightQ: input.lineHeight.map { Int32(($0 * 10).rounded()) } ?? -1,
            spacingQ: spacingQ,
            numberOfLines: input.numberOfLines,
            widthQ: constraintW.isFinite && constraintW < 100_000 ? Int32((constraintW * 4).rounded()) : -1,
            widthMode: widthMode,
            heightQ: constraintH.isFinite && constraintH < 100_000 ? Int32((constraintH * 4).rounded()) : -1,
            heightMode: heightMode
        )
        if let hit = cacheLock.withLock({ measureCache[mKey] }) {
            return hit
        }

        let ctFont = fontEntry.ctFont
        let text = input.text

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

        let result: WeltSize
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
            result = WeltSize(width: Float(outW), height: Float(outH))
        } else {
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
            result = WeltSize(width: Float(outW), height: Float(outH))
        }
        cacheLock.withLock {
            if measureCache.count >= 4096 { measureCache.removeAll(keepingCapacity: true) }
            measureCache[mKey] = result
        }
        return result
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
        s.flex_direction = isColumnDefault ? 2 : 0
        s.direction = defaultDirection
        for (_, r) in records {
            applyStyleRecord(r, into: &s)
        }
        return s
    }

    /// Zero-allocation style builder directly from table + inline records without allocating a merged dictionary.
    public static func style(
        baseRecords: [WeltStyleRecord]?,
        inlineRecords: [UInt16: WeltStyleRecord],
        defaultDirection: UInt8 = 0,
        isColumnDefault: Bool = true
    ) -> WeltStyle {
        var s = welt_style_default()
        s.flex_direction = isColumnDefault ? 2 : 0
        s.direction = defaultDirection
        if let base = baseRecords {
            for r in base { applyStyleRecord(r, into: &s) }
        }
        if !inlineRecords.isEmpty {
            for (_, r) in inlineRecords { applyStyleRecord(r, into: &s) }
        }
        return s
    }

    @inline(__always)
    private static func applyStyleRecord(_ r: WeltStyleRecord, into s: inout WeltStyle) {
        @inline(__always)
        func dim(_ r: WeltStyleRecord) -> WeltDimension {
            switch r.tag {
            case .px: return WeltDimension(unit: 1, _pad: (0, 0, 0), value: r.floatValue)
            case .percent: return WeltDimension(unit: 2, _pad: (0, 0, 0), value: r.floatValue)
            default: return WeltDimension(unit: 0, _pad: (0, 0, 0), value: 0)
            }
        }
        switch r.propId {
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
}
