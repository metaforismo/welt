#if canImport(UIKit)
import XCTest
@testable import WeltHost

final class PropertyWarningTests: XCTestCase {
    #if DEBUG
    func testOncePerKindAndName() {
        let warnings = WeltPropertyWarnings()
        var lines: [String] = []
        for _ in 0..<2 {
            warnings.check(.textField, ["keyboardType", "placeholder", "testID", "unknownField", "accessibilityTypo"]) { lines.append($0) }
            warnings.check(.textArea, ["value", "unknownField", "accessibilityLabel"]) { lines.append($0) }
            warnings.check(.view, ["unknownField", "accessibilityTypo"]) { lines.append($0) }
        }
        XCTAssertEqual(lines, [
            "Welt: textField cannot display unknownField",
            "Welt: textField cannot display accessibilityTypo",
            "Welt: textArea cannot display unknownField",
            "Welt: view cannot display accessibilityTypo",
        ])
    }
    #else
    func testNoProductionWarnings() {
        XCTAssertNil(NSClassFromString("WeltHost.WeltPropertyWarnings"))
    }
    #endif
}
#endif
