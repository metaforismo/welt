#if canImport(UIKit)
import XCTest
import UIKit
@testable import WeltHost

final class ShadowTests: XCTestCase {
    @MainActor func testShadow() {
        let v = WeltContainerView(frame: CGRect(x: 0, y: 0, width: 80, height: 40))
        v.weltShadow(.label, opacity: 1)
        XCTAssertNil(v.layer.shadowPath)
        v.backgroundColor = .systemBackground
        v.layer.cornerRadius = 8
        for mode in [UIUserInterfaceStyle.light, .dark] {
            v.overrideUserInterfaceStyle = mode
            v.bounds.size.width += 10
            v.layoutSubviews()
            XCTAssertEqual(v.layer.shadowColor, UIColor.label.resolvedColor(with:v.traitCollection).cgColor)
            XCTAssertEqual(v.layer.shadowPath?.boundingBoxOfPath,v.bounds)
            XCTAssertFalse(v.layer.shadowPath?.contains(.zero) ?? true)
        }
        v.weltShadow(nil,opacity:0)
        XCTAssertNil(v.layer.shadowPath)
        XCTAssertEqual(v.layer.shadowOpacity,0)
    }
}
#endif
