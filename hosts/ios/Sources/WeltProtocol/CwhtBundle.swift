import Foundation

/// Cordwain Host Style Tables (`CWHT` v1) binary parser and zero-JS native evaluator
/// matching `cordwain/docs/host-tables.md` byte-for-byte.
public enum WeltCwhtConstants {
    public static let magic: UInt32 = 0x5448_5743 // "CWHT"
    public static let version: UInt32 = 1
    public static let headerSize: Int = 24
    public static let tableHeaderSize: Int = 16
    public static let variantHeaderSize: Int = 20
    public static let themeAny: UInt16 = 0xFFFF
    public static let motionEaseOut: Int16 = Int16.min // -32768 (0x8000)
}

public enum WeltCwhtTableFlag {
    public static let fontScaleMinHeight: UInt16 = 1 << 0
    public static let nativeTransition: UInt16 = 1 << 1
}

public enum WeltCwhtVariantFlag {
    public static let containerQuery: UInt16 = 1 << 0
}

public enum WeltCwhtStateBit {
    public static let hover: UInt16 = 1 << 0
    public static let press: UInt16 = 1 << 1
    public static let focus: UInt16 = 1 << 2
    public static let disabled: UInt16 = 1 << 3
    public static let selected: UInt16 = 1 << 4
    public static let checked: UInt16 = 1 << 5
    public static let open: UInt16 = 1 << 6
    public static let invalid: UInt16 = 1 << 7
    public static let within: UInt16 = 1 << 8
    public static let groupHover: UInt16 = 1 << 9
    public static let peerHover: UInt16 = 1 << 10
    public static let peerFocus: UInt16 = 1 << 11
    public static let peerChecked: UInt16 = 1 << 12
    public static let enter: UInt16 = 1 << 13
}

public enum WeltCwhtEnvBit {
    public static let light: UInt16 = 1 << 0
    public static let dark: UInt16 = 1 << 1
    public static let rtl: UInt16 = 1 << 2
    public static let portrait: UInt16 = 1 << 3
    public static let landscape: UInt16 = 1 << 4
    public static let contrast: UInt16 = 1 << 5
    public static let reduced: UInt16 = 1 << 6
    public static let touch: UInt16 = 1 << 7
    public static let ios: UInt16 = 1 << 8
    public static let android: UInt16 = 1 << 9
}

public struct WeltCwhtTheme: Equatable, Sendable {
    public let themeId: UInt16
    public let scheme: UInt8 // 0 = light, 1 = dark
    public let name: String
}

public struct WeltCwhtVariant: Equatable, Sendable {
    public let stateMask: UInt16
    public let envMask: UInt16
    public let minWidth: UInt16
    public let maxWidth: UInt16
    public let themeId: UInt16
    public let variantFlags: UInt16
    public let rank: UInt32
    public let records: [WeltStyleRecord]
}

public struct WeltCwhtTable: Equatable, Sendable {
    public let tableId: UInt16
    public let flags: UInt16
    public let depsMask: UInt32
    public let motionDurationMs: UInt16
    public let motionBounceQ8: Int16
    public let baseRecords: [WeltStyleRecord]
    public let variants: [WeltCwhtVariant]
}

public struct WeltCwhtEvalResult: Sendable {
    public let records: [UInt16: WeltStyleRecord]
    public let shouldAnimate: Bool
    public let motionDurationMs: UInt16
    public let motionBounceQ8: Int16
}

public final class WeltCwhtBundle: @unchecked Sendable {
    public let themes: [WeltCwhtTheme]
    public let tables: [UInt16: WeltCwhtTable]

    public init(themes: [WeltCwhtTheme], tables: [UInt16: WeltCwhtTable]) {
        self.themes = themes
        self.tables = tables
    }

    public func themeScheme(for themeId: UInt16) -> UInt8 {
        if let t = themes.first(where: { $0.themeId == themeId }) {
            return t.scheme
        }
        return themeId == 1 ? 1 : 0
    }

