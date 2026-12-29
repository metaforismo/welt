#if canImport(UIKit)
import XCTest
import UIKit
@testable import WeltHost

final class ControlTests: XCTestCase {
    @MainActor func testPicker() throws {
        let picker = WeltPicker()
        picker.configure(options: [], selectedIndex: -1, mode: "menu", disabled: false)
        let button = try XCTUnwrap(picker.subviews.first as? UIButton)
        XCTAssertFalse(button.isEnabled)
        XCTAssertEqual(button.configuration?.title, "—")
        picker.configure(options: ["Choose","Two"], selectedIndex: -1, mode: "menu", disabled: false)
        XCTAssertEqual(button.configuration?.title, "Choose")
        XCTAssertEqual(button.configuration?.baseForegroundColor, .secondaryLabel)
        let menu = try XCTUnwrap(button.menu)
        picker.configure(options: ["Choose","Two"], selectedIndex: -1, mode: "menu", disabled: true)
        XCTAssertFalse(button.isEnabled)
        XCTAssertTrue(menu === button.menu)
        picker.configure(options: ["One","Two"], selectedIndex: -1, mode: "segmented", disabled: true)
        let control = try XCTUnwrap(picker.subviews.last as? UISegmentedControl)
        XCTAssertFalse(control.isEnabled)
        XCTAssertEqual(control.selectedSegmentIndex, UISegmentedControl.noSegment)
    }

    @MainActor func testSizes() {
        let menu = WeltMenuView()
        let cache = WeltControlSize()
        menu.configure(title:"A", icon:nil, variant:"filled", items:[], disabled:false)
        let short = cache.measure(menu)
        XCTAssertGreaterThanOrEqual(short.height,34)
        XCTAssertEqual(cache.measure(menu),short)
        XCTAssertEqual(cache.calls,1)
        menu.configure(title:"Size: Extra large", icon:nil, variant:"filled", items:[], disabled:false)
        cache.invalidate()
        XCTAssertGreaterThan(cache.measure(menu).width,short.width)
        if #available(iOS 17, *) {
            menu.traitOverrides.preferredContentSizeCategory = .accessibilityExtraLarge
            menu.updateTraitsIfNeeded()
            XCTAssertGreaterThanOrEqual(cache.measure(menu).height,34)
            XCTAssertEqual(cache.calls,3)
        }
    }

    @MainActor func testEmptyDate() {
        let date = WeltDateControl()
        var changes = [String]()
        date.weltEmit = { _,_,name,_ in changes.append(name) }
        date.configure(timestampMs:nil, mode:"date", style:"compact", disabled:true, min:1000, max:2000)
        XCTAssertFalse(date.choose.isEnabled)
        XCTAssertTrue(date.picker.isHidden)
        XCTAssertEqual(date.choose.configuration?.title,"Choose a date")
        date.configure(timestampMs:nil, mode:"date", style:"compact", disabled:false, min:1000, max:2000)
        date.selectDate()
        XCTAssertEqual(changes,["change"])
        XCTAssertTrue(date.choose.isHidden)
        XCTAssertEqual(date.picker.date.timeIntervalSince1970,2,accuracy:0.001)
        XCTAssertEqual(date.picker.minimumDate,Date(timeIntervalSince1970:1))
        date.configure(timestampMs:nil, mode:"time", style:"compact", disabled:false, min:nil, max:nil)
        XCTAssertFalse(date.choose.isHidden)
        XCTAssertEqual(date.choose.configuration?.title,"Choose a time")
        XCTAssertNil(date.picker.maximumDate)
        date.configure(timestampMs:1000, mode:"dateAndTime", style:"compact", disabled:true, min:nil, max:nil)
        XCTAssertEqual(date.picker.datePickerMode,.dateAndTime)
        XCTAssertFalse(date.picker.isEnabled)
    }
}
#endif
