#if canImport(UIKit)
import XCTest
import UIKit
import WeltProtocol
@testable import WeltHost

final class AccessibilityTests: XCTestCase {
    static let names = ["accessible","accessibilityLevel","accessibilityLanguage","accessibilityExpanded",
        "accessibilityChecked","accessibilityPressed","accessibilityRequired","accessibilityInvalid",
        "accessibilityValueNow","accessibilityValueMin","accessibilityValueMax","accessibilityLiveRegion",
        "accessibilityViewIsModal","accessibilityRole","accessibilityLabel","accessibilityValue",
        "accessibilityHint","accessibilityHidden","accessibilityActions","selected","disabled","role"]

    @MainActor func testValues() throws {
        let s = Screen()
        s.send(Row(1,1,1), .insert(1))
        let v = try s.view()
        let rows: [(String,WeltPropValue,String?)] = [
            ("Expanded",.bool(true),"Expanded"), ("Expanded",.bool(false),"Collapsed"),
            ("Checked",.bool(true),"Checked"), ("Checked",.bool(false),"Not checked"),
            ("Checked",.string("mixed"),"Mixed"), ("Pressed",.bool(true),"Pressed"),
            ("Pressed",.bool(false),nil), ("Required",.bool(true),"Required"), ("Invalid",.bool(true),"Invalid"),
            ("ValueNow",.int32(2),"2"),
        ]
        for (suffix, value, expected) in rows {
            let key = "accessibility" + suffix
            s.send(.props(1,[key:value]))
            XCTAssertEqual(v.accessibilityValue, expected, key)
            s.send(.props(1,[key:.null]))
            XCTAssertNil(v.accessibilityValue)
        }
        let props: [String:WeltPropValue] = [
            "accessibilityRole":.string("header"), "accessibilityLevel":.int32(2),
            "accessibilityLabel":.string("Notes"), "accessibilityLanguage":.string("it"),
            "accessibilityViewIsModal":.bool(true), "accessible":.bool(false),
            "accessibilityValueNow":.int32(3), "accessibilityValueMin":.int32(2), "accessibilityValueMax":.int32(6),
        ]
        s.send(.props(1,props))
        XCTAssertTrue(v.accessibilityTraits.contains(.header))
        XCTAssertEqual(v.accessibilityAttributedLabel?.attribute(.accessibilityTextHeadingLevel, at: 0, effectiveRange: nil) as? Int, 2)
        XCTAssertEqual(v.accessibilityLanguage,"it")
        XCTAssertTrue(v.accessibilityViewIsModal)
        XCTAssertFalse(v.isAccessibilityElement)
        XCTAssertEqual(v.accessibilityValue,"25%")
        s.send(.props(1,["accessibilityValue":.string("One"), "accessibilityInvalid":.bool(true)]))
        XCTAssertEqual(v.accessibilityValue,"One, Invalid")
        s.send(.props(1,props.mapValues { _ in .null }), .props(1,["accessibilityValue":.null,"accessibilityInvalid":.null]))
        XCTAssertFalse(v.accessibilityViewIsModal)
        XCTAssertNil(v.accessibilityLanguage)
        XCTAssertNil(v.accessibilityValue)
        XCTAssertNil(v.accessibilityLabel)
        XCTAssertFalse(v.accessibilityTraits.contains(.header))
    }

    @MainActor func testRoles() throws {
        let s = Screen()
        s.send(Row(1,1,1), .insert(1), Row(1,2,11), .insert(2,1))
        let v = try s.view(), button = try s.view(2)
        for role in ["checkbox","radio","switch","tab","list","listitem","table","row","cell","dialog","progressbar","none","unknown"] {
            s.send(.props(1,["role":.string(role)]))
            XCTAssertEqual(v.accessibilityTraits.contains(.button), ["checkbox","radio","switch","tab"].contains(role))
            XCTAssertFalse(v.accessibilityTraits.contains(.selected))
            s.send(.props(1,["role":.null]))
            XCTAssertTrue(v.accessibilityTraits.isEmpty)
        }
        let original = button.accessibilityTraits
        s.send(.props(2,["role":.string("link")]))
        XCTAssertTrue(button.accessibilityTraits.contains(.link))
        s.send(.props(2,["role":.null]))
        XCTAssertEqual(button.accessibilityTraits,original)
    }

    @MainActor func testLive() {
        for role in ["alert","status"] {
            let s = Screen()
            var messages: [Any] = []
            s.tree.announce = { _, value in if let value { messages.append(value) } }
            func text(_ value: String) -> Row { Row(6,2,data:Data(value.utf8)) }
            s.send(.props(1,["role":.string(role)],create:.view),.insert(1),Row(1,2,2),.insert(2,1),text("a"))
            XCTAssertTrue(messages.isEmpty)
            s.send(text("b"),text("c"))
            s.send(text("c"))
            XCTAssertEqual(messages.count,1)
            if role == "alert", #available(iOS 17, *) {
                XCTAssertEqual((messages.first as? NSAttributedString)?.string,"c")
            } else { XCTAssertEqual(messages.first as? String,"c") }
            s.send(.props(1,["role":.null]),text("d"))
            XCTAssertEqual(messages.count,1)
        }
    }
}
#endif
