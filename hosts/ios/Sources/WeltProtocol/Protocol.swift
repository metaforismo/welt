import Foundation

public enum WeltProtocolConstants {
    public static let magic: UInt32 = 0x574C5443 // "WLTC"
    public static let version: UInt32 = 1
    public static let headerSize: Int = 32
    public static let rowStride: Int = 32
    public static let styleRecordSize: Int = 8

    public static let maxRows: UInt32 = 65_536
    public static let maxPayloadBytes: UInt32 = 16 * 1024 * 1024
    public static let maxSlots: UInt32 = 1_048_576
    public static let maxGen: UInt32 = 0x001F_FFFF
    public static let maxStyleId: UInt32 = 65_535
    public static let maxPropEntries: Int = 256
    public static let maxStringArrayItems: UInt32 = 10_000

    public static let indexAppend: UInt32 = 0xFFFF_FFFF
    public static let styleIdClear: UInt32 = 0xFFFF_FFFF

    public static let flagReset: UInt32 = 1 << 0
    public static let validHeaderFlags: UInt32 = flagReset
    public static let removeFlagDestroy: UInt32 = 1 << 0
    public static let validRemoveFlags: UInt32 = removeFlagDestroy
    public static let textFlagSelectable: UInt32 = 1 << 0
    public static let validTextFlags: UInt32 = textFlagSelectable
    public static let validEventMaskLo: UInt32 = 0x03FF_FFFF
    public static let stylePropIdMax: UInt16 = 69
}

public enum WeltElementKind: UInt32, Sendable {
    case view = 1
    case text = 2
    case image = 3
    case scroll = 4
    case list = 5
    case textField = 6
    case textArea = 7
    case pressable = 8
    case `switch` = 9
    case slider = 10
    case button = 11
    case picker = 12
    case datePicker = 13
    case alert = 14
    case sheet = 15
    case navStack = 16
    case navScreen = 17
    case tabBar = 18
    case tabItem = 19
    case rawText = 20
    case swiftView = 21
    case canvas = 22
    case webView = 23
    case map = 24
    case video = 25
    case segmentedControl = 26
    case stepper = 27
    case menu = 28
    case contextMenu = 29
    case toolbar = 30
    case searchField = 31
    case progressView = 32
    case colorPicker = 33
    case shareLink = 34
    case gauge = 35
    case icon = 36
}

public enum WeltStyleValueTag: UInt8, Sendable {
    case auto = 0
    case px = 1
    case percent = 2
    case `enum` = 3
    case colorRgba32 = 4
    case float = 5
    case int = 6
    case semanticColor = 7
}

public struct WeltStyleRecord: Equatable, Sendable {
    public let propId: UInt16
    public let tag: WeltStyleValueTag
    public let rawBits: UInt32

    public var floatValue: Float { Float(bitPattern: rawBits) }
    public var intValue: Int32 { Int32(bitPattern: rawBits) }
    public var uintValue: UInt32 { rawBits }

    public init(propId: UInt16, tag: WeltStyleValueTag, rawBits: UInt32) {
        self.propId = propId
        self.tag = tag
        self.rawBits = rawBits
    }
}

public enum WeltPropValue: Equatable, Sendable {
    case null
    case bool(Bool)
    case int32(Int32)
    case float64(Double)
    case string(String)
    case stringArray([String])
    case json(String) // Validated UTF-8 JSON string
}

public struct WeltProtocolError: Error, Equatable, Sendable {
    public let code: String
    public let rowIndex: Int
    public let reason: String

    public init(code: String, rowIndex: Int, reason: String) {
        self.code = code
        self.rowIndex = rowIndex
        self.reason = reason
    }
}

public struct WeltCommitHeader: Equatable, Sendable {
    public let magic: UInt32
    public let version: UInt32
    public let commitSeq: UInt32
    public let flags: UInt32
    public let rowCount: UInt32
    public let rowStride: UInt32
    public let payloadOffset: UInt32
    public let payloadLength: UInt32
}

public enum WeltDecodedOp: Sendable {
    case create(slot: UInt32, gen: UInt32, kind: WeltElementKind, styleId: UInt32, props: [String: WeltPropValue])
    case updateProps(slot: UInt32, gen: UInt32, styleIdAction: UInt32, props: [String: WeltPropValue])
    case insert(slot: UInt32, gen: UInt32, parentSlot: UInt32, parentGen: UInt32, index: UInt32)
    case remove(slot: UInt32, gen: UInt32, destroy: Bool)
    case move(slot: UInt32, gen: UInt32, parentSlot: UInt32, parentGen: UInt32, newIndex: UInt32)
    case text(slot: UInt32, gen: UInt32, selectable: Bool, text: String)
    case defineStyleTable(styleId: UInt32, records: [WeltStyleRecord])
    case setNodeStyle(slot: UInt32, gen: UInt32, baseStyleId: UInt32, patch: Bool, records: [WeltStyleRecord])
    case eventReg(slot: UInt32, gen: UInt32, eventMaskLo: UInt32, eventMaskHi: UInt32)
}

public struct WeltDecodedCommit: Sendable {
    public let header: WeltCommitHeader
    public let ops: [WeltDecodedOp]
}

@inline(__always)
private func readUInt16LE(_ raw: UnsafeRawBufferPointer, _ offset: Int) -> UInt16 {
    UInt16(littleEndian: raw.loadUnaligned(fromByteOffset: offset, as: UInt16.self))
}

@inline(__always)
private func readUInt32LE(_ raw: UnsafeRawBufferPointer, _ offset: Int) -> UInt32 {
    UInt32(littleEndian: raw.loadUnaligned(fromByteOffset: offset, as: UInt32.self))
}

@inline(__always)
private func readUInt64LE(_ raw: UnsafeRawBufferPointer, _ offset: Int) -> UInt64 {
    UInt64(littleEndian: raw.loadUnaligned(fromByteOffset: offset, as: UInt64.self))
}

