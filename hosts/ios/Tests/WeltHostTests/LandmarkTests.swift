#if canImport(UIKit)
import XCTest
import UIKit
@testable import WeltHost
import WeltProtocol

final class LandmarkTests: XCTestCase {
    @MainActor func testLandmarks() throws {
        for role in ["banner","navigation","main","contentinfo","complementary","search"] {
            let screen = Screen()
            screen.send(.props(1,["accessibilityRole":.string(role)],create:.view),.insert(1))
            let view = try screen.view()
            XCTAssertEqual(view.accessibilityContainerType,.landmark,role)
            XCTAssertFalse(view.isAccessibilityElement)
            XCTAssertNil(view.accessibilityLabel)
            screen.send(.props(1,["accessibilityLabel":.string("Items")]))
            XCTAssertEqual(view.accessibilityLabel,"Items")
            XCTAssertFalse(view.isAccessibilityElement)
            screen.send(.props(1,["accessibilityRole":.string("group")]))
            XCTAssertEqual(view.accessibilityContainerType,.none)
        }
    }

    @MainActor func testHeadingLevels() throws {
        for level in 1...6 {
            let screen = Screen()
            screen.send(.props(1,["accessibilityRole":.string("header"), "accessibilityLevel":.int32(Int32(level)),
                                  "accessibilityLabel":.string("Title")],create:.text),.insert(1))
            let view = try screen.view()
            XCTAssertTrue(view.accessibilityTraits.contains(.header))
            XCTAssertEqual(view.accessibilityAttributedLabel?.attribute(.accessibilityTextHeadingLevel,
                at:0,effectiveRange:nil) as? Int,level)
        }
    }
}
#endif
