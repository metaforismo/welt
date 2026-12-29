#if canImport(UIKit)
import XCTest
import AVFoundation
@testable import WeltHost

final class MediaTests: XCTestCase {
    @MainActor func testPlayback() async throws {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString+".mov")
        defer { try? FileManager.default.removeItem(at: url) }
        let writer = try AVAssetWriter(outputURL: url, fileType: .mov)
        let input = AVAssetWriterInput(mediaType: .video, outputSettings: [
            AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey:64, AVVideoHeightKey:64])
        let frames = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput:input, sourcePixelBufferAttributes:nil)
        writer.add(input)
        XCTAssertTrue(writer.startWriting())
        writer.startSession(atSourceTime:.zero)
        var buffer: CVPixelBuffer?
        CVPixelBufferCreate(nil,64,64,kCVPixelFormatType_32BGRA,nil,&buffer)
        for i in 0..<4 {
            let deadline = Date().addingTimeInterval(3)
            while !input.isReadyForMoreMediaData, Date() < deadline { try await Task.sleep(nanoseconds:10_000_000) }
            guard input.isReadyForMoreMediaData else { return XCTFail("Movie writer stalled") }
            XCTAssertTrue(frames.append(try XCTUnwrap(buffer),withPresentationTime:CMTime(value:Int64(i),timescale:4)))
        }
        writer.endSession(atSourceTime:CMTime(value:1,timescale:1))
        input.markAsFinished()
        await writer.finishWriting()
        XCTAssertEqual(writer.status,.completed)
        let view = WeltVideoView()
        let ready = expectation(description:"metadata")
        let ended = expectation(description:"loop")
        let error = expectation(description:"safe error")
        var didEnd = false
        view.weltEmit = { _,_,name,payload in
            if name == "error" {
                XCTAssertFalse(payload.contains(url.absoluteString))
                error.fulfill()
            } else if payload.contains("loadedmetadata") {
                let info = try? JSONSerialization.jsonObject(with: Data(payload.utf8)) as? [String:Any]
                XCTAssertEqual(info?["duration"] as? Double ?? 0,1,accuracy:0.05)
                ready.fulfill()
            } else if payload.contains("ended") && !didEnd { didEnd = true; ended.fulfill() }
        }
        func play(_ paused: Bool) {
            view.configure(source:url.absoluteString,paused:paused,muted:true,loop:true,rate:1,resizeMode:nil)
        }
        play(true)
        await fulfillment(of:[ready],timeout:5)
        weak var player = view.player
        view.seek(0.5)
        try await Task.sleep(nanoseconds:300_000_000)
        XCTAssertEqual(player?.currentTime().seconds ?? 0,0.5,accuracy:0.05)
        play(false)
        await fulfillment(of:[ended],timeout:5)
        try await Task.sleep(nanoseconds:200_000_000)
        XCTAssertGreaterThan(player?.rate ?? 0,0)
        play(true)
        let time = player?.currentTime().seconds ?? -1
        try await Task.sleep(nanoseconds:200_000_000)
        XCTAssertEqual(player?.currentTime().seconds ?? -2,time,accuracy:0.05)
        view.stop()
        XCTAssertNil(view.player)
        view.configure(source:url.absoluteString+"-missing",paused:true,muted:true,loop:false,rate:1,resizeMode:nil)
        await fulfillment(of:[error],timeout:5)
        XCTAssertNil(player)
    }
}
#endif