@inline(__always)
private func decodeStrictUTF8(_ raw: UnsafeRawBufferPointer, _ offset: Int, _ count: Int) -> String? {
    if count == 0 { return "" }
    let sub = UnsafeRawBufferPointer(rebasing: raw[offset..<(offset + count)])
    return String(bytes: sub, encoding: .utf8)
}

private func isValidAllocatedHandle(_ slot: UInt32, _ gen: UInt32) -> Bool {
    slot >= 1 && slot <= WeltProtocolConstants.maxSlots && gen >= 1 && gen <= WeltProtocolConstants.maxGen
}

private func isRootHandle(_ slot: UInt32, _ gen: UInt32) -> Bool {
    slot == 0 && gen == 0
}

private func decodeStyleRecords(_ raw: UnsafeRawBufferPointer, base: Int, count bytesLen: Int, rowIndex: Int) -> Result<[WeltStyleRecord], WeltProtocolError> {
    if bytesLen % WeltProtocolConstants.styleRecordSize != 0 {
        return .failure(WeltProtocolError(
            code: "INVALID_STYLE_RECORD",
            rowIndex: rowIndex,
            reason: "Style payload length \(bytesLen) is not a multiple of 8"
        ))
    }
    let count = bytesLen / WeltProtocolConstants.styleRecordSize
    var records: [WeltStyleRecord] = []
    records.reserveCapacity(count)

    for i in 0..<count {
        let off = base + i * WeltProtocolConstants.styleRecordSize
        let propId = readUInt16LE(raw, off)
        let tagRaw = raw[off + 2]
        let flags = raw[off + 3]
        let rawVal = readUInt32LE(raw, off + 4)

        if propId < 1 || propId > WeltProtocolConstants.stylePropIdMax {
            return .failure(WeltProtocolError(
                code: "INVALID_STYLE_RECORD",
                rowIndex: rowIndex,
                reason: "Unknown style propId \(propId)"
            ))
        }
        if flags != 0 {
            return .failure(WeltProtocolError(
                code: "INVALID_STYLE_RECORD",
                rowIndex: rowIndex,
                reason: "Non-zero style record flags \(flags)"
            ))
        }
        guard let tag = WeltStyleValueTag(rawValue: tagRaw) else {
            return .failure(WeltProtocolError(
                code: "INVALID_STYLE_RECORD",
                rowIndex: rowIndex,
                reason: "Unknown style value tag \(tagRaw)"
            ))
        }
        switch tag {
        case .auto:
            if rawVal != 0 {
                return .failure(WeltProtocolError(
                    code: "INVALID_STYLE_RECORD",
                    rowIndex: rowIndex,
                    reason: "Auto style record must have value 0"
                ))
            }
        case .px, .percent, .float:
            let f = Float(bitPattern: rawVal)
            if !f.isFinite {
                return .failure(WeltProtocolError(
                    code: "INVALID_STYLE_RECORD",
                    rowIndex: rowIndex,
                    reason: "Non-finite float value in style record"
                ))
            }
        case .enum, .colorRgba32, .int, .semanticColor:
            break
        }
        records.append(WeltStyleRecord(propId: propId, tag: tag, rawBits: rawVal))
    }
    return .success(records)
}

