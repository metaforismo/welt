import Foundation
import XCTest
@testable import WeltHost
@testable import WeltProtocol

final class MotionAndCwhtTests: XCTestCase {
    func testSpringPhysicsConvergenceAndInterruptedVelocityContinuity() {
        // Underdamped spring: response=0.35s, damping=0.75 from 0 -> 200
        let spec = WeltSpringSpec(response: 0.35, dampingFraction: 0.75)
        var track = WeltAnimatedScalar(value: 0)
        track.animate(to: 200, transition: .spring(spec), at: 0, reduceMotion: false)

        // Advance to t = 0.08s mid-flight
        let midPos = track.sample(at: 0.08)
        let midVel = track.velocity(at: 0.08)
        XCTAssertGreaterThan(midPos, 10)
        XCTAssertLessThan(midPos, 190)
        XCTAssertGreaterThan(midVel, 50, "Mid-flight spring must carry positive velocity")

        // Interrupt mid-flight back to 0: position and velocity at t=0.08 must be continuous!
        track.animate(to: 0, transition: .spring(spec), at: 0.08, reduceMotion: false)
        let afterInterruptPos = track.sample(at: 0.08)
        let afterInterruptVel = track.velocity(at: 0.08)
        XCTAssertEqual(afterInterruptPos, midPos, accuracy: 0.001)
        XCTAssertEqual(afterInterruptVel, midVel, accuracy: 0.01)

        // Immediately after interruption (t=0.088s), inertia carries it slightly forward before reversing!
        let nextPos = track.sample(at: 0.088)
        XCTAssertGreaterThan(nextPos, midPos, "Interrupted spring must keep momentum before reversing")

        // Settles cleanly to 0 by t = 2.0s
        let settled = track.sample(at: 2.0)
        XCTAssertEqual(settled, 0, accuracy: 0.05)
        XCTAssertTrue(track.isSettled(at: 2.0))
    }

    func testTimingCurvesAndReduceMotionAutomaticSuppression() {
        var track = WeltAnimatedScalar(value: 0)
        track.animate(
            to: 100,
            transition: .timing(WeltTimingSpec(duration: 0.4, easing: .cubicBezier(0.25, 0.1, 0.25, 1.0))),
            at: 0,
            reduceMotion: false
        )
        let mid = track.sample(at: 0.2)
        XCTAssertGreaterThan(mid, 50)
        XCTAssertLessThan(mid, 95)
        XCTAssertEqual(track.sample(at: 0.4), 100, accuracy: 0.001)

        // Reduce Motion automatically collapses spatial transitions to instant without app code
        var spatialTrack = WeltAnimatedScalar(value: 0, isSpatial: true)
        spatialTrack.animate(
            to: 150,
            transition: .spring(WeltSpringSpec(response: 0.5, dampingFraction: 0.6)),
            at: 0,
            reduceMotion: true
        )
        XCTAssertEqual(spatialTrack.sample(at: 0.001), 150, accuracy: 0.001)
        XCTAssertTrue(spatialTrack.isSettled(at: 0.001))

        // Non-spatial opacity still gently crossfades (capped <= 0.12s, zero bounce) under Reduce Motion
        var opacityTrack = WeltAnimatedScalar(value: 0, isSpatial: false)
        opacityTrack.animate(
            to: 1,
            transition: .spring(WeltSpringSpec(response: 0.5, dampingFraction: 0.5)),
            at: 0,
            reduceMotion: true
        )
        XCTAssertGreaterThan(opacityTrack.sample(at: 0.05), 0.1)
        XCTAssertLessThan(opacityTrack.sample(at: 0.05), 0.95)
        XCTAssertEqual(opacityTrack.sample(at: 0.15), 1.0, accuracy: 0.001)
    }

    func testScrollAndFingerInterpolationMatchesClampedAndExtendedRanges() {
        let clamped = WeltMotionInterpolation(
            inputRange: [0, 100, 200],
            outputRange: [1.0, 0.85, 0.5],
            extrapolate: .clamp
        )
        XCTAssertEqual(clamped.evaluate(-50), 1.0, accuracy: 0.0001)
        XCTAssertEqual(clamped.evaluate(50), 0.925, accuracy: 0.0001)
        XCTAssertEqual(clamped.evaluate(150), 0.675, accuracy: 0.0001)
        XCTAssertEqual(clamped.evaluate(350), 0.5, accuracy: 0.0001)

        let extended = WeltMotionInterpolation(
            inputRange: [0, 100],
            outputRange: [0, 50],
            extrapolate: .extend
        )
        XCTAssertEqual(extended.evaluate(200), 100, accuracy: 0.0001)
        XCTAssertEqual(extended.evaluate(-40), -20, accuracy: 0.0001)
    }

