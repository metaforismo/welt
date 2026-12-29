import Foundation
import SQLite3

private let weltSqliteTransient = unsafeBitCast(-1, to: sqlite3_destructor_type.self)

public enum WeltSqlValue: Sendable, Equatable {
    case null
    case int64(Int64)
    case double(Double)
    case text(String)
    case blob(Data)

    public func toJSONObject() -> Any {
        switch self {
        case .null:
            return NSNull()
        case .int64(let v):
            return NSNumber(value: v)
        case .double(let v):
            return NSNumber(value: v)
        case .text(let s):
            return s
        case .blob(let data):
            return ["__weltBlobBase64": data.base64EncodedString()]
        }
    }

    public static func fromAny(_ raw: Any?) -> WeltSqlValue {
        guard let raw, !(raw is NSNull) else { return .null }
        if let dict = raw as? [String: Any],
           let b64 = dict["__weltBlobBase64"] as? String,
           let data = Data(base64Encoded: b64) {
            return .blob(data)
        }
        if let b = raw as? Bool {
            return .int64(b ? 1 : 0)
        }
        if let s = raw as? String {
            return .text(s)
        }
        if let d = raw as? Data {
            return .blob(d)
        }
        if let num = raw as? NSNumber {
            let objCType = String(cString: num.objCType)
            if objCType == "c" || objCType == "B" {
                return .int64(num.boolValue ? 1 : 0)
            }
            if objCType == "d" || objCType == "f" {
                let dv = num.doubleValue
                if !dv.isFinite { return .null }
                return .double(dv)
            }
            return .int64(num.int64Value)
        }
        if let i = raw as? Int64 {
            return .int64(i)
        }
        if let i = raw as? Int {
            return .int64(Int64(i))
        }
        if let d = raw as? Double {
            return d.isFinite ? .double(d) : .null
        }
        return .text(String(describing: raw))
    }
}

public struct WeltSqliteError: Error, Sendable {
    public let code: String
    public let message: String

    public init(code: String = "SQLITE_ERROR", message: String) {
        self.code = code
        self.message = message
    }
}

/// Manages one SQLite3 connection strictly on its own background serial queue.
/// Query and run compile a single prepared statement and accept bound parameters only.
public final class WeltSqliteConnection: @unchecked Sendable {
    private let queue: DispatchQueue
    private var db: OpaquePointer?
    private var closed = false
    private var txDepth = 0
    private let flagLock = NSLock()
    private var _lastRanOnMainThread = false

    public var lastRanOnMainThread: Bool {
        flagLock.withLock { _lastRanOnMainThread }
    }

    private init(db: OpaquePointer, label: String) {
        self.db = db
        self.queue = DispatchQueue(label: label, qos: .userInitiated)
    }

    deinit {
        if let handle = db {
            sqlite3_close_v2(handle)
        }
    }

    public static func open(filename: String, baseDirectory: URL? = nil, allowAbsolutePath: Bool = false) -> Result<WeltSqliteConnection, WeltSqliteError> {
        let resolvedPath: String
        if filename == ":memory:" {
            resolvedPath = ":memory:"
        } else {
            if filename.isEmpty || filename.contains("\0") || filename.contains("\\") {
                return .failure(WeltSqliteError(code: "PATH_ESCAPE", message: "Invalid SQLite database name."))
            }
            let url: URL
            if allowAbsolutePath && filename.hasPrefix("/") {
                url = URL(fileURLWithPath: filename).standardizedFileURL
            } else {
                if filename.hasPrefix("/") || filename.split(separator: "/").contains("..") {
                    return .failure(WeltSqliteError(code: "PATH_ESCAPE", message: "Database path must stay inside app storage."))
                }
                let root = baseDirectory ?? defaultStorageDirectory()
                let candidate = root.appendingPathComponent(filename).standardizedFileURL
                let rootPath = root.standardizedFileURL.path
                guard candidate.path == rootPath || candidate.path.hasPrefix(rootPath + "/") else {
                    return .failure(WeltSqliteError(code: "PATH_ESCAPE", message: "Database path escapes app storage directory."))
                }
                url = candidate
            }
            do {
                try FileManager.default.createDirectory(
                    at: url.deletingLastPathComponent(),
                    withIntermediateDirectories: true
                )
            } catch {
                return .failure(WeltSqliteError(code: "IO_ERROR", message: error.localizedDescription))
            }
            resolvedPath = url.path
        }

        var rawDb: OpaquePointer?
        let flags = SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE | SQLITE_OPEN_NOMUTEX
        let rc = sqlite3_open_v2(resolvedPath, &rawDb, flags, nil)
        guard rc == SQLITE_OK, let handle = rawDb else {
            let msg = rawDb.flatMap { String(cString: sqlite3_errmsg($0)) } ?? "sqlite3_open_v2 failed (\(rc))"
            if let rawDb { sqlite3_close_v2(rawDb) }
            return .failure(WeltSqliteError(message: msg))
        }

        let conn = WeltSqliteConnection(db: handle, label: "dev.welt.sqlite.\(UUID().uuidString)")
        sqlite3_busy_timeout(handle, 5000)
        if resolvedPath != ":memory:" {
            _ = conn.execSync("PRAGMA journal_mode = WAL;")
        }
        if case .failure(let err) = conn.execSync("PRAGMA foreign_keys = ON;") {
            _ = conn.closeSync()
            return .failure(err)
        }
        return .success(conn)
    }

