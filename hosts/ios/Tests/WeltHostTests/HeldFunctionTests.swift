import XCTest
@testable import WeltHost

/// A function handed to a timer or a device service is called from outside JavaScript, where the collector does not
/// look. A large app collects often enough to lose its first render this way.
final class HeldFunctionTests: XCTestCase {
    private final class Log: WeltJSEngineDelegate {
        var lines: [String] = []
        let done: XCTestExpectation
        init(_ done: XCTestExpectation) { self.done = done }
        func jsEngine(_ engine: WeltJSEngine, didReceiveCommit data: Data) -> (code: String, rowIndex: Int, reason: String)? { nil }
        func jsEngine(_ engine: WeltJSEngine, didLog level: String, message: String) {
            lines.append(message)
            if message == "done" { done.fulfill() }
        }
        func jsEngine(_ engine: WeltJSEngine, didEncounterError error: WeltJSError) { lines.append(error.message) }
    }

    /// Fills the heap several times, so that everything out of sight is collected.
    private let waste = "for (let i = 0; i < 400; i++) { let a = new Array(50000); for (let k = 0; k < 50000; k += 50) a[k] = { k }; }"

    private func run(_ script: String) -> [String] {
        let log = Log(expectation(description: "script ends"))
        let engine = WeltJSEngine(isDevelopment: false)
        engine.delegate = log
        engine.start()
        defer { engine.stop() }
        engine.evaluate(script: script)
        wait(for: [log.done], timeout: 20)
        return log.lines
    }

    func testTimersOutliveACollection() {
        XCTAssertEqual(run("""
        setTimeout(() => console.log("first"), 1);
        setTimeout(() => console.log("second"), 5);
        let ticks = 0;
        const every = setInterval(() => { if (++ticks === 3) { clearInterval(every); console.log("done"); } }, 40);
        \(waste)
        """), ["first", "second", "done"])
    }

    func testAClearedTimerStaysSilent() {
        XCTAssertEqual(run("""
        const gone = setTimeout(() => console.log("gone"), 1);
        clearTimeout(gone);
        setTimeout(() => console.log("done"), 30);
        """), ["done"])
    }

    func testAServiceAnswersAfterACollection() {
        WeltDeviceRegistry.shared.registerService(name: "heldTest") { _, _ in
            try? await Task.sleep(nanoseconds: 50_000_000)
            return .ok(["warm": true])
        }
        XCTAssertEqual(run("""
        __weltDeviceCall("heldTest", "read", "{}", (r) => { console.log(r.ok, r.value.warm); console.log("done"); });
        \(waste)
        """), ["true true", "done"])
    }
}
