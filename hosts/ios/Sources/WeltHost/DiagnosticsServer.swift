import Darwin
import Foundation

public struct WeltMemoryStats: Sendable {
    public let physFootprintBytes: UInt64
    public let residentBytes: UInt64
}

/// Reads the real Mach physical memory footprint (`phys_footprint`) and RSS of the current process.
public func weltCurrentMemoryStats() -> WeltMemoryStats {
    var info = task_vm_info_data_t()
    var count = mach_msg_type_number_t(MemoryLayout<task_vm_info_data_t>.size / MemoryLayout<natural_t>.size)
    let kr = withUnsafeMutablePointer(to: &info) { ptr in
        ptr.withMemoryRebound(to: integer_t.self, capacity: Int(count)) { intPtr in
            task_info(mach_task_self_, task_flavor_t(TASK_VM_INFO), intPtr, &count)
        }
    }
    if kr == KERN_SUCCESS {
        return WeltMemoryStats(
            physFootprintBytes: UInt64(info.phys_footprint),
            residentBytes: UInt64(info.resident_size)
        )
    }
    return WeltMemoryStats(physFootprintBytes: 0, residentBytes: 0)
}

/// Tiny localhost-only HTTP diagnostics & automation bridge used by dev/test harnesses on Simulator
/// to inspect live UIKit view frames, memory, first-frame timing, and trigger taps/typing/scrolls.
public final class WeltDiagnosticsServer {
    public typealias RequestHandler = (_ method: String, _ path: String, _ body: Data) -> (status: Int, json: Data)

    private let port: UInt16
    private let handler: RequestHandler
    private var listenFD: Int32 = -1
    private var running = false
    private let queue = DispatchQueue(label: "dev.welt.diag", qos: .utility)

    public init(port: UInt16, handler: @escaping RequestHandler) {
        self.port = port
        self.handler = handler
    }

    public func start() {
        guard !running else { return }
        let fd = socket(AF_INET, SOCK_STREAM, 0)
        guard fd >= 0 else { return }

        var yes: Int32 = 1
        setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &yes, socklen_t(MemoryLayout<Int32>.size))

        var addr = sockaddr_in()
        addr.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
        addr.sin_family = sa_family_t(AF_INET)
        addr.sin_port = port.bigEndian
        addr.sin_addr = in_addr(s_addr: inet_addr("127.0.0.1"))

        let bindOk = withUnsafePointer(to: &addr) { ptr in
            ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { sa in
                bind(fd, sa, socklen_t(MemoryLayout<sockaddr_in>.size))
            }
        }
        guard bindOk == 0, listen(fd, 16) == 0 else {
            close(fd)
            return
        }

        self.listenFD = fd
        self.running = true

        queue.async { [weak self] in
            self?.acceptLoop()
        }
    }

    public func stop() {
        running = false
        if listenFD >= 0 {
            close(listenFD)
            listenFD = -1
        }
    }

    private func acceptLoop() {
        while running && listenFD >= 0 {
            var clientAddr = sockaddr_in()
            var clientLen = socklen_t(MemoryLayout<sockaddr_in>.size)
            let clientFD = withUnsafeMutablePointer(to: &clientAddr) { ptr in
                ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { sa in
                    accept(listenFD, sa, &clientLen)
                }
            }
            if clientFD < 0 {
                if !running { break }
                continue
            }
            handleClient(clientFD)
        }
    }

    private func handleClient(_ fd: Int32) {
        defer { close(fd) }
        var tv = timeval(tv_sec: 2, tv_usec: 0)
        setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &tv, socklen_t(MemoryLayout<timeval>.size))

        var requestData = Data()
        var buf = [UInt8](repeating: 0, count: 8192)
        var headerEnd: Int?
        var expectedBody = 0

        while requestData.count < 2 * 1024 * 1024 {
            let n = recv(fd, &buf, buf.count, 0)
            if n <= 0 { break }
            requestData.append(contentsOf: buf[0..<n])
            if headerEnd == nil, let range = requestData.range(of: Data("\r\n\r\n".utf8)) {
                headerEnd = range.upperBound
                if let hdrStr = String(data: requestData[..<range.lowerBound], encoding: .utf8) {
                    for line in hdrStr.split(separator: "\r\n") {
                        if line.lowercased().hasPrefix("content-length:") {
                            let val = line.dropFirst("content-length:".count).trimmingCharacters(in: .whitespaces)
                            expectedBody = Int(val) ?? 0
                        }
                    }
                }
            }
            if let end = headerEnd, requestData.count >= end + expectedBody {
                break
            }
        }

        guard let end = headerEnd,
              let headerText = String(data: requestData[..<(end - 4)], encoding: .utf8) else {
            return
        }
        let firstLine = headerText.split(separator: "\r\n", maxSplits: 1).first.map(String.init) ?? ""
        let parts = firstLine.split(separator: " ")
        let method = parts.count >= 1 ? String(parts[0]) : "GET"
        let path = parts.count >= 2 ? String(parts[1]) : "/"
        let body = end < requestData.count ? Data(requestData[end...]) : Data()

        let response = handler(method, path, body)
        let statusText = response.status == 200 ? "OK" : "Error"
        let header = "HTTP/1.1 \(response.status) \(statusText)\r\nContent-Type: application/json\r\nContent-Length: \(response.json.count)\r\nConnection: close\r\n\r\n"
        var out = Data(header.utf8)
        out.append(response.json)
        out.withUnsafeBytes { raw in
            guard let base = raw.baseAddress else { return }
            var sent = 0
            while sent < out.count {
                let w = send(fd, base.advanced(by: sent), out.count - sent, 0)
                if w <= 0 { break }
                sent += w
            }
        }
    }
}
