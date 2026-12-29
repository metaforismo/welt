#if canImport(UIKit)
import XCTest
import UIKit
@testable import WeltHost

@MainActor final class WindowTests: XCTestCase {
    private func mount(_ screen: Screen) -> UIWindow {
        let window = UIWindow(frame: screen.root.bounds)
        window.rootViewController = UIViewController()
        window.rootViewController?.view.addSubview(screen.root)
        window.makeKeyAndVisible()
        return window
    }

    func testFocusOnCreateAndRelease() throws {
        #if targetEnvironment(macCatalyst)
        throw XCTSkip("Needs an application. Run on an iPhone simulator.")
        #endif
        let s = Screen(), window = mount(s)
        defer { window.isHidden = true }
        s.send(.props(1, ["focused": .bool(true)], create: .textField), .insert(1))
        let field = try s.view()
        XCTAssertTrue(field.isFirstResponder)
        s.send(.props(1, ["focused": .bool(false)]))
        XCTAssertFalse(field.isFirstResponder)
    }

    func testRepeatedCommand() throws {
        #if targetEnvironment(macCatalyst)
        throw XCTSkip("Needs an application. Run on an iPhone simulator.")
        #endif
        let s = Screen(), window = mount(s)
        defer { window.isHidden = true }
        s.send(.props(1, ["focused": .bool(true)], create: .textArea), .insert(1))
        let field = try s.view()
        XCTAssertTrue(field.resignFirstResponder())
        s.send(.props(1, ["placeholder": .string("Message")]))
        XCTAssertFalse(field.isFirstResponder)
        s.send(.props(1, ["focused": .bool(true)]))
        XCTAssertTrue(field.isFirstResponder)
    }

    func testHideBlursOnce() throws {
        #if targetEnvironment(macCatalyst)
        throw XCTSkip("Needs an application. Run on an iPhone simulator.")
        #endif
        let s = Screen(), window = mount(s)
        defer { window.isHidden = true }
        var count = 0
        s.tree.emitEvent = { _,_,name,_ in if name == "blur" { count += 1 } }
        s.send(Row(1,1,1), .insert(1), Row(1,2,6), Row(8,2,1), .insert(2,1))
        let field = try s.view(2)
        XCTAssertTrue(field.becomeFirstResponder())
        s.send(.hide(true))
        XCTAssertFalse(field.isFirstResponder)
        XCTAssertEqual(count, 1)
    }
}
#endif