    func testCwhtBundleDecodeEvaluateAndRejectMalformed() {
        // Build a valid CWHT v1 binary bundle with 2 themes + 1 table + 2 variants
        var data = Data()
        func appendU16(_ v: UInt16) {
            var le = v.littleEndian
            withUnsafeBytes(of: &le) { data.append(contentsOf: $0) }
        }
        func appendI16(_ v: Int16) {
            var le = v.littleEndian
            withUnsafeBytes(of: &le) { data.append(contentsOf: $0) }
        }
        func appendU32(_ v: UInt32) {
            var le = v.littleEndian
            withUnsafeBytes(of: &le) { data.append(contentsOf: $0) }
        }
        func appendF32(_ v: Float) {
            appendU32(v.bitPattern)
        }

        // Reserve 24-byte header
        data.append(Data(repeating: 0, count: 24))

        // Theme 0: "light" (5 bytes -> pad 3 bytes to 8)
        appendU16(0)
        data.append(0) // scheme light
        data.append(5)
        data.append(contentsOf: "light".utf8)
        data.append(contentsOf: [0, 0, 0])

        // Theme 1: "dark" (4 bytes -> pad 0)
        appendU16(1)
        data.append(1) // scheme dark
        data.append(4)
        data.append(contentsOf: "dark".utf8)

        // Table 7 header (16 bytes)
        appendU16(7)    // tableId
        appendU16(2)    // variantCount
        appendU16(2)    // baseRecordCount
        appendU16(0x03) // flags: fontScale minHeight + native transition
        appendU32(0x0F) // depsMask
        appendU16(220)  // motionDurationMs
        appendI16(64)   // motionBounceQ8 = 0.25

        // Base records: minHeight=44px, opacity=1.0
        appendU16(15); data.append(1); data.append(0); appendF32(44.0)
        appendU16(50); data.append(5); data.append(0); appendF32(1.0)

        // Variant 1: dark mode (rank 10) -> backgroundColor = #1C1C1EFF
        appendU16(0)       // stateMask
        appendU16(0x0002)  // envMask: dark
        appendU16(0)       // minWidth
        appendU16(0)       // maxWidth
        appendU16(0xFFFF)  // themeId: ANY
        appendU16(0)       // variantFlags
        appendU32(10)      // rank
        appendU16(1)       // recordCount
        appendU16(0)       // reserved
        appendU16(42); data.append(4); data.append(0); appendU32(0x1C1C1EFF)

        // Variant 2: pressed (rank 20) -> opacity = 0.65
        appendU16(0x0002)  // stateMask: press
        appendU16(0)       // envMask
        appendU16(0)       // minWidth
        appendU16(0)       // maxWidth
        appendU16(0xFFFF)  // themeId: ANY
        appendU16(0)       // variantFlags
        appendU32(20)      // rank
        appendU16(1)       // recordCount
        appendU16(0)       // reserved
        appendU16(50); data.append(5); data.append(0); appendF32(0.65)

        // Patch 24-byte header
        let total = UInt32(data.count)
        let hdrValues: [UInt32] = [0x54485743, 1, 0, 2, 1, total]
        for (idx, val) in hdrValues.enumerated() {
            var le = val.littleEndian
            withUnsafeBytes(of: &le) { bytes in
                data.replaceSubrange((idx * 4)..<(idx * 4 + 4), with: bytes)
            }
        }

        let res = WeltCwhtBundle.decode(data)
        switch res {
        case .failure(let err):
            XCTFail("Expected valid CWHT bundle, got error: \(err)")
        case .success(let bundle):
            XCTAssertEqual(bundle.themes.count, 2)
            XCTAssertEqual(bundle.tables.count, 1)
            let eval = bundle.evaluate(
                tableId: 7,
                themeId: 1,
                stateBits: WeltCwhtStateBit.press,
                envBits: WeltCwhtEnvBit.dark | WeltCwhtEnvBit.ios,
                viewportWidth: 393,
                containerWidth: 393,
                fontScale: 1.5
            )
            XCTAssertNotNil(eval)
            XCTAssertEqual(eval?.records[15]?.floatValue ?? 0, 66.0, accuracy: 0.01)
            XCTAssertEqual(eval?.records[42]?.uintValue, 0x1C1C1EFF)
            XCTAssertEqual(eval?.records[50]?.floatValue ?? 0, 0.65, accuracy: 0.001)
            XCTAssertEqual(eval?.shouldAnimate, true)

            // Reduced motion disables CWHT animation automatically
            let evalReduced = bundle.evaluate(
                tableId: 7,
                themeId: 1,
                stateBits: WeltCwhtStateBit.press,
                envBits: WeltCwhtEnvBit.dark | WeltCwhtEnvBit.reduced,
                viewportWidth: 393,
                containerWidth: 393,
                fontScale: 1.0
            )
            XCTAssertEqual(evalReduced?.shouldAnimate, false)
        }

        // Malformed inputs never crash
        XCTAssertTrue({ if case .failure = WeltCwhtBundle.decode(Data([1, 2, 3])) { return true }; return false }())
        var bad = data
        bad[0] ^= 0xFF
        XCTAssertTrue({ if case .failure = WeltCwhtBundle.decode(bad) { return true }; return false }())
    }

