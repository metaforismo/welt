#if canImport(UIKit)
import XCTest
import UIKit
@testable import WeltHost

final class SheetTests: XCTestCase {
    func testJSON() throws {
        let value = "quote \" slash \\ line\n🚀"
        let data = Data(weltJSON(["value":value]).utf8)
        XCTAssertEqual(try JSONSerialization.jsonObject(with:data) as? [String:String], ["value":value])
    }

    @MainActor func testCancel() {
        let vc = WeltSheetViewController(slot: 4, gen: 1, sheetKey: "a", detentNames: ["medium"], grabberVisible: false)
        let presentation = UIPresentationController(presentedViewController: vc, presenting: UIViewController())
        var keys: [String] = []
        vc.onCancel = { keys.append($0) }
        vc.update(key: "new", detents: ["medium"], grabber: false, cancel: true)
        XCTAssertTrue(vc.isModalInPresentation)
        vc.presentationControllerDidAttemptToDismiss(presentation)
        XCTAssertEqual(keys, ["new"])
        vc.update(key: "last", detents: ["large"], grabber: true, cancel: false)
        XCTAssertFalse(vc.isModalInPresentation)
        vc.presentationControllerDidAttemptToDismiss(presentation)
        XCTAssertEqual(keys, ["new"])
    }
}
#endif