    /// Evaluates a numbered `CWHT` v1 table natively with zero JavaScript.
    public func evaluate(
        tableId: UInt16,
        themeId: UInt16,
        stateBits: UInt16,
        envBits: UInt16,
        viewportWidth: Double,
        containerWidth: Double,
        fontScale: Double
    ) -> WeltCwhtEvalResult? {
        guard let table = tables[tableId] else { return nil }
        var map: [UInt16: WeltStyleRecord] = [:]
        map.reserveCapacity(table.baseRecords.count + 4)
        for r in table.baseRecords {
            map[r.propId] = r
        }

        for v in table.variants {
            if (stateBits & v.stateMask) != v.stateMask { continue }
            if (envBits & v.envMask) != v.envMask { continue }
            if v.themeId != WeltCwhtConstants.themeAny && v.themeId != themeId { continue }
            let w = (v.variantFlags & WeltCwhtVariantFlag.containerQuery) != 0 ? containerWidth : viewportWidth
            if v.minWidth != 0 && w < Double(v.minWidth) { continue }
            if v.maxWidth != 0 && w >= Double(v.maxWidth) { continue }
            for r in v.records {
                map[r.propId] = r
            }
        }

        if (table.flags & WeltCwhtTableFlag.fontScaleMinHeight) != 0 && fontScale > 1.0 {
            if let mh = map[15], mh.tag == .px {
                let scaled = Float(Double(mh.floatValue) * fontScale)
                if scaled.isFinite {
                    map[15] = WeltStyleRecord(propId: 15, tag: .px, rawBits: scaled.bitPattern)
                }
            }
        }

        let shouldAnimate =
            (table.flags & WeltCwhtTableFlag.nativeTransition) != 0 &&
            (envBits & WeltCwhtEnvBit.reduced) == 0

        return WeltCwhtEvalResult(
            records: map,
            shouldAnimate: shouldAnimate,
            motionDurationMs: table.motionDurationMs,
            motionBounceQ8: table.motionBounceQ8
        )
    }