    func testNativeMotionRunsAt60FpsWhileJSCThreadIsBlockedFor2Seconds() {
        let engine = WeltJSEngine(isDevelopment: false)
        engine.start()
        defer { engine.stop() }

        let jsBlockedExp = expectation(description: "JS blocked for 2 seconds")
        let jsThreadStartedSem = DispatchSemaphore(value: 0)
        var jsBlockDurationMs: Double = 0

        // Kick off a synchronous 2000ms busy-block on the dedicated JSC thread
        engine.performOnJSThread {
            jsThreadStartedSem.signal()
        }
        jsThreadStartedSem.wait()

        engine.evaluate(
            script: """
            const t0 = performance.now();
            while (performance.now() - t0 < 2050) { /* block JS thread for 2s */ }
            String(performance.now() - t0);
            """,
            sourceURL: "block-js.js"
        ) { res in
            if case .success(let s) = res {
                jsBlockDurationMs = Double(s) ?? 0
            }
            jsBlockedExp.fulfill()
        }

        // Simultaneously step native spring motion on a separate UI queue at 60 Hz for 2 seconds
        var track = WeltAnimatedScalar(value: 0)
        let spec = WeltSpringSpec(response: 1.6, dampingFraction: 0.55)
        let start = CFAbsoluteTimeGetCurrent()
        track.animate(to: 300, transition: .spring(spec), at: 0, reduceMotion: false)

        var frameTimestamps: [Double] = []
        var sampledValues: [Double] = []
        let uiExp = expectation(description: "Native 60Hz ticks during JS block")
        let timer = DispatchSource.makeTimerSource(queue: DispatchQueue.global(qos: .userInteractive))
        timer.schedule(deadline: .now(), repeating: .microseconds(16_667), leeway: .microseconds(500))
        timer.setEventHandler {
            let elapsed = CFAbsoluteTimeGetCurrent() - start
            frameTimestamps.append(elapsed)
            sampledValues.append(track.sample(at: elapsed))
            if elapsed >= 2.0 {
                timer.cancel()
                uiExp.fulfill()
            }
        }
        timer.resume()

        wait(for: [uiExp, jsBlockedExp], timeout: 6.0)

        XCTAssertGreaterThanOrEqual(jsBlockDurationMs, 2000.0, "JS thread must have been blocked >= 2000 ms")
        XCTAssertGreaterThanOrEqual(frameTimestamps.count, 110, "Expected ~120 frames during 2s JS block, got \(frameTimestamps.count)")
        let span = (frameTimestamps.last ?? 0) - (frameTimestamps.first ?? 0)
        let fps = Double(frameTimestamps.count - 1) / max(0.001, span)
        XCTAssertGreaterThanOrEqual(fps, 55.0, "Expected >= 55 fps (target 60) while JS blocked, got \(fps)")
        // Verify motion actually progressed smoothly across frames
        XCTAssertGreaterThan((sampledValues.last ?? 0) - (sampledValues.first ?? 0), 100.0)
    }
}