    private static func defaultStorageDirectory() -> URL {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? FileManager.default.temporaryDirectory
        return base.appendingPathComponent("WeltData", isDirectory: true)
    }

    private func recordThread() {
        let isMain = Thread.isMainThread
        flagLock.withLock {
            _lastRanOnMainThread = isMain
        }
    }

    private func lastErrorMessage(_ handle: OpaquePointer) -> String {
        String(cString: sqlite3_errmsg(handle))
    }

    private func prepareSingleStatement(handle: OpaquePointer, sql: String) -> Result<OpaquePointer, WeltSqliteError> {
        var stmt: OpaquePointer?
        var tail: UnsafePointer<CChar>?
        let rc = sql.withCString { cSql in
            sqlite3_prepare_v2(handle, cSql, -1, &stmt, &tail)
        }
        guard rc == SQLITE_OK, let prepared = stmt else {
            if let stmt { sqlite3_finalize(stmt) }
            return .failure(WeltSqliteError(message: lastErrorMessage(handle)))
        }
        if let tail {
            let remainder = String(cString: tail).trimmingCharacters(in: .whitespacesAndNewlines)
            let stripped = remainder.hasPrefix(";")
                ? remainder.dropFirst().trimmingCharacters(in: .whitespacesAndNewlines)
                : remainder
            if !stripped.isEmpty {
                sqlite3_finalize(prepared)
                return .failure(
                    WeltSqliteError(
                        code: "MULTIPLE_STATEMENTS",
                        message: "query() and run() accept a single SQL statement with bound parameters."
                    )
                )
            }
        }
        return .success(prepared)
    }

    private func bindParams(stmt: OpaquePointer, handle: OpaquePointer, params: [WeltSqlValue]) -> WeltSqliteError? {
        let expected = Int(sqlite3_bind_parameter_count(stmt))
        if expected != params.count {
            return WeltSqliteError(
                code: "PARAM_COUNT_MISMATCH",
                message: "Expected \(expected) bound parameter(s), received \(params.count)."
            )
        }
        for (idx, param) in params.enumerated() {
            let bindIndex = Int32(idx + 1)
            let rc: Int32
            switch param {
            case .null:
                rc = sqlite3_bind_null(stmt, bindIndex)
            case .int64(let v):
                rc = sqlite3_bind_int64(stmt, bindIndex, v)
            case .double(let v):
                rc = sqlite3_bind_double(stmt, bindIndex, v)
            case .text(let s):
                rc = s.withCString { cStr in
                    sqlite3_bind_text(stmt, bindIndex, cStr, -1, weltSqliteTransient)
                }
            case .blob(let data):
                rc = data.withUnsafeBytes { rawBuf in
                    sqlite3_bind_blob(stmt, bindIndex, rawBuf.baseAddress, Int32(rawBuf.count), weltSqliteTransient)
                }
            }
            if rc != SQLITE_OK {
                return WeltSqliteError(message: lastErrorMessage(handle))
            }
        }
        return nil
    }