private func decodeProps(_ raw: UnsafeRawBufferPointer, base: Int, count bytesLen: Int, rowIndex: Int) -> Result<[String: WeltPropValue], WeltProtocolError> {
    if bytesLen == 0 {
        return .success([:])
    }
    if bytesLen < 4 {
        return .failure(WeltProtocolError(
            code: "INVALID_PROP_PAYLOAD",
            rowIndex: rowIndex,
            reason: "Prop payload too short (\(bytesLen) bytes)"
        ))
    }
    let entryCount = Int(readUInt16LE(raw, base))
    let reserved = readUInt16LE(raw, base + 2)
    if reserved != 0 || entryCount > WeltProtocolConstants.maxPropEntries {
        return .failure(WeltProtocolError(
            code: "INVALID_PROP_PAYLOAD",
            rowIndex: rowIndex,
            reason: "Invalid prop header (count=\(entryCount), reserved=\(reserved))"
        ))
    }

    var cur = 4
    var out: [String: WeltPropValue] = [:]
    out.reserveCapacity(entryCount)

    for i in 0..<entryCount {
        if cur + 4 > bytesLen {
            return .failure(WeltProtocolError(
                code: "INVALID_PROP_PAYLOAD",
                rowIndex: rowIndex,
                reason: "Truncated prop entry header \(i)"
            ))
        }
        let keyLen = Int(readUInt16LE(raw, base + cur))
        let valTag = raw[base + cur + 2]
        let entryRes = raw[base + cur + 3]
        cur += 4

        if entryRes != 0 || keyLen == 0 || keyLen > 128 || cur + keyLen > bytesLen {
            return .failure(WeltProtocolError(
                code: "INVALID_PROP_PAYLOAD",
                rowIndex: rowIndex,
                reason: "Invalid prop key header at entry \(i)"
            ))
        }
        guard let key = decodeStrictUTF8(raw, base + cur, keyLen) else {
            return .failure(WeltProtocolError(
                code: "INVALID_UTF8",
                rowIndex: rowIndex,
                reason: "Invalid UTF-8 in prop key at entry \(i)"
            ))
        }
        cur += keyLen
        if key == "__proto__" || key == "constructor" || key == "prototype" {
            return .failure(WeltProtocolError(
                code: "INVALID_PROP_PAYLOAD",
                rowIndex: rowIndex,
                reason: "Forbidden prop key \(key)"
            ))
        }

        switch valTag {
        case 0: // Null
            out[key] = .null
        case 1: // Bool
            if cur + 1 > bytesLen {
                return .failure(WeltProtocolError(code: "INVALID_PROP_PAYLOAD", rowIndex: rowIndex, reason: "Truncated bool prop"))
            }
            let b = raw[base + cur]
            cur += 1
            if b != 0 && b != 1 {
                return .failure(WeltProtocolError(code: "INVALID_PROP_PAYLOAD", rowIndex: rowIndex, reason: "Invalid bool byte \(b)"))
            }
            out[key] = .bool(b == 1)
        case 2: // Int32
            if cur + 4 > bytesLen {
                return .failure(WeltProtocolError(code: "INVALID_PROP_PAYLOAD", rowIndex: rowIndex, reason: "Truncated int32 prop"))
            }
            out[key] = .int32(Int32(bitPattern: readUInt32LE(raw, base + cur)))
            cur += 4
        case 3: // Float64
            if cur + 8 > bytesLen {
                return .failure(WeltProtocolError(code: "INVALID_PROP_PAYLOAD", rowIndex: rowIndex, reason: "Truncated float64 prop"))
            }
            let d = Double(bitPattern: readUInt64LE(raw, base + cur))
            cur += 8
            if !d.isFinite {
                return .failure(WeltProtocolError(code: "INVALID_PROP_PAYLOAD", rowIndex: rowIndex, reason: "Non-finite float64 prop"))
            }
            out[key] = .float64(d)
        case 4: // String
            if cur + 4 > bytesLen {
                return .failure(WeltProtocolError(code: "INVALID_PROP_PAYLOAD", rowIndex: rowIndex, reason: "Truncated string length"))
            }
            let len = Int(readUInt32LE(raw, base + cur))
            cur += 4
            if len < 0 || cur + len > bytesLen {
                return .failure(WeltProtocolError(code: "INVALID_PROP_PAYLOAD", rowIndex: rowIndex, reason: "Truncated string body"))
            }
            guard let s = decodeStrictUTF8(raw, base + cur, len) else {
                return .failure(WeltProtocolError(code: "INVALID_UTF8", rowIndex: rowIndex, reason: "Invalid UTF-8 in string prop"))
            }
            cur += len
            out[key] = .string(s)
        case 5: // StringArray
            if cur + 4 > bytesLen {
                return .failure(WeltProtocolError(code: "INVALID_PROP_PAYLOAD", rowIndex: rowIndex, reason: "Truncated string array count"))
            }
            let count = readUInt32LE(raw, base + cur)
            cur += 4
            if count > WeltProtocolConstants.maxStringArrayItems {
                return .failure(WeltProtocolError(code: "INVALID_PROP_PAYLOAD", rowIndex: rowIndex, reason: "String array too large"))
            }
            var items: [String] = []
            items.reserveCapacity(Int(count))
            for _ in 0..<Int(count) {
                if cur + 4 > bytesLen {
                    return .failure(WeltProtocolError(code: "INVALID_PROP_PAYLOAD", rowIndex: rowIndex, reason: "Truncated string array item len"))
                }
                let len = Int(readUInt32LE(raw, base + cur))
                cur += 4
                if len < 0 || cur + len > bytesLen {
                    return .failure(WeltProtocolError(code: "INVALID_PROP_PAYLOAD", rowIndex: rowIndex, reason: "Truncated string array item body"))
                }
                guard let s = decodeStrictUTF8(raw, base + cur, len) else {
                    return .failure(WeltProtocolError(code: "INVALID_UTF8", rowIndex: rowIndex, reason: "Invalid UTF-8 in string array"))
                }
                cur += len
                items.append(s)
            }
            out[key] = .stringArray(items)
        case 6: // Json
            if cur + 4 > bytesLen {
                return .failure(WeltProtocolError(code: "INVALID_PROP_PAYLOAD", rowIndex: rowIndex, reason: "Truncated json length"))
            }
            let len = Int(readUInt32LE(raw, base + cur))
            cur += 4
            if len < 0 || cur + len > bytesLen {
                return .failure(WeltProtocolError(code: "INVALID_PROP_PAYLOAD", rowIndex: rowIndex, reason: "Truncated json body"))
            }
            guard let s = decodeStrictUTF8(raw, base + cur, len) else {
                return .failure(WeltProtocolError(code: "INVALID_UTF8", rowIndex: rowIndex, reason: "Invalid UTF-8 in json prop"))
            }
            let jsonData = Data(UnsafeRawBufferPointer(rebasing: raw[(base + cur)..<(base + cur + len)]))
            cur += len
            if (try? JSONSerialization.jsonObject(with: jsonData, options: [.fragmentsAllowed])) == nil {
                return .failure(WeltProtocolError(code: "INVALID_PROP_PAYLOAD", rowIndex: rowIndex, reason: "Invalid JSON in prop \(key)"))
            }
            out[key] = .json(s)
        default:
            return .failure(WeltProtocolError(code: "INVALID_PROP_PAYLOAD", rowIndex: rowIndex, reason: "Unknown prop value tag \(valTag)"))
        }
    }

    if cur != bytesLen {
        return .failure(WeltProtocolError(
            code: "INVALID_PROP_PAYLOAD",
            rowIndex: rowIndex,
            reason: "Trailing \(bytesLen - cur) bytes in prop payload"
        ))
    }
    return .success(out)
}

