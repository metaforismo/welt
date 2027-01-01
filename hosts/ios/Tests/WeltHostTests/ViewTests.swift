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

private extension Data {
    mutating func put<T: FixedWidthInteger>(_ value: T) {
        var le = value.littleEndian
        Swift.withUnsafeBytes(of: &le) { append(contentsOf: $0) }
    }
}

struct Row {
    var words: [UInt32]
    var payload: Data
    init(_ op: UInt32, _ slot: UInt32, _ a: UInt32 = 0, _ b: UInt32 = 0, _ c: UInt32 = 0, data: Data = Data()) {
        words = [op, slot, 1, a, b, c]
        payload = data
    }
    static func insert(_ slot: UInt32, _ parent: UInt32 = 0) -> Row {
        Row(3, slot, parent, parent == 0 ? 0 : 1, .max)
    }
    static func props(_ slot: UInt32, _ props: [String: WeltPropValue], create: WeltElementKind? = nil) -> Row {
        var data = Data()
        data.put(UInt32(props.count))
        for (key, value) in props {
            data.put(UInt16(key.utf8.count))
            var bytes = Data()
            switch value {
            case .null: data.put(UInt16(0))
            case .bool(let v): data.put(UInt16(1)); bytes.append(v ? 1 : 0)
            case .int32(let v): data.put(UInt16(2)); bytes.put(v)
            case .string(let v): data.put(UInt16(4)); bytes.put(UInt32(v.utf8.count)); bytes.append(contentsOf: v.utf8)
            default: preconditionFailure("Unsupported test value")
            }
            data.append(contentsOf: key.utf8)
            data.append(bytes)
        }
        return Row(create == nil ? 2 : 1, slot, create?.rawValue ?? 0, data: data)
    }
    static func opacity(_ value: Float) -> Row {
        var data = Data([50,0,5,0])
        data.put(value.bitPattern)
        return Row(7, 1, data: data)
    }
    static func hide(_ hidden: Bool) -> Row {
        Row(7, 1, data: Data([1,0,3,0,hidden ? 2 : 0,0,0,0]))
    }
}

@MainActor final class Screen {
    let tree = WeltViewTree()
    let root = UIView(frame: CGRect(x: 0, y: 0, width: 393, height: 852))
    var seq: UInt32 = 0
    init() { tree.rootContainerView = root }
    func view(_ slot: UInt32 = 1) throws -> UIView { try XCTUnwrap(tree.view(forSlot: slot)) }
    func send(_ rows: Row...) {
        seq += 1
        var data = Data(), payload = Data()
        let header: [UInt32] = [WeltProtocolConstants.magic, WeltProtocolConstants.version, seq, 0,
            UInt32(rows.count), 32, UInt32(32 + rows.count * 32), UInt32(rows.reduce(0) { $0 + $1.payload.count })]
        for word in header { data.put(word) }
        for row in rows {
            for word in row.words { data.put(word) }
            data.put(row.payload.isEmpty ? UInt32(0) : UInt32(payload.count))
            data.put(UInt32(row.payload.count))
            payload.append(row.payload)
        }
        data.append(payload)
        XCTAssertNil(tree.applyCommit(data))
    }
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
    @MainActor func testHidden() throws {
        let s = Screen()
        s.send(Row(1,1,1), .insert(1), Row(1,2,11), .insert(2,1))
        let parent = try s.view()
        final class Field: UITextField {
            var resigns = 0
            override var isFirstResponder: Bool { resigns == 0 }
            override func resignFirstResponder() -> Bool { resigns += 1; return true }
        }
        let field = Field()
        parent.addSubview(field)
        s.send(.hide(true))
        XCTAssertTrue(parent.isHidden)
        XCTAssertEqual(field.resigns, 1)
        XCTAssertFalse((s.root.accessibilityElements as? [UIView] ?? []).contains(parent))
        s.send(.hide(false))
        XCTAssertFalse(parent.isHidden)
    }

    @MainActor func testOpacity() throws {
        let s = Screen()
        s.send(Row(1,1,1), .opacity(0.25), .insert(1))
        let view = try XCTUnwrap(s.view() as? WeltContainerView)
        XCTAssertEqual(view.alpha, 0.25, accuracy: 0.01)
        s.send(.opacity(0.5))
        XCTAssertEqual(view.alpha, 0.5, accuracy: 0.01)
        view.isDisabled = true
        s.send(.opacity(1))
        XCTAssertEqual(view.alpha, 0.45, accuracy: 0.01)
        view.isDisabled = false
        XCTAssertEqual(view.alpha, 1, accuracy: 0.01)
    }