    private func execSync(_ sql: String) -> Result<Void, WeltSqliteError> {
        recordThread()
        guard !closed, let handle = db else {
            return .failure(WeltSqliteError(code: "CLOSED", message: "SQLite database is closed."))
        }
        var errPtr: UnsafeMutablePointer<CChar>?
        let rc = sqlite3_exec(handle, sql, nil, nil, &errPtr)
        if rc != SQLITE_OK {
            let msg = errPtr.map { String(cString: $0) } ?? lastErrorMessage(handle)
            if let errPtr { sqlite3_free(errPtr) }
            return .failure(WeltSqliteError(message: msg))
        }
        return .success(())
    }

    private func querySync(_ sql: String, params: [WeltSqlValue]) -> Result<[[String: Any]], WeltSqliteError> {
        recordThread()
        guard !closed, let handle = db else {
            return .failure(WeltSqliteError(code: "CLOSED", message: "SQLite database is closed."))
        }
        let prepared: OpaquePointer
        switch prepareSingleStatement(handle: handle, sql: sql) {
        case .success(let s): prepared = s
        case .failure(let e): return .failure(e)
        }
        defer { sqlite3_finalize(prepared) }

        if let bindErr = bindParams(stmt: prepared, handle: handle, params: params) {
            return .failure(bindErr)
        }

        let colCount = Int(sqlite3_column_count(prepared))
        var colNames: [String] = []
        colNames.reserveCapacity(colCount)
        for i in 0..<colCount {
            if let rawName = sqlite3_column_name(prepared, Int32(i)) {
                colNames.append(String(cString: rawName))
            } else {
                colNames.append("col_\(i)")
            }
        }

        var rows: [[String: Any]] = []
        while true {
            let step = sqlite3_step(prepared)
            if step == SQLITE_DONE { break }
            if step != SQLITE_ROW {
                return .failure(WeltSqliteError(message: lastErrorMessage(handle)))
            }
            var row: [String: Any] = [:]
            row.reserveCapacity(colCount)
            for i in 0..<colCount {
                let ci = Int32(i)
                let colType = sqlite3_column_type(prepared, ci)
                switch colType {
                case SQLITE_NULL:
                    row[colNames[i]] = NSNull()
                case SQLITE_INTEGER:
                    row[colNames[i]] = NSNumber(value: sqlite3_column_int64(prepared, ci))
                case SQLITE_FLOAT:
                    row[colNames[i]] = NSNumber(value: sqlite3_column_double(prepared, ci))
                case SQLITE_TEXT:
                    if let cText = sqlite3_column_text(prepared, ci) {
                        let byteLen = Int(sqlite3_column_bytes(prepared, ci))
                        let data = Data(bytes: cText, count: byteLen)
                        row[colNames[i]] = String(data: data, encoding: .utf8) ?? ""
                    } else {
                        row[colNames[i]] = ""
                    }
                case SQLITE_BLOB:
                    let byteLen = Int(sqlite3_column_bytes(prepared, ci))
                    if byteLen > 0, let rawPtr = sqlite3_column_blob(prepared, ci) {
                        let data = Data(bytes: rawPtr, count: byteLen)
                        row[colNames[i]] = ["__weltBlobBase64": data.base64EncodedString()]
                    } else {
                        row[colNames[i]] = ["__weltBlobBase64": ""]
                    }
                default:
                    row[colNames[i]] = NSNull()
                }
            }
            rows.append(row)
        }
        return .success(rows)
    }

    private func runSync(_ sql: String, params: [WeltSqlValue]) -> Result<Int, WeltSqliteError> {
        recordThread()
        guard !closed, let handle = db else {
            return .failure(WeltSqliteError(code: "CLOSED", message: "SQLite database is closed."))
        }
        let prepared: OpaquePointer
        switch prepareSingleStatement(handle: handle, sql: sql) {
        case .success(let s): prepared = s
        case .failure(let e): return .failure(e)
        }
        defer { sqlite3_finalize(prepared) }

        if let bindErr = bindParams(stmt: prepared, handle: handle, params: params) {
            return .failure(bindErr)
        }

        while true {
            let step = sqlite3_step(prepared)
            if step == SQLITE_DONE { break }
            if step == SQLITE_ROW { continue }
            return .failure(WeltSqliteError(message: lastErrorMessage(handle)))
        }
        return .success(Int(sqlite3_changes(handle)))
    }