public func decodeWeltCommit(_ data: Data) -> Result<WeltDecodedCommit, WeltProtocolError> {
    if data.count < WeltProtocolConstants.headerSize {
        return .failure(WeltProtocolError(
            code: "BUFFER_TOO_SHORT",
            rowIndex: -1,
            reason: "Buffer length \(data.count) < 32"
        ))
    }
    return data.withUnsafeBytes { raw in
        let magic = readUInt32LE(raw, 0)
        if magic != WeltProtocolConstants.magic {
            return .failure(WeltProtocolError(code: "BAD_MAGIC", rowIndex: -1, reason: "Bad magic 0x\(String(magic, radix: 16))"))
        }
        let version = readUInt32LE(raw, 4)
        if version != WeltProtocolConstants.version {
            return .failure(WeltProtocolError(code: "UNSUPPORTED_VERSION", rowIndex: -1, reason: "Unsupported version \(version)"))
        }
        let commitSeq = readUInt32LE(raw, 8)
        let flags = readUInt32LE(raw, 12)
        let rowCount = readUInt32LE(raw, 16)
        let rowStride = readUInt32LE(raw, 20)
        let payloadOffset = readUInt32LE(raw, 24)
        let payloadLength = readUInt32LE(raw, 28)

        if commitSeq == 0 {
            return .failure(WeltProtocolError(code: "NON_MONOTONIC_SEQ", rowIndex: -1, reason: "commitSeq must be >= 1"))
        }
        if (flags & ~WeltProtocolConstants.validHeaderFlags) != 0 {
            return .failure(WeltProtocolError(code: "INVALID_FLAGS", rowIndex: -1, reason: "Unknown header flags"))
        }
        if rowStride != UInt32(WeltProtocolConstants.rowStride) {
            return .failure(WeltProtocolError(code: "INVALID_HEADER", rowIndex: -1, reason: "Invalid rowStride \(rowStride)"))
        }
        if rowCount > WeltProtocolConstants.maxRows {
            return .failure(WeltProtocolError(code: "INVALID_HEADER", rowIndex: -1, reason: "rowCount \(rowCount) exceeds limit"))
        }
        let expectedPayloadOffset = UInt64(WeltProtocolConstants.headerSize) + UInt64(rowCount) * UInt64(WeltProtocolConstants.rowStride)
        if UInt64(payloadOffset) != expectedPayloadOffset {
            return .failure(WeltProtocolError(code: "INVALID_HEADER", rowIndex: -1, reason: "payloadOffset mismatch"))
        }
        if payloadLength > WeltProtocolConstants.maxPayloadBytes {
            return .failure(WeltProtocolError(code: "INVALID_HEADER", rowIndex: -1, reason: "payloadLength exceeds limit"))
        }
        if UInt64(payloadOffset) + UInt64(payloadLength) != UInt64(raw.count) {
            return .failure(WeltProtocolError(code: "INVALID_HEADER", rowIndex: -1, reason: "Buffer length mismatch"))
        }

        var ops: [WeltDecodedOp] = []
        ops.reserveCapacity(Int(rowCount))
        let payloadBase = Int(payloadOffset)

        for i in 0..<Int(rowCount) {
            let off = WeltProtocolConstants.headerSize + i * WeltProtocolConstants.rowStride
            let opcode = readUInt32LE(raw, off)
            let targetSlot = readUInt32LE(raw, off + 4)
            let targetGen = readUInt32LE(raw, off + 8)
            let argA = readUInt32LE(raw, off + 12)
            let argB = readUInt32LE(raw, off + 16)
            let argC = readUInt32LE(raw, off + 20)
            let pOff = readUInt32LE(raw, off + 24)
            let pLen = readUInt32LE(raw, off + 28)

            if pLen == 0 && pOff != 0 {
                return .failure(WeltProtocolError(code: "PAYLOAD_OUT_OF_BOUNDS", rowIndex: i, reason: "Non-zero payloadOff with zero payloadLen"))
            }
            if pOff > payloadLength || pLen > payloadLength - pOff {
                return .failure(WeltProtocolError(code: "PAYLOAD_OUT_OF_BOUNDS", rowIndex: i, reason: "Payload out of bounds"))
            }

            let pStart = payloadBase + Int(pOff)
            let pCount = Int(pLen)

            switch opcode {
            case 1: // CREATE
                if !isValidAllocatedHandle(targetSlot, targetGen) {
                    return .failure(WeltProtocolError(code: "INVALID_HANDLE", rowIndex: i, reason: "Invalid CREATE handle"))
                }
                guard let kind = WeltElementKind(rawValue: argA) else {
                    return .failure(WeltProtocolError(code: "UNKNOWN_ELEMENT_KIND", rowIndex: i, reason: "Unknown element kind \(argA)"))
                }
                if argB > WeltProtocolConstants.maxStyleId || argC != 0 {
                    return .failure(WeltProtocolError(code: "UNKNOWN_STYLE_ID", rowIndex: i, reason: "Invalid CREATE styleId"))
                }
                switch decodeProps(raw, base: pStart, count: pCount, rowIndex: i) {
                case .failure(let err): return .failure(err)
                case .success(let props):
                    ops.append(.create(slot: targetSlot, gen: targetGen, kind: kind, styleId: argB, props: props))
                }
            case 2: // UPDATE_PROPS
                if !isValidAllocatedHandle(targetSlot, targetGen) {
                    return .failure(WeltProtocolError(code: "INVALID_HANDLE", rowIndex: i, reason: "Invalid UPDATE_PROPS handle"))
                }
                if argA != 0 || argC != 0 {
                    return .failure(WeltProtocolError(code: "INVALID_PROP_PAYLOAD", rowIndex: i, reason: "Invalid UPDATE_PROPS args"))
                }
                if argB != 0 && argB != WeltProtocolConstants.styleIdClear && argB > WeltProtocolConstants.maxStyleId {
                    return .failure(WeltProtocolError(code: "UNKNOWN_STYLE_ID", rowIndex: i, reason: "Invalid styleIdAction"))
                }
                switch decodeProps(raw, base: pStart, count: pCount, rowIndex: i) {
                case .failure(let err): return .failure(err)
                case .success(let props):
                    ops.append(.updateProps(slot: targetSlot, gen: targetGen, styleIdAction: argB, props: props))
                }
            case 3: // INSERT
                if pLen != 0 {
                    return .failure(WeltProtocolError(code: "PAYLOAD_OUT_OF_BOUNDS", rowIndex: i, reason: "INSERT cannot have payload"))
                }
                if !isValidAllocatedHandle(targetSlot, targetGen) {
                    return .failure(WeltProtocolError(code: "INVALID_HANDLE", rowIndex: i, reason: "Invalid INSERT child handle"))
                }
                if !(isRootHandle(argA, argB) || isValidAllocatedHandle(argA, argB)) {
                    return .failure(WeltProtocolError(code: "INVALID_HANDLE", rowIndex: i, reason: "Invalid INSERT parent handle"))
                }
                ops.append(.insert(slot: targetSlot, gen: targetGen, parentSlot: argA, parentGen: argB, index: argC))
            case 4: // REMOVE
                if pLen != 0 {
                    return .failure(WeltProtocolError(code: "PAYLOAD_OUT_OF_BOUNDS", rowIndex: i, reason: "REMOVE cannot have payload"))
                }
                if !isValidAllocatedHandle(targetSlot, targetGen) {
                    return .failure(WeltProtocolError(code: "INVALID_HANDLE", rowIndex: i, reason: "Invalid REMOVE handle"))
                }
                if (argA & ~WeltProtocolConstants.validRemoveFlags) != 0 || argB != 0 || argC != 0 {
                    return .failure(WeltProtocolError(code: "INVALID_FLAGS", rowIndex: i, reason: "Invalid REMOVE flags"))
                }
                ops.append(.remove(slot: targetSlot, gen: targetGen, destroy: (argA & WeltProtocolConstants.removeFlagDestroy) != 0))
            case 5: // MOVE
                if pLen != 0 {
                    return .failure(WeltProtocolError(code: "PAYLOAD_OUT_OF_BOUNDS", rowIndex: i, reason: "MOVE cannot have payload"))
                }
                if !isValidAllocatedHandle(targetSlot, targetGen) {
                    return .failure(WeltProtocolError(code: "INVALID_HANDLE", rowIndex: i, reason: "Invalid MOVE child handle"))
                }
                if !(isRootHandle(argA, argB) || isValidAllocatedHandle(argA, argB)) {
                    return .failure(WeltProtocolError(code: "INVALID_HANDLE", rowIndex: i, reason: "Invalid MOVE parent handle"))
                }
                ops.append(.move(slot: targetSlot, gen: targetGen, parentSlot: argA, parentGen: argB, newIndex: argC))
            case 6: // TEXT
                if !isValidAllocatedHandle(targetSlot, targetGen) {
                    return .failure(WeltProtocolError(code: "INVALID_HANDLE", rowIndex: i, reason: "Invalid TEXT handle"))
                }
                if (argA & ~WeltProtocolConstants.validTextFlags) != 0 || argB != 0 || argC != 0 {
                    return .failure(WeltProtocolError(code: "INVALID_FLAGS", rowIndex: i, reason: "Invalid TEXT flags"))
                }
                guard let text = decodeStrictUTF8(raw, pStart, pCount) else {
                    return .failure(WeltProtocolError(code: "INVALID_UTF8", rowIndex: i, reason: "Invalid UTF-8 in TEXT payload"))
                }
                ops.append(.text(slot: targetSlot, gen: targetGen, selectable: (argA & WeltProtocolConstants.textFlagSelectable) != 0, text: text))
            case 7: // STYLE_TABLE
                if argC != 0 {
                    return .failure(WeltProtocolError(code: "INVALID_STYLE_RECORD", rowIndex: i, reason: "Non-zero argC on STYLE_TABLE"))
                }
                switch decodeStyleRecords(raw, base: pStart, count: pCount, rowIndex: i) {
                case .failure(let err): return .failure(err)
                case .success(let records):
                    if targetSlot == 0 && targetGen == 0 {
                        if argA < 1 || argA > WeltProtocolConstants.maxStyleId || argB != 0 {
                            return .failure(WeltProtocolError(code: "UNKNOWN_STYLE_ID", rowIndex: i, reason: "Invalid style table id"))
                        }
                        ops.append(.defineStyleTable(styleId: argA, records: records))
                    } else {
                        if !isValidAllocatedHandle(targetSlot, targetGen) {
                            return .failure(WeltProtocolError(code: "INVALID_HANDLE", rowIndex: i, reason: "Invalid STYLE_TABLE target handle"))
                        }
                        if argA != 0 && argA != WeltProtocolConstants.styleIdClear && argA > WeltProtocolConstants.maxStyleId {
                            return .failure(WeltProtocolError(code: "UNKNOWN_STYLE_ID", rowIndex: i, reason: "Invalid baseStyleId"))
                        }
                        if argB != 0 && argB != 1 {
                            return .failure(WeltProtocolError(code: "INVALID_FLAGS", rowIndex: i, reason: "Invalid node style mode"))
                        }
                        ops.append(.setNodeStyle(slot: targetSlot, gen: targetGen, baseStyleId: argA, patch: argB == 1, records: records))
                    }
                }
            case 8: // EVENT_REG
                if pLen != 0 {
                    return .failure(WeltProtocolError(code: "PAYLOAD_OUT_OF_BOUNDS", rowIndex: i, reason: "EVENT_REG cannot have payload"))
                }
                if !isValidAllocatedHandle(targetSlot, targetGen) {
                    return .failure(WeltProtocolError(code: "INVALID_HANDLE", rowIndex: i, reason: "Invalid EVENT_REG handle"))
                }
                if (argA & ~WeltProtocolConstants.validEventMaskLo) != 0 || argB != 0 || argC != 0 {
                    return .failure(WeltProtocolError(code: "INVALID_EVENT_MASK", rowIndex: i, reason: "Invalid event mask"))
                }
                ops.append(.eventReg(slot: targetSlot, gen: targetGen, eventMaskLo: argA, eventMaskHi: argB))
            default:
                return .failure(WeltProtocolError(code: "UNKNOWN_OPCODE", rowIndex: i, reason: "Unknown opcode \(opcode)"))
            }
        }

        let header = WeltCommitHeader(
            magic: magic,
            version: version,
            commitSeq: commitSeq,
            flags: flags,
            rowCount: rowCount,
            rowStride: rowStride,
            payloadOffset: payloadOffset,
            payloadLength: payloadLength
        )
        return .success(WeltDecodedCommit(header: header, ops: ops))
    }
}

