#if canImport(UIKit)
import XCTest
import UIKit
import Network
@testable import WeltHost
import WeltProtocol

private final class Probe: WeltJSEngineDelegate {
    let done = XCTestExpectation(description: "Fetch completed")
    var output = ""
    func jsEngine(_ engine: WeltJSEngine, didLog level: String, message: String) {
        output = message
        done.fulfill()
    }
    func jsEngine(_ engine: WeltJSEngine, didEncounterError error: WeltJSError) {
        XCTFail(error.message)
    }
    func jsEngine(_ engine: WeltJSEngine, didReceiveCommit data: Data) -> (code: String, rowIndex: Int, reason: String)? { nil }
}

final class ViewTests: XCTestCase {
    private func probeHTTP(headers: String, script: String) throws -> (URL, String) {
        let options = NWParameters.tcp
        options.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: .any)
        let listener = try NWListener(using: options)
        let ready = expectation(description: "Loopback ready")
        listener.stateUpdateHandler = { if case .ready = $0 { ready.fulfill() } }
        var count = 0
        func receive(_ connection: NWConnection, _ buffer: Data = Data()) {
            connection.receive(minimumIncompleteLength: 1, maximumLength: 16384) { data, _, _, _ in
                guard let data, !data.isEmpty, buffer.count < 32768 else { return }
                let bytes = buffer + data
                let request = String(decoding: bytes, as: UTF8.self)
                let lines = request.components(separatedBy: "\r\n")
                let length = lines.first { $0.lowercased().hasPrefix("content-length:") }
                    .flatMap { Int($0.dropFirst(15).trimmingCharacters(in: .whitespaces)) } ?? 0
                guard let split = request.range(of: "\r\n\r\n"), request[split.upperBound...].utf8.count >= length else {
                    receive(connection, bytes)
                    return
                }
                count += 1
                let body = "\(count)-\(request.contains("session=abc"))-\(length)-\(request[split.upperBound...])"
                let response = "HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Length: \(body.utf8.count)\r\n\(headers)\r\n\r\n\(body)"
                connection.send(content: Data(response.utf8), completion: .contentProcessed { _ in connection.cancel() })
            }
        }
        listener.newConnectionHandler = { connection in
            connection.start(queue: .main)
            receive(connection)
        }
        listener.start(queue: .main)
        defer { listener.cancel() }
        wait(for: [ready], timeout: 5)
        let port = try XCTUnwrap(listener.port)
        let url = try XCTUnwrap(URL(string: "http://127.0.0.1:\(port)/\(UUID().uuidString)"))
        let engine = WeltJSEngine()
        let probe = Probe()
        engine.delegate = probe
        engine.start()
        defer { engine.stop() }
        engine.evaluate(script: """
          (async () => {
            const url = '\(url.absoluteString)';
            \(script)
          })().catch(e=>console.log(String(e)));
          """)
        wait(for: [probe.done], timeout: 10)
        return (url, probe.output)
    }

    func testRequestBodies() throws {
        let (_, output) = try probeHTTP(headers: "Cache-Control: no-store", script: """
          const bodies = [await (await fetch(url)).text()];
          for (const body of ["", "hello", "null"]) {
            bodies.push(await (await fetch(url,{method:"POST",body})).text());
          }
          for (const method of ["GET","HEAD"]) {
            try { await fetch(url,{method,body:""}); }
            catch(e) { bodies.push(e instanceof TypeError && e.message); }
          }
          console.log(bodies.join("|"));
          """)
        let reason = "Request with GET/HEAD method cannot have body."
        XCTAssertEqual(output, "1-false-0-|2-false-0-|3-false-5-hello|4-false-4-null|\(reason)|\(reason)")
    }
    private func fetchPair(headers: String, app: Bool) throws -> (URL, String) {
        try probeHTTP(headers: headers, script: """
            const headers = \(app ? "{'X-Welt-App':'test'}" : "{}");
            const first = await fetch(url,{headers});
            const second = await fetch(url,{headers});
            console.log(JSON.stringify([first.headers.has('set-cookie'),first.headers.get('set-cookie'),
              first.headers.get('set-cookie2'),await first.text(),await second.text()]));
            """)
    }

    func testCookieNamesWithoutValues() throws {
        let (url, output) = try fetchPair(headers: "Set-Cookie: session=abc; HttpOnly\r\nSet-Cookie2: other=abc\r\nCache-Control: no-store", app: true)
        for cookie in HTTPCookieStorage.shared.cookies(for: url) ?? [] where cookie.value == "abc" {
            HTTPCookieStorage.shared.deleteCookie(cookie)
        }
        XCTAssertFalse(output.contains("abc"))
        XCTAssertTrue(output.hasPrefix("[true,null,null,"))
        XCTAssertTrue(output.contains("2-true"), output)
    }
    func testAppCache() throws {
        for app in [true, false] {
            let (url, output) = try fetchPair(headers: "Cache-Control: max-age=600", app: app)
            var request = URLRequest(url: url)
            if app { request.setValue("test", forHTTPHeaderField: "X-Welt-App") }
            let cached = URLCache.shared.cachedResponse(for: request)
            XCTAssertEqual(output.contains("2-false"), app, output)
            XCTAssertEqual(cached == nil, app)
            URLCache.shared.removeCachedResponse(for: request)
        }
    }
}
#endif
