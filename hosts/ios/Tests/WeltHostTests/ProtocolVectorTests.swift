import Foundation
import XCTest
@testable import WeltProtocol

private struct VectorFile: Decodable {
    let magic: UInt32
    let version: UInt32
    let vectors: [ProtocolVector]
}

private struct ProtocolVector: Decodable {
    let name: String
    let sequence: String
    let bytesBase64: String
    let expectOk: Bool
    let expectedErrorCode: String?
    let expectedRowIndex: Int?
    let expectedRootChildren: [UInt32]?
    let expectedNodeCount: Int?
    let expectedNodeCountAfter: Int?
    let expectedTextSlot2: String?
    let expectedSelectableSlot2: Bool?
    let expectedSlot1Children: [UInt32]?
}

final class ProtocolVectorTests: XCTestCase {
    func testSharedVectorsFromPackagesProtocol() throws {
        // Resolve packages/protocol/vectors/vectors.json relative to this test file
        let thisFile = URL(fileURLWithPath: #filePath)
        let repoRoot = thisFile
            .deletingLastPathComponent() // WeltHostTests
            .deletingLastPathComponent() // Tests
            .deletingLastPathComponent() // ios
            .deletingLastPathComponent() // hosts
            .deletingLastPathComponent() // repo root
        let vectorURL = repoRoot.appendingPathComponent("packages/protocol/vectors/vectors.json")
        let data = try Data(contentsOf: vectorURL)
        let doc = try JSONDecoder().decode(VectorFile.self, from: data)

        XCTAssertEqual(doc.magic, WeltProtocolConstants.magic)
        XCTAssertEqual(doc.version, WeltProtocolConstants.version)
        XCTAssertGreaterThanOrEqual(doc.vectors.count, 18)

        let mainState = WeltProtocolState()
        for v in doc.vectors {
            guard let bytes = Data(base64Encoded: v.bytesBase64) else {
                XCTFail("Invalid base64 in vector \(v.name)")
                continue
            }
            let state = v.sequence == "main" ? mainState : WeltProtocolState()
            let result = state.applyBuffer(bytes)

            if v.expectOk {
                switch result {
                case .success:
                    if let expectedRoot = v.expectedRootChildren {
                        XCTAssertEqual(state.rootChildren, expectedRoot, "rootChildren mismatch in \(v.name)")
                    }
                    if let expectedCount = v.expectedNodeCount {
                        XCTAssertEqual(state.nodes.count, expectedCount, "nodeCount mismatch in \(v.name)")
                    }
                    if let expectedText = v.expectedTextSlot2 {
                        XCTAssertEqual(state.nodes[2]?.text, expectedText, "text mismatch in \(v.name)")
                    }
                    if let expectedSel = v.expectedSelectableSlot2 {
                        XCTAssertEqual(state.nodes[2]?.selectable, expectedSel, "selectable mismatch in \(v.name)")
                    }
                    if let expectedS1 = v.expectedSlot1Children {
                        XCTAssertEqual(state.nodes[1]?.children, expectedS1, "slot1 children mismatch in \(v.name)")
                    }
                case .failure(let err):
                    XCTFail("Vector \(v.name) unexpectedly failed: \(err)")
                }
            } else {
                switch result {
                case .success:
                    XCTFail("Vector \(v.name) unexpectedly succeeded")
                case .failure(let err):
                    XCTAssertEqual(err.code, v.expectedErrorCode, "error code mismatch in \(v.name)")
                    XCTAssertEqual(err.rowIndex, v.expectedRowIndex, "rowIndex mismatch in \(v.name)")
                    if let countAfter = v.expectedNodeCountAfter {
                        XCTAssertEqual(state.nodes.count, countAfter, "atomic rollback failed in \(v.name)")
                    }
                }
            }
        }
    }

    func testFuzzedInputsNeverCrashSwiftDecoder() {
        var seed: UInt32 = 0x574C5443
        func nextU32() -> UInt32 {
            seed ^= seed << 13
            seed ^= seed >> 17
            seed ^= seed << 5
            return seed
        }
        var rejected = 0
        for _ in 0..<2_000 {
            let len = Int(nextU32() % 200)
            var bytes = [UInt8](repeating: 0, count: len)
            for j in 0..<len {
                bytes[j] = UInt8(nextU32() & 0xFF)
            }
            let state = WeltProtocolState()
            if case .failure = state.applyBuffer(Data(bytes)) {
                rejected += 1
                XCTAssertEqual(state.nodes.count, 0)
            }
        }
        XCTAssertGreaterThan(rejected, 1950)
    }
}
