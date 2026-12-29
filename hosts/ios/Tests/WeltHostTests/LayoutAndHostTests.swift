import CWeltLayout
import Foundation
import XCTest
@testable import WeltHost
@testable import WeltProtocol

final class LayoutAndHostTests: XCTestCase {
    func testLayoutEngineWithCoreTextMeasureCallback() {
        let engine = WeltLayoutEngine()
        var rootStyle = welt_style_default()
        rootStyle.display = 0
        rootStyle.flex_direction = 2 // column
        rootStyle.width = WeltDimension(unit: 1, _pad: (0, 0, 0), value: 200)
        rootStyle.padding.0 = WeltDimension(unit: 1, _pad: (0, 0, 0), value: 12)
        rootStyle.padding.3 = WeltDimension(unit: 1, _pad: (0, 0, 0), value: 16)
        rootStyle.padding.1 = WeltDimension(unit: 1, _pad: (0, 0, 0), value: 16)

        let rootId = engine.addNode(tag: 0, style: rootStyle, hasMeasure: false)
        let textStyle = welt_style_default()
        let textId = engine.addNode(tag: 1, style: textStyle, hasMeasure: true)
        engine.setChildren(parentId: rootId, children: [textId])

        let input = WeltTextMeasureInput(
            text: "Welt renders real UIKit controls measured via CoreText on a Rust flexbox engine.",
            fontSize: 16,
            fontWeight: 400
        )

        let ok = engine.compute(rootId: rootId, availWidth: 200, availHeight: 400) { tag, maxW, wMode, maxH, hMode in
            guard tag == 1 else { return WeltSize(width: 0, height: 0) }
            return WeltCoreTextMeasurer.measure(
                input,
                maxWidth: CGFloat(maxW),
                widthMode: wMode,
                maxHeight: CGFloat(maxH),
                heightMode: hMode
            )
        }
        XCTAssertTrue(ok)
        let tr = engine.rect(for: textId)
        XCTAssertEqual(tr.origin.x, 16, accuracy: 0.5)
        XCTAssertEqual(tr.origin.y, 12, accuracy: 0.5)
        XCTAssertLessThanOrEqual(tr.size.width, 168.5)
        XCTAssertGreaterThan(tr.size.height, 36) // wraps across multiple lines
    }

    func testJSEngineRunsOnDedicatedThreadWithTimersConsoleAndBinaryCommit() {
        final class TestDelegate: WeltJSEngineDelegate {
            var logs: [(String, String)] = []
            var commits: [Data] = []
            var errors: [WeltJSError] = []
            let exp: XCTestExpectation
            init(_ exp: XCTestExpectation) { self.exp = exp }

            func jsEngine(_ engine: WeltJSEngine, didReceiveCommit data: Data) -> (code: String, rowIndex: Int, reason: String)? {
                commits.append(data)
                return nil
            }
            func jsEngine(_ engine: WeltJSEngine, didLog level: String, message: String) {
                logs.append((level, message))
                if message == "timer-fired" {
                    exp.fulfill()
                }
            }
            func jsEngine(_ engine: WeltJSEngine, didEncounterError error: WeltJSError) {
                errors.append(error)
            }
        }

        let exp = expectation(description: "JS timer and binary commit completed")
        let engine = WeltJSEngine(isDevelopment: true)
        let del = TestDelegate(exp)
        engine.delegate = del
        engine.start()
        defer { engine.stop() }

        let script = """
        console.log('booted');
        const buf = new Uint8Array(32);
        const dv = new DataView(buf.buffer);
        dv.setUint32(0, 0x574c5443, true);
        dv.setUint32(4, 1, true);
        dv.setUint32(8, 1, true);
        dv.setUint32(20, 32, true);
        dv.setUint32(24, 32, true);
        __weltCommit(buf);
        setTimeout(() => console.log('timer-fired'), 20);
        """
        engine.evaluate(script: script, sourceURL: "test-app.js")
        wait(for: [exp], timeout: 5.0)

        XCTAssertTrue(del.errors.isEmpty)
        XCTAssertEqual(del.commits.count, 1)
        XCTAssertEqual(del.commits[0].count, 32)
        XCTAssertTrue(del.logs.contains(where: { $0.1 == "booted" }))
        XCTAssertTrue(del.logs.contains(where: { $0.1 == "timer-fired" }))
    }

    func testJSEngineParsesFileAndLineOnError() {
        final class ErrDelegate: WeltJSEngineDelegate {
            var captured: WeltJSError?
            let exp: XCTestExpectation
            init(_ exp: XCTestExpectation) { self.exp = exp }
            func jsEngine(_ engine: WeltJSEngine, didReceiveCommit data: Data) -> (code: String, rowIndex: Int, reason: String)? { nil }
            func jsEngine(_ engine: WeltJSEngine, didLog level: String, message: String) {}
            func jsEngine(_ engine: WeltJSEngine, didEncounterError error: WeltJSError) {
                captured = error
                exp.fulfill()
            }
        }

        let exp = expectation(description: "JS exception captured with file and line")
        let engine = WeltJSEngine(isDevelopment: true)
        let del = ErrDelegate(exp)
        engine.delegate = del
        engine.start()
        defer { engine.stop() }

        let badScript = "const x = 1;\nconst y = 2;\nthrow new Error('boom-from-line-3');\n"
        engine.evaluate(script: badScript, sourceURL: "screens/SignIn.tsx")
        wait(for: [exp], timeout: 5.0)

        XCTAssertEqual(del.captured?.file, "screens/SignIn.tsx")
        XCTAssertEqual(del.captured?.line, 3)
        XCTAssertTrue(del.captured?.message.contains("boom-from-line-3") == true)
    }
}