public enum WeltPropFlag {
    public static let motionOrGesture: UInt8 = 1 << 0
    public static let glassEffect: UInt8 = 1 << 1
    public static let extraAccessibility: UInt8 = 1 << 2
    public static let testID: UInt8 = 1 << 3
}

public final class WeltLiveNode {
    public let slot: UInt32
    public let gen: UInt32
    public let kind: WeltElementKind
    public var parentSlot: UInt32?
    public var children: [UInt32] = []
    public var styleId: UInt32
    public var inlineStyles: [UInt16: WeltStyleRecord] = [:]
    public var props: [String: WeltPropValue]
    public var propFlags: UInt8 = 0
    public var text: String = ""
    public var selectable: Bool = false
    public var eventMaskLo: UInt32 = 0

    public init(slot: UInt32, gen: UInt32, kind: WeltElementKind, styleId: UInt32, props: [String: WeltPropValue]) {
        self.slot = slot
        self.gen = gen
        self.kind = kind
        self.styleId = styleId
        if props.isEmpty {
            self.props = [:]
        } else {
            var clean: [String: WeltPropValue] = [:]
            clean.reserveCapacity(props.count)
            for (k, v) in props where v != .null {
                clean[k] = v
            }
            self.props = clean
            self.recomputePropFlags()
        }
    }

