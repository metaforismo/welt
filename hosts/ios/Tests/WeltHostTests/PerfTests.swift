import CWeltLayout
import Foundation
import XCTest
@testable import WeltHost
@testable import WeltProtocol

final class PerfTests: XCTestCase {
    func testCommit1000RowsDecodeStateAndCoreTextLayoutUnderBudget() {
        // Build a 1,000-row (2,001-node) binary commit matching bench/phone/commit-1k.mjs
        let rows = 1000
        var rowWords: [[UInt32]] = []
        var payload = Data()

        func addRow(_ op: UInt32, _ slot: UInt32, _ gen: UInt32, _ a: UInt32, _ b: UInt32, _ c: UInt32, _ bytes: Data = Data()) {
            let pOff: UInt32 = bytes.isEmpty ? 0 : UInt32(payload.count)
            let pLen: UInt32 = UInt32(bytes.count)
            payload.append(bytes)
            rowWords.append([op, slot, gen, a, b, c, pOff, pLen])
        }

        func styleRecord(_ propId: UInt16, _ tag: UInt8, _ raw: UInt32) -> Data {
            var d = Data(capacity: 8)
            var p = propId.littleEndian
            withUnsafeBytes(of: &p) { d.append(contentsOf: $0) }
            d.append(tag)
            d.append(0)
            var v = raw.littleEndian
            withUnsafeBytes(of: &v) { d.append(contentsOf: $0) }
            return d
        }

        // Define shared style table #1 for all 1,000 rows (Cordwain-style numbered table!)
        var rowStyle = Data()
        rowStyle.append(styleRecord(13, 1, Float(60).bitPattern)) // height = 60
        rowStyle.append(styleRecord(26, 1, Float(16).bitPattern)) // paddingLeft = 16
        addRow(7, 0, 0, 1, 0, 0, rowStyle)

        addRow(1, 1, 1, 1, 0, 0) // root View
        var rootStyle = Data()
        rootStyle.append(styleRecord(3, 3, 2)) // column
        rootStyle.append(styleRecord(12, 1, Float(393).bitPattern)) // width = 393
        addRow(7, 1, 1, 0, 0, 0, rootStyle)
        addRow(3, 1, 1, 0, 0, WeltProtocolConstants.indexAppend)

        for i in 0..<rows {
            let rowSlot = UInt32(2 + i * 2)
            let txtSlot = UInt32(3 + i * 2)
            addRow(1, rowSlot, 1, 1, 1, 0) // View referencing styleId=1
            addRow(3, rowSlot, 1, 1, 1, WeltProtocolConstants.indexAppend)
            addRow(1, txtSlot, 1, 2, 0, 0) // Text
            addRow(6, txtSlot, 1, 0, 0, 0, Data("Row #\(i + 1) — benchmark payload".utf8))
            addRow(3, txtSlot, 1, rowSlot, 1, WeltProtocolConstants.indexAppend)
        }

        var buf = Data(capacity: 32 + rowWords.count * 32 + payload.count)
        func putU32(_ v: UInt32) {
            var le = v.littleEndian
            withUnsafeBytes(of: &le) { buf.append(contentsOf: $0) }
        }
        let pOff = UInt32(32 + rowWords.count * 32)
        for w in [WeltProtocolConstants.magic, 1, 1, WeltProtocolConstants.flagReset, UInt32(rowWords.count), 32, pOff, UInt32(payload.count)] {
            putU32(w)
        }
        for r in rowWords { for w in r { putU32(w) } }
        buf.append(payload)

        // Measure decode + state apply + Rust flexbox + CoreText measure for 1,000 rows
        func threadMilliseconds() -> Double {
            var time = timespec()
            precondition(clock_gettime(CLOCK_THREAD_CPUTIME_ID, &time) == 0)
            return Double(time.tv_sec) * 1000 + Double(time.tv_nsec) / 1_000_000
        }
        func usage() -> rusage_info_v4 {
            var result = rusage_info_v4()
            let status = withUnsafeMutablePointer(to:&result) { pointer in
                pointer.withMemoryRebound(to:rusage_info_t?.self,capacity:1) {
                    proc_pid_rusage(getpid(),RUSAGE_INFO_V4,$0)
                }
            }
            XCTAssertEqual(status,0)
            return result
        }
        let before = usage()
        let cpuStart = threadMilliseconds()
        let t0 = CFAbsoluteTimeGetCurrent()
        let decoded = decodeWeltCommit(buf)
        let t1 = CFAbsoluteTimeGetCurrent()
        guard case .success(let commit) = decoded else {
            XCTFail("Decode failed")
            return
        }
        let state = WeltProtocolState()
        guard case .success = state.applyDecoded(commit) else {
            XCTFail("Apply failed")
            return
        }
        let t2 = CFAbsoluteTimeGetCurrent()

        let engine = WeltLayoutEngine()
        var rs = welt_style_default()
        rs.display = 0
        rs.flex_direction = 2
        rs.width = WeltDimension(unit: 1, _pad: (0, 0, 0), value: 393)
        rs.height = WeltDimension(unit: 1, _pad: (0, 0, 0), value: 852)
        let synth = engine.addNode(tag: 0, style: rs, hasMeasure: false)

        var inputs: [UInt64: WeltTextMeasureInput] = [:]
        inputs.reserveCapacity(rows)
        var layoutIds: [UInt32: UInt32] = [:]
        layoutIds.reserveCapacity(2002)

        func build(_ slot: UInt32) -> UInt32 {
            let n = state.nodes[slot]!
            let base = n.styleId != 0 ? state.styleTable[n.styleId] : nil
            let s = WeltLayoutEngine.style(baseRecords: base, inlineRecords: n.inlineStyles)
            let isTxt = n.kind == .text
            if isTxt {
                inputs[UInt64(slot)] = WeltTextMeasureInput(text: n.text, fontSize: 16, fontWeight: 400)
            }
            let lid = engine.addNode(tag: UInt64(slot), style: s, hasMeasure: isTxt)
            layoutIds[slot] = lid
            if !n.children.isEmpty {
                let kids = n.children.map(build)
                engine.setChildren(parentId: lid, children: kids)
            }
            return lid
        }
        let top = state.rootChildren.map(build)
        engine.setChildren(parentId: synth, children: top)
        let t3 = CFAbsoluteTimeGetCurrent()
        var measureCalls = 0
        var measureTime = 0.0
        let ok = engine.compute(rootId: synth, availWidth: 393, availHeight: 852) { tag, maxW, wMode, maxH, hMode in
            guard let inp = inputs[tag] else { return WeltSize(width: 0, height: 0) }
            let tm0 = CFAbsoluteTimeGetCurrent()
            measureCalls += 1
            let res = WeltCoreTextMeasurer.measure(inp, maxWidth: CGFloat(maxW), widthMode: wMode, maxHeight: CGFloat(maxH), heightMode: hMode)
            measureTime += (CFAbsoluteTimeGetCurrent() - tm0) * 1000.0
            return res
        }
        let t4 = CFAbsoluteTimeGetCurrent()
        let cpuMs = threadMilliseconds() - cpuStart
        let after = usage()
        XCTAssertGreaterThan(after.ri_instructions,before.ri_instructions)
        print("PERF_USAGE before=\(before.ri_instructions) after=\(after.ri_instructions) instructions=\(after.ri_instructions &- before.ri_instructions) footprint=\(before.ri_phys_footprint):\(after.ri_phys_footprint)")
        let decodeMs = (t1 - t0) * 1000.0
        let applyMs = (t2 - t1) * 1000.0
        let buildMs = (t3 - t2) * 1000.0
        let computeMs = (t4 - t3) * 1000.0
        let totalMs = (t4 - t0) * 1000.0
        print(String(format: "PERF_BREAKDOWN decode=%.2fms apply=%.2fms build=%.2fms compute=%.2fms (coreText=%.2fms calls=%d) total=%.2fms cpu=%.2fms", decodeMs, applyMs, buildMs, computeMs, measureTime, measureCalls, totalMs, cpuMs))
        XCTAssertTrue(ok)
        XCTAssertEqual(state.nodes.count, 2001)
        let lastRowRect = engine.rect(for: layoutIds[UInt32(2 + 999 * 2)]!)
        XCTAssertEqual(lastRowRect.origin.y, 999 * 60, accuracy: 0.5)
        XCTAssertLessThan(cpuMs, 120.0, "Debug-build Swift decode+state+CoreText+Rust layout for 1k rows used \(cpuMs) ms of thread CPU time")
    }
}
