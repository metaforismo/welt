#if canImport(UIKit)
import XCTest
import UIKit
@testable import WeltHost

final class BarTests: XCTestCase {
    @MainActor func testItems() throws {
        let vc = WeltScreenViewController(slot: 9, gen: 2, screenKey: "list")
        var event = ""
        vc.barEvent = { slot, gen, name, json in
            XCTAssertEqual(slot, 9)
            XCTAssertEqual(gen, 2)
            XCTAssertEqual(name, "change")
            event = json
        }
        let raw = """
        [{"id":"a","title":"Add","icon":"plus","side":"leading"},
         {"id":"b","title":"Back","icon":"no.such.symbol","side":"trailing"},
         {"id":"c","title":"Copy","side":"trailing","disabled":true},
         {"id":"d","title":"More","side":"trailing","items":[{"id":"e","title":"Edit","disabled":true}]}]
        """
        vc.configureBarItems(raw)
        let nav = vc.navigationItem
        XCTAssertTrue(nav.leftItemsSupplementBackButton)
        XCTAssertEqual(nav.leftBarButtonItem?.accessibilityLabel, "Add")
        let right = try XCTUnwrap(nav.rightBarButtonItems)
        XCTAssertEqual(right.map(\.accessibilityIdentifier), ["d","c","b"])
        let edit = try XCTUnwrap(right.first?.menu?.children.first as? UIAction)
        XCTAssertTrue(edit.attributes.contains(.disabled))
        XCTAssertEqual(right.last?.title, "Back")
        let button = try XCTUnwrap(right.last)
        _ = (button.target as? NSObject)?.perform(try XCTUnwrap(button.action), with: button)
        XCTAssertEqual(event, #"{"id":"b"}"#)
        vc.configureBarItems(raw)
        XCTAssertTrue(nav.rightBarButtonItems?.last === button)
        vc.configureBarItems(nil)
        XCTAssertTrue(nav.leftBarButtonItems?.isEmpty ?? true)
        XCTAssertTrue(nav.rightBarButtonItems?.isEmpty ?? true)
    }

    @MainActor func testInvalid() {
        let vc = WeltScreenViewController(slot: 1, gen: 1, screenKey: "bad")
        let long = String(repeating: "a", count: 101)
        for raw in ["[", "{}", "[null]", #"[{"title":"Missing"}]"#, #"[{"id":"x","title":"\#(long)"}]"#] {
            vc.configureBarItems(raw)
            XCTAssertTrue(vc.navigationItem.rightBarButtonItems?.isEmpty ?? true)
        }
        vc.configureBarItems("[" + (1...9).map { #"{"id":"\#($0)","title":"X"}"# }.joined(separator: ",") + "]")
        XCTAssertEqual(vc.navigationItem.rightBarButtonItems?.count, 8)
    }
}
#endif
