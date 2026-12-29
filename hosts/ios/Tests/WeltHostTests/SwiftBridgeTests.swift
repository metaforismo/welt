import Foundation
import XCTest
@testable import WeltHost

final class SwiftBridgeTests: XCTestCase {
    override func tearDown() {
        WeltSwiftRegistry.shared.unregisterNativeFunction(name: "test.addAsync")
        WeltSwiftRegistry.shared.unregisterNativeFunction(name: "test.failWithLine")
        super.tearDown()
    }

    func testUseNativeAsyncFunctionResolvesAndPreservesFileAndLineOnError() {
        WeltSwiftRegistry.shared.registerNativeFunction(name: "test.addAsync") { args in
            let a = (args.first as? NSNumber)?.doubleValue ?? 0
            let b = (args.dropFirst().first as? NSNumber)?.doubleValue ?? 0
            try await Task.sleep(nanoseconds: 10_000_000)
            return a + b
        }

        let errorLine = #line + 2
        WeltSwiftRegistry.shared.registerNativeFunction(name: "test.failWithLine") { _ in
            throw WeltNativeError(message: "invalid signature length", code: "BAD_SIG")
        }

        final class Delegate: WeltJSEngineDelegate {
            var logs: [String] = []
            let exp: XCTestExpectation
            init(_ exp: XCTestExpectation) { self.exp = exp }
            func jsEngine(_ engine: WeltJSEngine, didReceiveCommit data: Data) -> (code: String, rowIndex: Int, reason: String)? { nil }
            func jsEngine(_ engine: WeltJSEngine, didLog level: String, message: String) {
                logs.append(message)
                if message.hasPrefix("DONE:") { exp.fulfill() }
            }
            func jsEngine(_ engine: WeltJSEngine, didEncounterError error: WeltJSError) {}
        }

        let exp = expectation(description: "native async resolve + structured error + unknown fn")
        let engine = WeltJSEngine(isDevelopment: true)
        let del = Delegate(exp)
        engine.delegate = del
        engine.start()
        defer { engine.stop() }

        let script = """
        (async () => {
          const sum = await new Promise((resolve, reject) => {
            __weltInvokeNative("test.addAsync", JSON.stringify([19, 23]), resolve, reject);
          });
          let errObj = null;
          try {
            await new Promise((resolve, reject) => {
              __weltInvokeNative("test.failWithLine", "[]", resolve, reject);
            });
          } catch (e) {
            errObj = e;
          }
          let missingObj = null;
          try {
            await new Promise((resolve, reject) => {
              __weltInvokeNative("test.doesNotExist", "[]", resolve, reject);
            });
          } catch (e) {
            missingObj = e;
          }
          console.log("DONE:" + JSON.stringify({ sum, errObj, missingObj }));
        })();
        """
        engine.evaluate(script: script, sourceURL: "swift-bridge-test.js")
        wait(for: [exp], timeout: 5.0)

        guard let doneLine = del.logs.first(where: { $0.hasPrefix("DONE:") }),
              let data = String(doneLine.dropFirst(5)).data(using: .utf8),
              let parsed = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            XCTFail("Missing DONE log: \(del.logs)")
            return
        }

        XCTAssertEqual((parsed["sum"] as? NSNumber)?.doubleValue, 42.0)

        let errObj = parsed["errObj"] as? [String: Any]
        XCTAssertEqual(errObj?["message"] as? String, "invalid signature length")
        XCTAssertEqual(errObj?["code"] as? String, "BAD_SIG")
        XCTAssertTrue((errObj?["file"] as? String)?.hasSuffix("SwiftBridgeTests.swift") == true)
        XCTAssertEqual((errObj?["line"] as? NSNumber)?.intValue, errorLine)

        let missingObj = parsed["missingObj"] as? [String: Any]
        XCTAssertEqual(missingObj?["code"] as? String, "UNKNOWN_NATIVE_FUNCTION")
    }
}
