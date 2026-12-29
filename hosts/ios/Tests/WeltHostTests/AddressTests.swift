import XCTest
@testable import WeltHost

final class AddressTests: XCTestCase {
    func testExternal() {
        for url in ["file:///tmp/test","javascript:alert(1)","data:,bad","http://example.org"] {
            XCTAssertNil(WeltJSEngine.externalURL(url))
        }
        for url in ["https://example.org","sms:123","tel:123","mailto:a@example.org"] {
            XCTAssertNotNil(WeltJSEngine.externalURL(url))
        }
    }
    func testColdAndWarm() {
        let engine = WeltJSEngine(address:"shop://items/3")
        engine.start()
        defer { engine.stop() }
        let done = expectation(description:"address")
        engine.evaluate(script:"globalThis.__weltOnOpen = url => globalThis.result = __weltAddress + ' ' + url")
        engine.openAddress("https://shop.example/items/4")
        engine.evaluate(script:"result") { result in
            XCTAssertEqual(try? result.get(),"shop://items/3 https://shop.example/items/4")
            done.fulfill()
        }
        wait(for:[done],timeout:3)
    }
}