    private func closeSync() -> Result<Void, WeltSqliteError> {
        recordThread()
        guard !closed else { return .success(()) }
        closed = true
        if let handle = db {
            db = nil
            let rc = sqlite3_close_v2(handle)
            if rc != SQLITE_OK {
                return .failure(WeltSqliteError(message: "sqlite3_close_v2 failed (\(rc))"))
            }
        }
        return .success(())
    }

    public func exec(_ sql: String, completion: @escaping @Sendable (Result<Void, WeltSqliteError>) -> Void) {
        queue.async { [self] in
            completion(execSync(sql))
        }
    }

    public func query(
        _ sql: String,
        params: [WeltSqlValue] = [],
        completion: @escaping @Sendable (Result<[[String: Any]], WeltSqliteError>) -> Void
    ) {
        queue.async { [self] in
            completion(querySync(sql, params: params))
        }
    }

    public func run(
        _ sql: String,
        params: [WeltSqlValue] = [],
        completion: @escaping @Sendable (Result<Int, WeltSqliteError>) -> Void
    ) {
        queue.async { [self] in
            completion(runSync(sql, params: params))
        }
    }

    public func close(completion: @escaping @Sendable (Result<Void, WeltSqliteError>) -> Void) {
        queue.async { [self] in
            completion(closeSync())
        }
    }

    // MARK: - Swift async / sync transaction helper matching SqliteDriver's 5-method seam

    public func exec(_ sql: String) async throws {
        try await withCheckedThrowingContinuation { cont in
            exec(sql) { result in
                switch result {
                case .success: cont.resume()
                case .failure(let err): cont.resume(throwing: err)
                }
            }
        }
    }

    public func query(_ sql: String, params: [WeltSqlValue] = []) async throws -> [[String: Any]] {
        try await withCheckedThrowingContinuation { cont in
            query(sql, params: params) { result in
                switch result {
                case .success(let rows): cont.resume(returning: rows)
                case .failure(let err): cont.resume(throwing: err)
                }
            }
        }
    }

    public func run(_ sql: String, params: [WeltSqlValue] = []) async throws -> Int {
        try await withCheckedThrowingContinuation { cont in
            run(sql, params: params) { result in
                switch result {
                case .success(let changes): cont.resume(returning: changes)
                case .failure(let err): cont.resume(throwing: err)
                }
            }
        }
    }

    public func transaction<T>(_ body: () async throws -> T) async throws -> T {
        let isOuter = txDepth == 0
        let savepoint = "welt_sp_\(txDepth)"
        txDepth += 1
        try await exec(isOuter ? "BEGIN IMMEDIATE" : "SAVEPOINT \(savepoint)")
        do {
            let value = try await body()
            try await exec(isOuter ? "COMMIT" : "RELEASE SAVEPOINT \(savepoint)")
            txDepth -= 1
            return value
        } catch {
            _ = try? await exec(isOuter ? "ROLLBACK" : "ROLLBACK TO SAVEPOINT \(savepoint)")
            txDepth -= 1
            throw error
        }
    }

    public func close() async throws {
        try await withCheckedThrowingContinuation { cont in
            close { result in
                switch result {
                case .success: cont.resume()
                case .failure(let err): cont.resume(throwing: err)
                }
            }
        }
    }
}

/// Handle registry owned by one WeltJSEngine instance.
public final class WeltSqliteRegistry: @unchecked Sendable {
    private let lock = NSLock()
    private var nextHandle: Int32 = 1
    private var connections: [Int32: WeltSqliteConnection] = [:]

    public init() {}

    public func open(filename: String) -> Result<Int32, WeltSqliteError> {
        switch WeltSqliteConnection.open(filename: filename) {
        case .failure(let err):
            return .failure(err)
        case .success(let conn):
            let id = lock.withLock { () -> Int32 in
                let cur = nextHandle
                nextHandle &+= 1
                if nextHandle <= 0 { nextHandle = 1 }
                connections[cur] = conn
                return cur
            }
            return .success(id)
        }
    }

    public func connection(for handle: Int32) -> WeltSqliteConnection? {
        lock.withLock { connections[handle] }
    }

    public func remove(handle: Int32) -> WeltSqliteConnection? {
        lock.withLock { connections.removeValue(forKey: handle) }
    }

    public func closeAll() {
        let all = lock.withLock { () -> [WeltSqliteConnection] in
            let list = Array(connections.values)
            connections.removeAll()
            return list
        }
        for conn in all {
            conn.close { _ in }
        }
    }
}
