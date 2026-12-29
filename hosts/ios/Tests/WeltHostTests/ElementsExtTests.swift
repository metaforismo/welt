import Foundation
import XCTest
@testable import WeltHost
@testable import WeltProtocol

final class ElementsExtTests: XCTestCase {
    func testProtocolDecodesAllExtendedElementKindsAndRefusesUnknown37() {
        var rows: [[UInt32]] = []
        for kind in UInt32(22)...UInt32(36) {
            let slot = kind - 21
            rows.append([1, slot, 1, kind, 0, 0, 0, 0])
        }
        // Register extra event bits (load | error | message | cancel) on slot 2
        let extraMask: UInt32 = (1 << 22) | (1 << 23) | (1 << 24) | (1 << 25)
        rows.append([8, 2, 1, extraMask, 0, 0, 0, 0])

        var data = Data()
        func putU32(_ v: UInt32) {
            var le = v.littleEndian
            withUnsafeBytes(of: &le) { data.append(contentsOf: $0) }
        }
        let header: [UInt32] = [
            WeltProtocolConstants.magic,
            WeltProtocolConstants.version,
            1, 0,
            UInt32(rows.count), 32,
            UInt32(32 + rows.count * 32), 0,
        ]
        for w in header { putU32(w) }
        for r in rows { for w in r { putU32(w) } }

        let state = WeltProtocolState()
        switch state.applyBuffer(data) {
        case .failure(let err):
            XCTFail("Expected valid extended elements commit, got \(err)")
        case .success:
            XCTAssertEqual(state.nodes.count, 15)
            XCTAssertEqual(state.nodes[1]?.kind, .canvas)
            XCTAssertEqual(state.nodes[14]?.kind, .gauge)
            XCTAssertEqual(state.nodes[15]?.kind, .icon)
            XCTAssertEqual(state.nodes[2]?.eventMaskLo, extraMask)
        }

        // Unknown element kind 37 must be refused atomically
        var bad = Data()
        func putBad(_ v: UInt32) {
            var le = v.littleEndian
            withUnsafeBytes(of: &le) { bad.append(contentsOf: $0) }
        }
        for w in [WeltProtocolConstants.magic, 1, 2, 0, 1, 32, 64, 0] as [UInt32] { putBad(w) }
        for w in [1, 99, 1, 37, 0, 0, 0, 0] as [UInt32] { putBad(w) }
        if case .failure(let err) = state.applyBuffer(bad) {
            XCTAssertEqual(err.code, "UNKNOWN_ELEMENT_KIND")
        } else {
            XCTFail("Expected UNKNOWN_ELEMENT_KIND for kind 37")
        }
    }

    func testCanvasCommandParserHandlesValidAndRejectsInvalidOps() {
        let json = """
        [
          {"op":"setFillStyle","color":"#ff3b30"},
          {"op":"fillRect","x":10,"y":12,"width":80,"height":30},
          {"op":"arc","x":50,"y":50,"radius":20,"startAngle":0,"endAngle":6.283},
          {"op":"fillText","text":"Hi","x":4,"y":20}
        ]
        """
        let cmds = WeltCanvasCommand.parseList(json: json)
        XCTAssertEqual(cmds.count, 4)
        XCTAssertEqual(cmds[0].op, "setFillStyle")
        XCTAssertEqual(cmds[1].numbers.count, 4)

        // Malformed JSON safely yields empty list without crashing
        XCTAssertTrue(WeltCanvasCommand.parseList(json: "{not valid").isEmpty)
    }
}

#if canImport(UIKit)
import UIKit
extension ElementsExtTests {
    @MainActor func testSymbolKeepsRotation() throws {
        let s = Screen()
        s.send(.props(1, ["name":.string("chevron.right"),"rotation":.int32(90)],create:.icon),.insert(1))
        let image = try XCTUnwrap(s.view() as? UIImageView)
        XCTAssertNotNil(image.image)
        XCTAssertFalse(image.isAccessibilityElement)
        s.send(.props(1,["weight":.string("bold")]))
        XCTAssertEqual(image.transform.b,1,accuracy:0.001)
        s.send(.props(1,["name":.string("no.such.welt.symbol")]))
        XCTAssertNil(image.image)
    }
}
#endif

#if canImport(UIKit)
extension ElementsExtTests {
    @MainActor func testPressSubscription() throws {
        let s = Screen()
        s.send(.props(1,["accessibilityLabel":.string("Link")],create:.text),.insert(1),Row(8,1,1 | (3 << 26)))
        let view = try s.view()
        XCTAssertTrue(view.gestureRecognizers?.contains { $0 is WeltPress } == true)
        s.send(Row(8,1,1))
        XCTAssertFalse(view.gestureRecognizers?.contains { $0 is WeltPress } == true)
    }
}
#endif