    public func recomputePropFlags() {
        var f: UInt8 = 0
        for k in props.keys {
            switch k {
            case "testID":
                f |= WeltPropFlag.testID
            case "glassEffect":
                f |= WeltPropFlag.glassEffect
            case "enter", "exit", "layoutTransition", "motion", "sharedElementId",
                 "scrollLink", "gestureLink", "draggable", "droppable", "cwhtTableId",
                 "dragPayload", "longPressMinDuration":
                f |= WeltPropFlag.motionOrGesture
            case "accessibilityLabel", "accessibilityHint", "accessibilityValue",
                 "accessibilityHidden", "accessibilityRole", "role",
                 "selected", "disabled", "accessibilityActions":
                f |= WeltPropFlag.extraAccessibility
            default:
                break
            }
        }
        propFlags = f
    }
}

private struct StagedNode {
    let slot: UInt32
    let gen: UInt32
    let kind: WeltElementKind
    var parentSlot: UInt32?
    var children: [UInt32]
    var styleId: UInt32
}

/// Transactional commit checker and live node store matching `packages/protocol` identically.
public final class WeltProtocolState {
    public private(set) var lastCommitSeq: UInt32 = 0
    public private(set) var rootChildren: [UInt32] = []
    public private(set) var nodes: [UInt32: WeltLiveNode] = [:]
    public private(set) var retiredGen: [UInt32: UInt32] = [:]
    public private(set) var styleTable: [UInt32: [WeltStyleRecord]] = [:]

    public init() {}

    public func applyBuffer(_ data: Data) -> Result<WeltDecodedCommit, WeltProtocolError> {
        switch decodeWeltCommit(data) {
        case .failure(let err):
            return .failure(err)
        case .success(let commit):
            return applyDecoded(commit)
        }
    }

