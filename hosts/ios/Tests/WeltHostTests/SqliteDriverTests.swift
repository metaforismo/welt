import Foundation
import XCTest
@testable import WeltHost

final class SqliteDriverTests: XCTestCase {
    func testFiveMethodsPersistAcrossReopenRunOffMainThreadAndRejectInjection() async throws {
        let dir = FileManager.default.temporaryDirectory
            .appendingPathComponent("welt-sqlite-test-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: dir) }

        let dbPath = dir.appendingPathComponent("notes.sqlite").path
        guard case .success(let conn1) = WeltSqliteConnection.open(filename: dbPath, allowAbsolutePath: true) else {
            return XCTFail("Failed to open first SQLite connection")
        }

        // 1. exec
        try await conn1.exec("CREATE TABLE notes (id TEXT PRIMARY KEY, title TEXT NOT NULL, score REAL, data BLOB);")
        XCTAssertFalse(conn1.lastRanOnMainThread, "SQLite exec must run off the main thread")

        // 2. run with bound parameters including SQL injection text & binary blob
        let tricky = "x'; DROP TABLE notes; --"
        let payload = Data([1, 2, 3, 4])
        let inserted = try await conn1.run(
            "INSERT INTO notes (id, title, score, data) VALUES (?, ?, ?, ?);",
            params: [.text("n1"), .text(tricky), .double(4.5), .blob(payload)]
        )
        XCTAssertEqual(inserted, 1)
        XCTAssertFalse(conn1.lastRanOnMainThread)

        // Reject multi-statement and param-count mismatch
        do {
            _ = try await conn1.run("DELETE FROM notes; DELETE FROM notes;", params: [])
            XCTFail("Multiple statements in run() must fail")
        } catch let err as WeltSqliteError {
            XCTAssertEqual(err.code, "MULTIPLE_STATEMENTS")
        }

        do {
            _ = try await conn1.query("SELECT * FROM notes WHERE id = ?;", params: [])
            XCTFail("Mismatched parameter count must fail")
        } catch let err as WeltSqliteError {
            XCTAssertEqual(err.code, "PARAM_COUNT_MISMATCH")
        }

        // 3. transaction commit and rollback
        try await conn1.transaction {
            _ = try await conn1.run(
                "INSERT INTO notes (id, title, score, data) VALUES (?, ?, ?, ?);",
                params: [.text("n2"), .text("Committed"), .double(9.0), .null]
            )
        }
        do {
            try await conn1.transaction {
                _ = try await conn1.run(
                    "INSERT INTO notes (id, title, score, data) VALUES (?, ?, ?, ?);",
                    params: [.text("n3"), .text("Should rollback"), .double(1.0), .null]
                )
                throw WeltSqliteError(code: "ABORT", message: "rollback")
            }
            XCTFail("Transaction must propagate thrown error")
        } catch {}

        // 4. query
        let rows1 = try await conn1.query("SELECT id, title, score, data FROM notes ORDER BY id;")
        XCTAssertEqual(rows1.count, 2)
        XCTAssertEqual(rows1[0]["title"] as? String, tricky)
        XCTAssertEqual(rows1[1]["id"] as? String, "n2")
        XCTAssertFalse(conn1.lastRanOnMainThread)

        // 5. close and reopen to verify persistence on disk
        try await conn1.close()

        guard case .success(let conn2) = WeltSqliteConnection.open(filename: dbPath, allowAbsolutePath: true) else {
            return XCTFail("Failed to reopen SQLite connection")
        }
        let rows2 = try await conn2.query("SELECT id, title FROM notes WHERE id = ?;", params: [.text("n1")])
        XCTAssertEqual(rows2.count, 1)
        XCTAssertEqual(rows2[0]["title"] as? String, tricky)
        try await conn2.close()
    }

    func testRejectsPathEscapeOutsideAppStorage() {
        switch WeltSqliteConnection.open(filename: "../escape.sqlite") {
        case .success:
            XCTFail("Path escape must be refused")
        case .failure(let err):
            XCTAssertEqual(err.code, "PATH_ESCAPE")
        }
    }

    func testJsEngineBridgePersistsRowsOffMainThread() async throws {
        let engine = WeltJSEngine(isDevelopment: true)
        engine.start()
        defer { engine.stop() }

        let dbName = "jsc-test-\(UUID().uuidString).sqlite"
        let script = """
        globalThis.__sqliteTestResult = null;
        (async () => {
          const d1 = globalThis.__weltCreatePhoneSqliteDriver('\(dbName)');
          await d1.exec('CREATE TABLE items (id TEXT PRIMARY KEY, name TEXT NOT NULL)');
          const ins = await d1.run('INSERT INTO items (id, name) VALUES (?, ?)', ['1', "O'Reilly; DROP TABLE items"]);
          let rolledBack = false;
          try {
            await d1.transaction(async () => {
              await d1.run('INSERT INTO items (id, name) VALUES (?, ?)', ['2', 'temp']);
              throw new Error('rollback');
            });
          } catch (_) {
            rolledBack = true;
          }
          await d1.close();
          const d2 = globalThis.__weltCreatePhoneSqliteDriver('\(dbName)');
          const rows = await d2.query('SELECT id, name FROM items ORDER BY id');
          await d2.close();
          globalThis.__sqliteTestResult = JSON.stringify({
            kind: d1.kind,
            changes: ins.changes,
            rolledBack,
            rows
          });
        })();
        """

        let done = expectation(description: "jsc eval")
        engine.evaluate(script: script) { _ in done.fulfill() }
        await fulfillment(of: [done], timeout: 5.0)

        var jsonText = ""
        for _ in 0..<40 {
            let poll = expectation(description: "poll")
            engine.evaluate(script: "globalThis.__sqliteTestResult || ''") { res in
                if case .success(let val) = res { jsonText = val }
                poll.fulfill()
            }
            await fulfillment(of: [poll], timeout: 2.0)
            if !jsonText.isEmpty { break }
            try await Task.sleep(nanoseconds: 50_000_000)
        }

        let data = try XCTUnwrap(jsonText.data(using: .utf8))
        let obj = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        XCTAssertEqual(obj["kind"] as? String, "phone-sqlite")
        XCTAssertEqual(obj["changes"] as? Int, 1)
        XCTAssertEqual(obj["rolledBack"] as? Bool, true)
        let rows = try XCTUnwrap(obj["rows"] as? [[String: Any]])
        XCTAssertEqual(rows.count, 1)
        XCTAssertEqual(rows[0]["name"] as? String, "O'Reilly; DROP TABLE items")

        // Clean up created test DB file in Application Support/WeltData
        if let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first {
            let dataDir = base.appendingPathComponent("WeltData", isDirectory: true)
            for ext in ["", "-wal", "-shm"] {
                try? FileManager.default.removeItem(at: dataDir.appendingPathComponent(dbName + ext))
            }
        }
    }
}