    @MainActor func testWidthClass() throws {
        let s = Screen()
        var bundle = Data()
        let words: [UInt32] = [0x54485743,1,0,2,1,76, 0,0x10001, 0x10007,0,0,0, 0,500,65535,1,1, 0x30001,2]
        for word in words { bundle.put(word) }
        XCTAssertNil(s.tree.loadCwhtBundle(bundle))
        s.send(.props(1, ["cwhtTableId":.int32(7)], create:.view), .insert(1), Row(1,2,11), .insert(2,1))
        let parent = try s.view()
        XCTAssertFalse(parent.isHidden)
        s.tree.layoutNow(bounds: CGSize(width: 600, height: 852))
        XCTAssertTrue(parent.isHidden)
        s.tree.layoutNow(bounds: CGSize(width: 393, height: 852))
        XCTAssertFalse(parent.isHidden)
    }

    @MainActor func testFlightEnds() {
        let v = UIView()
        v.weltSetHidden(.flight, true)
        v.weltSetHidden(.style, false)
        XCTAssertTrue(v.isHidden)
        v.weltSetHidden(.flight, false)
        XCTAssertFalse(v.isHidden)
    }

    @MainActor func testFlightCancellation() throws {
        let s = Screen()
        s.send(Row(1,1,1), .insert(1))
        let dest = try s.view()
        let overlay = UIView()
        s.root.addSubview(overlay)
        dest.weltSetHidden(.flight, true)
        dest.weltOnFlightCancellation { overlay.removeFromSuperview() }
        s.send(.hide(true))
        XCTAssertNil(overlay.superview)
        XCTAssertTrue(dest.isHidden)
        s.send(.hide(false))
        XCTAssertFalse(dest.isHidden)
    }

    @MainActor func testFlightReset() {
        let v = UIView()
        v.weltSetHidden(.style, true)
        v.weltSetHidden(.flight, true)
        v.weltSetHidden(.flight, false)
        XCTAssertTrue(v.isHidden)
        v.weltSetHidden(.style, false)
        XCTAssertFalse(v.isHidden)
    }
}
#endif

#if canImport(UIKit)
extension ViewTests {
    func testAbortAndBytes() throws {
        let (_, output) = try probeHTTP(headers:"Cache-Control: no-store",script:"""
          const c = new AbortController(), signal = AbortSignal.any([c.signal]);
          c.abort();
          const log = [];
          try { await fetch(url,{signal}); } catch(e) { log.push(e.name); }
          try { signal.throwIfAborted(); } catch(e) { log.push(e === signal.reason); }
          const r = await fetch(url,{method:"POST",body:new Uint8Array([65,66])});
          const chunks = [];
          for await (const bytes of r.body) chunks.push(...bytes);
          log.push(String.fromCharCode(...chunks));
          for (const method of ["text","json","arrayBuffer"]) {
            try { await r[method](); } catch(e) { log.push(e.name); }
          }
          const form = new FormData();
          form.append("file",new Blob(["hello"]),"file.txt");
          const blob = await (await fetch(url,{method:"POST",body:form})).blob();
          log.push((await blob.text()).includes("file.txt"));
          console.log(log.join("|"));
          """)
        XCTAssertEqual(output,"AbortError|true|1-false-2-AB|TypeError|TypeError|TypeError|true")
    }