    public func applyDecoded(_ commit: WeltDecodedCommit) -> Result<WeltDecodedCommit, WeltProtocolError> {
        let isReset = (commit.header.flags & WeltProtocolConstants.flagReset) != 0
        if !isReset && commit.header.commitSeq <= lastCommitSeq {
            return .failure(WeltProtocolError(
                code: "NON_MONOTONIC_SEQ",
                rowIndex: -1,
                reason: "commitSeq \(commit.header.commitSeq) <= lastCommitSeq \(lastCommitSeq)"
            ))
        }

        var stagedRoot = isReset ? [] : rootChildren
        var stagedNodes: [UInt32: StagedNode] = [:]
        var stagedDeleted = Set<UInt32>()
        var stagedRetired: [UInt32: UInt32] = [:]
        var stagedStyleIds = isReset ? Set<UInt32>() : Set(styleTable.keys)
        stagedNodes.reserveCapacity(min(commit.ops.count, 4096))

        @inline(__always)
        func fetchStaged(_ slot: UInt32) -> StagedNode? {
            if let s = stagedNodes[slot] { return s }
            if isReset || stagedDeleted.contains(slot) { return nil }
            guard let live = nodes[slot] else { return nil }
            let copy = StagedNode(
                slot: live.slot,
                gen: live.gen,
                kind: live.kind,
                parentSlot: live.parentSlot,
                children: live.children,
                styleId: live.styleId
            )
            stagedNodes[slot] = copy
            return copy
        }

        @inline(__always)
        func currentRetiredGen(_ slot: UInt32) -> UInt32 {
            if let r = stagedRetired[slot] { return r }
            return isReset ? 0 : (retiredGen[slot] ?? 0)
        }

        @inline(__always)
        func isLive(_ slot: UInt32, _ gen: UInt32) -> Bool {
            if let s = stagedNodes[slot] { return s.gen == gen }
            if isReset || stagedDeleted.contains(slot) { return false }
            return nodes[slot]?.gen == gen
        }

        func wouldCreateCycle(childSlot: UInt32, parentSlot: UInt32) -> Bool {
            var cur: UInt32? = parentSlot
            while let c = cur, c != 0 {
                if c == childSlot { return true }
                if let s = stagedNodes[c] {
                    cur = s.parentSlot
                } else if isReset || stagedDeleted.contains(c) {
                    cur = nil
                } else {
                    cur = nodes[c]?.parentSlot
                }
            }
            return false
        }

        func destroySubtree(_ rootSlot: UInt32) {
            var stack: [UInt32] = [rootSlot]
            while let cur = stack.popLast() {
                guard let node = fetchStaged(cur) else { continue }
                stagedNodes.removeValue(forKey: cur)
                stagedDeleted.insert(cur)
                stack.append(contentsOf: node.children)
                let prev = currentRetiredGen(cur)
                if node.gen > prev {
                    stagedRetired[cur] = node.gen
                }
            }
        }

        // Phase 1: Whole-commit validation on lazy copy-on-write staging overlay
        for (i, op) in commit.ops.enumerated() {
            switch op {
            case .create(let slot, let gen, let kind, let styleId, _):
                if fetchStaged(slot) != nil {
                    return .failure(WeltProtocolError(code: "SLOT_ALREADY_ALIVE", rowIndex: i, reason: "Slot \(slot) already alive"))
                }
                let prevGen = currentRetiredGen(slot)
                if gen <= prevGen {
                    return .failure(WeltProtocolError(code: "NON_MONOTONIC_GEN", rowIndex: i, reason: "Slot \(slot) gen \(gen) <= \(prevGen)"))
                }
                if styleId != 0 && !stagedStyleIds.contains(styleId) {
                    return .failure(WeltProtocolError(code: "UNKNOWN_STYLE_ID", rowIndex: i, reason: "Unknown styleId \(styleId)"))
                }
                stagedDeleted.remove(slot)
                stagedNodes[slot] = StagedNode(slot: slot, gen: gen, kind: kind, parentSlot: nil, children: [], styleId: styleId)

            case .updateProps(let slot, let gen, let styleIdAction, _):
                guard var n = fetchStaged(slot), n.gen == gen else {
                    return .failure(WeltProtocolError(code: "STALE_HANDLE", rowIndex: i, reason: "Stale handle on UPDATE_PROPS"))
                }
                if styleIdAction != 0 && styleIdAction != WeltProtocolConstants.styleIdClear && !stagedStyleIds.contains(styleIdAction) {
                    return .failure(WeltProtocolError(code: "UNKNOWN_STYLE_ID", rowIndex: i, reason: "Unknown styleId \(styleIdAction)"))
                }
                if styleIdAction == WeltProtocolConstants.styleIdClear {
                    n.styleId = 0
                } else if styleIdAction != 0 {
                    n.styleId = styleIdAction
                }
                stagedNodes[slot] = n

            case .insert(let slot, let gen, let parentSlot, let parentGen, let index):
                guard var child = fetchStaged(slot), child.gen == gen else {
                    return .failure(WeltProtocolError(code: "STALE_HANDLE", rowIndex: i, reason: "Stale child on INSERT"))
                }
                if child.parentSlot != nil {
                    return .failure(WeltProtocolError(code: "ALREADY_ATTACHED", rowIndex: i, reason: "Child already attached"))
                }
                let parentValid = isRootHandle(parentSlot, parentGen) || isLive(parentSlot, parentGen)
                if !parentValid {
                    return .failure(WeltProtocolError(code: "STALE_HANDLE", rowIndex: i, reason: "Stale parent on INSERT"))
                }
                if parentSlot != 0 && wouldCreateCycle(childSlot: slot, parentSlot: parentSlot) {
                    return .failure(WeltProtocolError(code: "CYCLE_DETECTED", rowIndex: i, reason: "INSERT creates cycle"))
                }
                if parentSlot == 0 {
                    if index == WeltProtocolConstants.indexAppend {
                        stagedRoot.append(slot)
                    } else {
                        let idx = Int(index)
                        if idx > stagedRoot.count {
                            return .failure(WeltProtocolError(code: "INDEX_OUT_OF_BOUNDS", rowIndex: i, reason: "INSERT index OOB"))
                        }
                        stagedRoot.insert(slot, at: idx)
                    }
                } else {
                    var parent = fetchStaged(parentSlot)!
                    if index == WeltProtocolConstants.indexAppend {
                        parent.children.append(slot)
                    } else {
                        let idx = Int(index)
                        if idx > parent.children.count {
                            return .failure(WeltProtocolError(code: "INDEX_OUT_OF_BOUNDS", rowIndex: i, reason: "INSERT index OOB"))
                        }
                        parent.children.insert(slot, at: idx)
                    }
                    stagedNodes[parentSlot] = parent
                }
                child.parentSlot = parentSlot
                stagedNodes[slot] = child

            case .remove(let slot, let gen, let destroy):
                guard var node = fetchStaged(slot), node.gen == gen else {
                    return .failure(WeltProtocolError(code: "STALE_HANDLE", rowIndex: i, reason: "Stale handle on REMOVE"))
                }
                if let pSlot = node.parentSlot {
                    if pSlot == 0 {
                        stagedRoot.removeAll { $0 == slot }
                    } else if var p = fetchStaged(pSlot) {
                        p.children.removeAll { $0 == slot }
                        stagedNodes[pSlot] = p
                    }
                    node.parentSlot = nil
                    stagedNodes[slot] = node
                }
                if destroy {
                    destroySubtree(slot)
                }

            case .move(let slot, let gen, let parentSlot, let parentGen, let newIndex):
                guard var child = fetchStaged(slot), child.gen == gen else {
                    return .failure(WeltProtocolError(code: "STALE_HANDLE", rowIndex: i, reason: "Stale child on MOVE"))
                }
                let parentValid = isRootHandle(parentSlot, parentGen) || isLive(parentSlot, parentGen)
                if !parentValid {
                    return .failure(WeltProtocolError(code: "STALE_HANDLE", rowIndex: i, reason: "Stale parent on MOVE"))
                }
                if parentSlot != 0 && wouldCreateCycle(childSlot: slot, parentSlot: parentSlot) {
                    return .failure(WeltProtocolError(code: "CYCLE_DETECTED", rowIndex: i, reason: "MOVE creates cycle"))
                }
                if let oldP = child.parentSlot {
                    if oldP == 0 {
                        stagedRoot.removeAll { $0 == slot }
                    } else if var p = fetchStaged(oldP) {
                        p.children.removeAll { $0 == slot }
                        stagedNodes[oldP] = p
                    }
                }
                if parentSlot == 0 {
                    if newIndex == WeltProtocolConstants.indexAppend {
                        stagedRoot.append(slot)
                    } else {
                        let idx = Int(newIndex)
                        if idx > stagedRoot.count {
                            return .failure(WeltProtocolError(code: "INDEX_OUT_OF_BOUNDS", rowIndex: i, reason: "MOVE index OOB"))
                        }
                        stagedRoot.insert(slot, at: idx)
                    }
                } else {
                    var parent = fetchStaged(parentSlot)!
                    if newIndex == WeltProtocolConstants.indexAppend {
                        parent.children.append(slot)
                    } else {
                        let idx = Int(newIndex)
                        if idx > parent.children.count {
                            return .failure(WeltProtocolError(code: "INDEX_OUT_OF_BOUNDS", rowIndex: i, reason: "MOVE index OOB"))
                        }
                        parent.children.insert(slot, at: idx)
                    }
                    stagedNodes[parentSlot] = parent
                }
                child.parentSlot = parentSlot
                stagedNodes[slot] = child

            case .text(let slot, let gen, _, _):
                if !isLive(slot, gen) {
                    return .failure(WeltProtocolError(code: "STALE_HANDLE", rowIndex: i, reason: "Stale handle on TEXT"))
                }

            case .defineStyleTable(let styleId, _):
                stagedStyleIds.insert(styleId)

            case .setNodeStyle(let slot, let gen, let baseStyleId, _, _):
                guard var n = fetchStaged(slot), n.gen == gen else {
                    return .failure(WeltProtocolError(code: "STALE_HANDLE", rowIndex: i, reason: "Stale handle on STYLE_TABLE"))
                }
                if baseStyleId != 0 && baseStyleId != WeltProtocolConstants.styleIdClear && !stagedStyleIds.contains(baseStyleId) {
                    return .failure(WeltProtocolError(code: "UNKNOWN_STYLE_ID", rowIndex: i, reason: "Unknown baseStyleId \(baseStyleId)"))
                }
                if baseStyleId == WeltProtocolConstants.styleIdClear {
                    n.styleId = 0
                } else if baseStyleId != 0 {
                    n.styleId = baseStyleId
                }
                stagedNodes[slot] = n

            case .eventReg(let slot, let gen, _, _):
                if !isLive(slot, gen) {
                    return .failure(WeltProtocolError(code: "STALE_HANDLE", rowIndex: i, reason: "Stale handle on EVENT_REG"))
                }
            }
        }

        // Phase 2: Apply atomically to live state
        if isReset {
            rootChildren.removeAll(keepingCapacity: true)
            nodes.removeAll(keepingCapacity: true)
            retiredGen.removeAll(keepingCapacity: true)
            styleTable.removeAll(keepingCapacity: true)
            nodes.reserveCapacity(min(commit.ops.count, 4096))
        }
        lastCommitSeq = commit.header.commitSeq

        for op in commit.ops {
            switch op {
            case .create(let slot, let gen, let kind, let styleId, let props):
                nodes[slot] = WeltLiveNode(slot: slot, gen: gen, kind: kind, styleId: styleId, props: props)

            case .updateProps(let slot, _, let styleIdAction, let props):
                let n = nodes[slot]!
                if styleIdAction == WeltProtocolConstants.styleIdClear {
                    n.styleId = 0
                } else if styleIdAction != 0 {
                    n.styleId = styleIdAction
                }
                for (k, v) in props {
                    if v == .null {
                        n.props.removeValue(forKey: k)
                    } else {
                        n.props[k] = v
                    }
                }
                if !props.isEmpty {
                    n.recomputePropFlags()
                }

            case .insert(let slot, _, let parentSlot, _, let index):
                let child = nodes[slot]!
                if parentSlot == 0 {
                    if index == WeltProtocolConstants.indexAppend {
                        rootChildren.append(slot)
                    } else {
                        rootChildren.insert(slot, at: Int(index))
                    }
                } else {
                    let parent = nodes[parentSlot]!
                    if index == WeltProtocolConstants.indexAppend {
                        parent.children.append(slot)
                    } else {
                        parent.children.insert(slot, at: Int(index))
                    }
                }
                child.parentSlot = parentSlot

            case .remove(let slot, _, let destroy):
                let node = nodes[slot]!
                if let pSlot = node.parentSlot {
                    if pSlot == 0 {
                        rootChildren.removeAll { $0 == slot }
                    } else {
                        nodes[pSlot]?.children.removeAll { $0 == slot }
                    }
                    node.parentSlot = nil
                }
                if destroy {
                    var stack: [UInt32] = [slot]
                    while let cur = stack.popLast() {
                        guard let removed = nodes.removeValue(forKey: cur) else { continue }
                        stack.append(contentsOf: removed.children)
                        let prev = retiredGen[cur] ?? 0
                        if removed.gen > prev {
                            retiredGen[cur] = removed.gen
                        }
                    }
                }

            case .move(let slot, _, let parentSlot, _, let newIndex):
                let child = nodes[slot]!
                if let oldP = child.parentSlot {
                    if oldP == 0 {
                        rootChildren.removeAll { $0 == slot }
                    } else {
                        nodes[oldP]?.children.removeAll { $0 == slot }
                    }
                }
                if parentSlot == 0 {
                    let idx = newIndex == WeltProtocolConstants.indexAppend ? rootChildren.count : Int(newIndex)
                    rootChildren.insert(slot, at: idx)
                } else {
                    let parent = nodes[parentSlot]!
                    let idx = newIndex == WeltProtocolConstants.indexAppend ? parent.children.count : Int(newIndex)
                    parent.children.insert(slot, at: idx)
                }
                child.parentSlot = parentSlot

            case .text(let slot, _, let selectable, let text):
                let n = nodes[slot]!
                n.text = text
                n.selectable = selectable

            case .defineStyleTable(let styleId, let records):
                styleTable[styleId] = records

            case .setNodeStyle(let slot, _, let baseStyleId, let patch, let records):
                let n = nodes[slot]!
                if baseStyleId == WeltProtocolConstants.styleIdClear {
                    n.styleId = 0
                } else if baseStyleId != 0 {
                    n.styleId = baseStyleId
                }
                if !patch {
                    n.inlineStyles.removeAll()
                }
                for r in records {
                    n.inlineStyles[r.propId] = r
                }

            case .eventReg(let slot, _, let maskLo, _):
                nodes[slot]!.eventMaskLo = maskLo
            }
        }

        return .success(commit)
    }

    public func resolvedStyles(for node: WeltLiveNode) -> [UInt16: WeltStyleRecord] {
        var out: [UInt16: WeltStyleRecord] = [:]
        if node.styleId != 0, let tableRecs = styleTable[node.styleId] {
            for r in tableRecs {
                out[r.propId] = r
            }
        }
        for (propId, r) in node.inlineStyles {
            out[propId] = r
        }
        return out
    }
}
