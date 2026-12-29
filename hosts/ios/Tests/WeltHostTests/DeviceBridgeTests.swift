import Foundation
import XCTest
@testable import WeltHost

final class DeviceBridgeTests: XCTestCase {
    override func tearDown() {
        WeltDeviceRegistry.shared.unregisterService(name: "testHaptics")
        WeltDeviceRegistry.shared.unregisterService(name: "testCamera")
        super.tearDown()
    }

    func testDeviceBridgeReturnsValuesForSuccessRefusalAndUnlinkedServices() {
        WeltDeviceRegistry.shared.registerService(name: "testHaptics") { method, args in
            if method == "trigger" {
                let style = args["style"] as? String ?? "medium"
                return .ok(["triggered": style])
            }
            return .refused(status: .error, reason: "Unknown method \(method)")
        }

        WeltDeviceRegistry.shared.registerService(name: "testCamera") { _, _ in
            return .refused(status: .denied, reason: "Camera permission denied by user.", code: "PERMISSION_DENIED")
        }

        final class Delegate: WeltJSEngineDelegate {
            var logs: [String] = []
            let exp: XCTestExpectation
            init(_ exp: XCTestExpectation) { self.exp = exp }
            func jsEngine(_ engine: WeltJSEngine, didReceiveCommit data: Data) -> (code: String, rowIndex: Int, reason: String)? { nil }
            func jsEngine(_ engine: WeltJSEngine, didLog level: String, message: String) {
                logs.append(message)
                if message.hasPrefix("RESULT:") { exp.fulfill() }
            }
            func jsEngine(_ engine: WeltJSEngine, didEncounterError error: WeltJSError) {}
        }

        let exp = expectation(description: "device bridge returns structured values without throwing")
        let engine = WeltJSEngine(isDevelopment: true)
        let del = Delegate(exp)
        engine.delegate = del
        engine.start()
        defer { engine.stop() }

        let script = """
        (async () => {
          const call = (svc, method, args) => new Promise((resolve) => {
            __weltDeviceCall(svc, method, JSON.stringify(args || {}), resolve);
          });
          const okRes = await call("testHaptics", "trigger", { style: "heavy" });
          const deniedRes = await call("testCamera", "capturePhoto", {});
          const unlinkedRes = await call("purchases", "products", { ids: ["pro"] });
          console.log("RESULT:" + JSON.stringify({ okRes, deniedRes, unlinkedRes }));
        })();
        """
        engine.evaluate(script: script, sourceURL: "device-bridge-test.js")
        wait(for: [exp], timeout: 5.0)

        guard let line = del.logs.first(where: { $0.hasPrefix("RESULT:") }),
              let data = String(line.dropFirst(7)).data(using: .utf8),
              let parsed = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            XCTFail("Missing RESULT log: \(del.logs)")
            return
        }

        let okRes = parsed["okRes"] as? [String: Any]
        XCTAssertEqual(okRes?["ok"] as? Bool, true)
        XCTAssertEqual((okRes?["value"] as? [String: Any])?["triggered"] as? String, "heavy")

        let deniedRes = parsed["deniedRes"] as? [String: Any]
        XCTAssertEqual(deniedRes?["ok"] as? Bool, false)
        XCTAssertEqual(deniedRes?["status"] as? String, "denied")
        XCTAssertEqual(deniedRes?["code"] as? String, "PERMISSION_DENIED")

        let unlinkedRes = parsed["unlinkedRes"] as? [String: Any]
        XCTAssertEqual(unlinkedRes?["ok"] as? Bool, false)
        XCTAssertEqual(unlinkedRes?["status"] as? String, "unavailable")
    }
}