    func testStreamAndTimeout() throws {
        let config = NWParameters.tcp
        config.requiredLocalEndpoint = .hostPort(host:"127.0.0.1",port:.any)
        let listener = try NWListener(using:config)
        let ready = expectation(description:"ready")
        listener.stateUpdateHandler = { if case .ready = $0 { ready.fulfill() } }
        var requests = 0
        listener.newConnectionHandler = { connection in
            connection.start(queue:.main)
            connection.receive(minimumIncompleteLength:1,maximumLength:8192) { data,_,_,_ in
                guard data != nil else { return }
                requests += 1
                let head = "HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Type: application/x-ndjson\r\nX-Content-Type-Options: nosniff\r\nContent-Length: 13\r\n\r\nPending\n"
                connection.send(content:Data(head.utf8),completion:.contentProcessed { _ in
                    DispatchQueue.main.asyncAfter(deadline:.now()+0.2) {
                        connection.send(content:Data("value".utf8),completion:.contentProcessed { _ in connection.cancel() })
                    }
                })
            }
        }
        listener.start(queue:.main)
        defer { listener.cancel() }
        wait(for:[ready],timeout:5)
        let port = try XCTUnwrap(listener.port)
        let engine = WeltJSEngine(), probe = Probe()
        engine.delegate = probe
        engine.start()
        defer { engine.stop() }
        engine.evaluate(script:"""
          (async()=>{
            const url = "http://127.0.0.1:\(port)/";
            const r = await fetch(url), reader = r.body.getReader(), d = new TextDecoder();
            const first = d.decode((await reader.read()).value).trim(), start = Date.now();
            const second = d.decode((await reader.read()).value);
            const delay = Date.now()-start;
            try { await (await fetch(url,{signal:AbortSignal.timeout(80)})).text(); }
            catch(e) { console.log([first,second,delay>100,e.name].join("|")); }
          })().catch(e=>console.log(String(e)));
          """)
        wait(for:[probe.done],timeout:5)
        XCTAssertEqual(probe.output,"Pending|value|true|TimeoutError")
        XCTAssertEqual(requests,2)
    }
}
#endif

#if canImport(UIKit)
extension ViewTests {
    func testReuseUploadAndCancel() throws {
        let options = NWParameters.tcp
        options.requiredLocalEndpoint = .hostPort(host:"127.0.0.1",port:.any)
        let listener = try NWListener(using:options)
        let ready = expectation(description:"ready")
        let closed = expectation(description:"cancel closes connection")
        var connections = 0, requests = 0, uploaded = 0
        listener.stateUpdateHandler = { if case .ready = $0 { ready.fulfill() } }
        func receive(_ connection: NWConnection, _ header: Data = Data(), _ remaining: Int? = nil) {
            connection.receive(minimumIncompleteLength:1,maximumLength:65536) { data,_,_,_ in
                guard let data, !data.isEmpty else { return }
                let left: Int
                if let remaining { left = remaining - data.count }
                else {
                    let bytes = header + data
                    guard let end = bytes.range(of:Data("\r\n\r\n".utf8)) else {
                        if bytes.count < 8192 { receive(connection,bytes) }
                        return
                    }
                    let lines = String(decoding:bytes[..<end.lowerBound],as:UTF8.self).lowercased().components(separatedBy:"\r\n")
                    let length = lines.first { $0.hasPrefix("content-length: ") }.flatMap { Int($0.dropFirst(16)) } ?? 0
                    uploaded += length
                    left = length - bytes.count + end.upperBound
                }
                if left > 0 { receive(connection,Data(),left); return }
                requests += 1
                let last = requests == 8
                let response = "HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nX-Content-Type-Options: nosniff\r\nContent-Length: \(last ? 99999 : 2)\r\nCache-Control: no-store\r\n\r\nOK"
                connection.send(content:Data(response.utf8),completion:.contentProcessed { _ in
                    if last {
                        connection.receive(minimumIncompleteLength:1,maximumLength:1) { _,_,done,error in
                            if done || error != nil { closed.fulfill() }
                        }
                    } else { receive(connection) }
                })
            }
        }
        listener.newConnectionHandler = { c in connections += 1; c.start(queue:.main); receive(c) }
        listener.start(queue:.main)
        defer { listener.cancel() }
        wait(for:[ready],timeout:5)
        let port = try XCTUnwrap(listener.port)
        let engine = WeltJSEngine(), probe = Probe()
        engine.delegate = probe
        engine.start()
        defer { engine.stop() }
        engine.evaluate(script:"""
        (async()=>{
          const url = "http://127.0.0.1:\(port)/";
          for (let i=0;i<6;i++) await (await fetch(url)).text();
          const form = new FormData();
          form.append("file",new Blob([new Uint8Array(8*1024*1024)]),"bytes");
          let peak=0, total=0;
          const write=globalThis.__weltUpload;
          globalThis.__weltUpload=(chunk)=>{peak=Math.max(peak,chunk.length);total+=chunk.length;return write(chunk)};
          await (await fetch(url,{method:"POST",body:form})).text();
          const response=await fetch(url);
          await response.body.cancel();
          console.log([peak,total>8388608].join("|"));
        })().catch(e=>console.log(String(e)));
        """)
        wait(for:[probe.done,closed],timeout:20)
        XCTAssertEqual(probe.output,"262144|true")
        XCTAssertGreaterThan(uploaded,8388608)
        XCTAssertEqual(connections,1)
    }
}
#endif