    public static func decode(_ data: Data) -> Result<WeltCwhtBundle, WeltProtocolError> {
        @inline(__always)
        func u16(_ off: Int) -> UInt16 {
            let i = data.startIndex + off
            return UInt16(data[i]) | (UInt16(data[i + 1]) << 8)
        }
        @inline(__always)
        func u32(_ off: Int) -> UInt32 {
            let i = data.startIndex + off
            return UInt32(data[i])
                | (UInt32(data[i + 1]) << 8)
                | (UInt32(data[i + 2]) << 16)
                | (UInt32(data[i + 3]) << 24)
        }
        func decodeRecords(at start: Int, count: Int, tableIdx: Int) -> Result<[WeltStyleRecord], WeltProtocolError> {
            let byteCount = count * WeltProtocolConstants.styleRecordSize
            guard start + byteCount <= data.count else {
                return .failure(WeltProtocolError(code: "PAYLOAD_OUT_OF_BOUNDS", rowIndex: tableIdx, reason: "Truncated CWHT records"))
            }
            var out: [WeltStyleRecord] = []
            out.reserveCapacity(count)
            for k in 0..<count {
                let off = start + k * 8
                let propId = u16(off)
                let tagRaw = data[data.startIndex + off + 2]
                let flags = data[data.startIndex + off + 3]
                let rawVal = u32(off + 4)
                if propId < 1 || propId > WeltProtocolConstants.stylePropIdMax || flags != 0 {
                    return .failure(WeltProtocolError(code: "INVALID_STYLE_RECORD", rowIndex: tableIdx, reason: "Invalid CWHT style record"))
                }
                guard let tag = WeltStyleValueTag(rawValue: tagRaw) else {
                    return .failure(WeltProtocolError(code: "INVALID_STYLE_RECORD", rowIndex: tableIdx, reason: "Unknown CWHT style tag"))
                }
                switch tag {
                case .auto:
                    if rawVal != 0 {
                        return .failure(WeltProtocolError(code: "INVALID_STYLE_RECORD", rowIndex: tableIdx, reason: "Non-zero auto value"))
                    }
                case .px, .percent, .float:
                    if !Float(bitPattern: rawVal).isFinite {
                        return .failure(WeltProtocolError(code: "INVALID_STYLE_RECORD", rowIndex: tableIdx, reason: "Non-finite float in CWHT"))
                    }
                default:
                    break
                }
                out.append(WeltStyleRecord(propId: propId, tag: tag, rawBits: rawVal))
            }
            return .success(out)
        }

        if data.count < WeltCwhtConstants.headerSize {
            return .failure(WeltProtocolError(code: "BUFFER_TOO_SHORT", rowIndex: -1, reason: "CWHT buffer < 24 bytes"))
        }
        let magic = u32(0)
        if magic != WeltCwhtConstants.magic {
            return .failure(WeltProtocolError(code: "BAD_MAGIC", rowIndex: -1, reason: "Bad CWHT magic"))
        }
        let version = u32(4)
        if version != WeltCwhtConstants.version {
            return .failure(WeltProtocolError(code: "UNSUPPORTED_VERSION", rowIndex: -1, reason: "Unsupported CWHT version \(version)"))
        }
        let flags = u32(8)
        if flags != 0 {
            return .failure(WeltProtocolError(code: "INVALID_FLAGS", rowIndex: -1, reason: "Non-zero CWHT flags"))
        }
        let themeCount = u32(12)
        let tableCount = u32(16)
        let totalBytes = u32(20)
        if themeCount < 2 || themeCount > 4096 || tableCount > 65_535 || Int(totalBytes) != data.count {
            return .failure(WeltProtocolError(code: "INVALID_HEADER", rowIndex: -1, reason: "Invalid CWHT header counts or totalBytes"))
        }

        var cur = WeltCwhtConstants.headerSize
        var themes: [WeltCwhtTheme] = []
        themes.reserveCapacity(Int(themeCount))
        for _ in 0..<Int(themeCount) {
            if cur + 4 > data.count {
                return .failure(WeltProtocolError(code: "PAYLOAD_OUT_OF_BOUNDS", rowIndex: -1, reason: "Truncated CWHT theme"))
            }
            let tid = u16(cur)
            let scheme = data[data.startIndex + cur + 2]
            let nameLen = Int(data[data.startIndex + cur + 3])
            if scheme > 1 {
                return .failure(WeltProtocolError(code: "INVALID_HEADER", rowIndex: -1, reason: "Invalid CWHT scheme"))
            }
            let padded = (4 + nameLen + 3) & ~3
            if cur + padded > data.count {
                return .failure(WeltProtocolError(code: "PAYLOAD_OUT_OF_BOUNDS", rowIndex: -1, reason: "Truncated CWHT theme name"))
            }
            let slice = data[(data.startIndex + cur + 4)..<(data.startIndex + cur + 4 + nameLen)]
            guard let name = String(bytes: slice, encoding: .utf8) else {
                return .failure(WeltProtocolError(code: "INVALID_UTF8", rowIndex: -1, reason: "Invalid UTF-8 in CWHT theme name"))
            }
            themes.append(WeltCwhtTheme(themeId: tid, scheme: scheme, name: name))
            cur += padded
        }

        var tables: [UInt16: WeltCwhtTable] = [:]
        tables.reserveCapacity(Int(tableCount))
        for idx in 0..<Int(tableCount) {
            if cur + WeltCwhtConstants.tableHeaderSize > data.count {
                return .failure(WeltProtocolError(code: "PAYLOAD_OUT_OF_BOUNDS", rowIndex: idx, reason: "Truncated CWHT table header"))
            }
            let tableId = u16(cur)
            let variantCount = Int(u16(cur + 2))
            let baseCount = Int(u16(cur + 4))
            let tFlags = u16(cur + 6)
            let depsMask = u32(cur + 8)
            let motionDurationMs = u16(cur + 12)
            let motionBounceQ8 = Int16(bitPattern: u16(cur + 14))
            cur += WeltCwhtConstants.tableHeaderSize

            if tableId == 0 {
                return .failure(WeltProtocolError(code: "UNKNOWN_STYLE_ID", rowIndex: idx, reason: "CWHT tableId 0 is invalid"))
            }

            let baseRecords: [WeltStyleRecord]
            switch decodeRecords(at: cur, count: baseCount, tableIdx: idx) {
            case .failure(let err): return .failure(err)
            case .success(let recs): baseRecords = recs
            }
            cur += baseCount * 8

            var variants: [WeltCwhtVariant] = []
            variants.reserveCapacity(variantCount)
            for _ in 0..<variantCount {
                if cur + WeltCwhtConstants.variantHeaderSize > data.count {
                    return .failure(WeltProtocolError(code: "PAYLOAD_OUT_OF_BOUNDS", rowIndex: idx, reason: "Truncated CWHT variant header"))
                }
                let stateMask = u16(cur)
                let envMask = u16(cur + 2)
                let minWidth = u16(cur + 4)
                let maxWidth = u16(cur + 6)
                let vThemeId = u16(cur + 8)
                let vFlags = u16(cur + 10)
                let rank = u32(cur + 12)
                let recCount = Int(u16(cur + 16))
                let reserved = u16(cur + 18)
                cur += WeltCwhtConstants.variantHeaderSize
                if reserved != 0 {
                    return .failure(WeltProtocolError(code: "INVALID_FLAGS", rowIndex: idx, reason: "Non-zero CWHT variant reserved"))
                }
                let vRecs: [WeltStyleRecord]
                switch decodeRecords(at: cur, count: recCount, tableIdx: idx) {
                case .failure(let err): return .failure(err)
                case .success(let recs): vRecs = recs
                }
                cur += recCount * 8
                variants.append(WeltCwhtVariant(
                    stateMask: stateMask,
                    envMask: envMask,
                    minWidth: minWidth,
                    maxWidth: maxWidth,
                    themeId: vThemeId,
                    variantFlags: vFlags,
                    rank: rank,
                    records: vRecs
                ))
            }

            tables[tableId] = WeltCwhtTable(
                tableId: tableId,
                flags: tFlags,
                depsMask: depsMask,
                motionDurationMs: motionDurationMs,
                motionBounceQ8: motionBounceQ8,
                baseRecords: baseRecords,
                variants: variants
            )
        }

        if cur != data.count {
            return .failure(WeltProtocolError(code: "INVALID_HEADER", rowIndex: -1, reason: "Trailing bytes in CWHT bundle"))
        }

        return .success(WeltCwhtBundle(themes: themes, tables: tables))
    }
}
