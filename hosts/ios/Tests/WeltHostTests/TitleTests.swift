#if canImport(UIKit)
import XCTest
import UIKit
@testable import WeltHost

final class TitleTests: XCTestCase {
    @MainActor func testStack() {
        let nav = WeltNavStackController(slot: 1, gen: 1)
        let first = WeltScreenViewController(slot: 2, gen: 1, screenKey: "list")
        let next = WeltScreenViewController(slot: 3, gen: 1, screenKey: "detail")
        first.configureTitle("List", large: true, back: "All")
        next.configureTitle("Detail", large: false, back: nil)
        XCTAssertEqual(first.navigationItem.backButtonTitle, "All")
        first.configureTitle("List", large: true, back: nil)
        XCTAssertNil(first.navigationItem.backButtonTitle)
        nav.syncScreens([first], animated: false)
        nav.syncScreens([first,next], animated: false)
        XCTAssertTrue(nav.navigationBar.prefersLargeTitles)
        XCTAssertEqual(first.navigationItem.largeTitleDisplayMode, .always)
        XCTAssertEqual(next.navigationItem.largeTitleDisplayMode, .never)
        first.configureTitle("List", large: false, back: nil)
        nav.syncScreens([first,next], animated: false)
        XCTAssertFalse(nav.navigationBar.prefersLargeTitles)
    }
}
#endif
