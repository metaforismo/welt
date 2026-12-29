#if canImport(UIKit)
import XCTest
import UIKit
@testable import WeltHost

final class BorderTests: XCTestCase {
    @MainActor func testShape() throws {
        let v = WeltContainerView(frame: CGRect(x: 0, y: 0, width: 80, height: 40))
        v.weltBorder(UIEdgeInsets(top: 0, left: 3, bottom: 0, right: 0), color: .label)
        let layer = try XCTUnwrap(v.layer.sublayers?.first as? CAShapeLayer)
        func contains(_ x: CGFloat, _ y: CGFloat) -> Bool {
            layer.path?.contains(CGPoint(x:x,y:y), using: .evenOdd) == true
        }
        XCTAssertEqual(layer.path?.boundingBoxOfPath,v.bounds)
        XCTAssertTrue(contains(2,20))
        XCTAssertFalse(contains(4,20))
        XCTAssertFalse(contains(79,20))
        v.layer.cornerRadius = 12
        v.layoutSubviews()
        XCTAssertFalse(contains(1,1))
        XCTAssertTrue(contains(2,12))
        XCTAssertFalse(contains(4,12))
        v.bounds.size.width = 120
        v.weltBorder(UIEdgeInsets(top: 1, left: 0, bottom: 1, right: 0), color: .label)
        v.layoutSubviews()
        XCTAssertEqual(layer.path?.boundingBoxOfPath,v.bounds)
        XCTAssertTrue(contains(50,0.5))
        XCTAssertTrue(contains(50,39.5))
        XCTAssertFalse(contains(0.5,20))
        v.overrideUserInterfaceStyle = .dark
        v.layoutSubviews()
        XCTAssertEqual(layer.fillColor,UIColor.label.resolvedColor(with:v.traitCollection).cgColor)
        v.weltBorder(UIEdgeInsets(top: 2, left: 2, bottom: 2, right: 2), color: .label)
        XCTAssertNil(layer.superlayer)
        XCTAssertEqual(v.layer.borderWidth,2)
        v.overrideUserInterfaceStyle = .light
        v.layoutSubviews()
        XCTAssertEqual(v.layer.borderColor,UIColor.label.resolvedColor(with:v.traitCollection).cgColor)
        v.weltBorder(.zero,color:nil)
        XCTAssertEqual(v.layer.borderWidth,0)
    }
}
#endif
