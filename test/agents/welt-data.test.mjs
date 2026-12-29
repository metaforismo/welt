import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import {
  column,
  createNodeSqliteDriver,
  createSyncClient,
  createSyncHandler,
  defineSchema,
  defineTable,
  openDatabase,
} from "welt/data";
import { launchCdpBrowser } from "welt/test";
import { nodeRequestToWeb, writeWebResponseToNode } from "welt/vite";
import { chromeSkipReason } from "../env.mjs";

const REPO_ROOT = resolve(import.meta.dirname, "../..");

const TasksTable = defineTable(
  "tasks",
  {
    id: column.text().primaryKey(),
    title: column.text().notNull(),
    notes: column.text().default(""),
    done: column.boolean().default(false),
    priority: column.integer().default(1),
    meta: column.json().nullable(),
  },
  {
    indexes: [{ name: "idx_tasks_done", columns: ["done"] }],
  },
);

const AppSchema = defineSchema({ tasks: TasksTable });

test("welt/data Node SQLite: typed schema, persistence, queries, live queries, and ordered single-run migrations", async () => {
  const workDir = mkdtempSync(join(tmpdir(), "welt-data-node-"));
  const dbPath = join(workDir, "app.sqlite");
  let migrationRuns = 0;

  const migrations = [
    {
      version: 2,
      name: "seed-index",
      up: 'CREATE INDEX IF NOT EXISTS "idx_tasks_priority" ON "tasks" ("priority");',
    },
    {
      version: 1,
      name: "create-tasks",
      up: async (ctx) => {
        migrationRuns++;
        await ctx.createTable(TasksTable);
      },
    },
  ];

  try {
    const db = await openDatabase({
      schema: AppSchema,
      filename: dbPath,
      migrations,
    });
    assert.equal(db.kind, "node-sqlite");
    assert.equal(migrationRuns, 1);

    const applied = await db.appliedMigrations();
    assert.deepEqual(
      applied.map((m) => m.version),
      [1, 2],
      "Migrations must execute in ascending version order",
    );

    // Re-running migrations is strictly idempotent (runs once).
    const rerun = await db.migrate(migrations);
    assert.equal(rerun.length, 0);
    assert.equal(migrationRuns, 1);

    // Live query subscription receives initial + reactive updates.
    const snapshots = [];
    const unsub = db
      .table("tasks")
      .query({ where: { done: false }, orderBy: { column: "priority", direction: "desc" } })
      .subscribe((rows) => snapshots.push(rows.map((r) => `${r.id}:${r.title}`)));

    await new Promise((r) => setTimeout(r, 20));
    await db.table("tasks").insert({ id: "t1", title: "Write tests", priority: 2, meta: { tag: "qa" } });
    await db.table("tasks").insert({ id: "t2", title: "Ship release", priority: 5 });
    await db.table("tasks").update("t1", { done: true });
    await new Promise((r) => setTimeout(r, 25));
    unsub();

    assert.ok(snapshots.length >= 3, `Expected reactive live query snapshots, got ${snapshots.length}`);
    assert.deepEqual(snapshots[snapshots.length - 1], ["t2:Ship release"]);

    // Query filters ($contains, $gte, $in, count)
    const found = await db
      .table("tasks")
      .query({ where: { title: { $contains: "release" }, priority: { $gte: 3 } } })
      .all();
    assert.equal(found.length, 1);
    assert.equal(found[0].id, "t2");
    assert.equal(await db.table("tasks").query({ where: { done: true } }).count(), 1);
    assert.deepEqual((await db.table("tasks").get("t1")).meta, { tag: "qa" });

    // Wrong-way checks: duplicate PK, bad column type, mutated migration drift, out-of-order migration
    await assert.rejects(
      () => db.table("tasks").insert({ id: "t1", title: "Dup" }),
      /WELT_ERR_DATA_CONFLICT/,
    );
    await assert.rejects(
      () => db.table("tasks").insert({ id: "t3", title: "Bad", priority: "high" }),
      /WELT_ERR_DATA_VALIDATION/,
    );
    await assert.rejects(
      () => db.migrate([{ version: 2, name: "seed-index", up: "SELECT 1;" }]),
      /WELT_ERR_DATA_MIGRATION_DRIFT/,
    );
    await assert.rejects(
      () => db.migrate([...migrations, { version: 3, name: "v3", up: "SELECT 1;" }]).then(() =>
        db.migrate([{ version: 0, name: "bad", up: "SELECT 1;" }]),
      ),
      /WELT_ERR_DATA_MIGRATION/,
    );

    await db.close();

    // Persistence check: reopen file from disk and verify rows & applied migrations remain intact.
    assert.ok(existsSync(dbPath));
    const reopened = await openDatabase({ schema: AppSchema, filename: dbPath });
    assert.equal((await reopened.table("tasks").get("t2"))?.title, "Ship release");
    assert.equal((await reopened.appliedMigrations()).length, 3);
    await reopened.close();
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

test("welt/data Bun SQLite uses bun:sqlite natively with zero dependencies", () => {
  const bunCheck = spawnSync("which", ["bun"], { encoding: "utf8" });
  if (bunCheck.status !== 0) return;

  const dataEntry = join(REPO_ROOT, "packages/welt/dist/data/index.js");
  const script = `
    import { column, defineSchema, defineTable, openDatabase } from ${JSON.stringify(dataEntry)};
    const Notes = defineTable("notes", { id: column.text().primaryKey(), body: column.text().notNull() });
    const db = await openDatabase({ schema: defineSchema({ notes: Notes }), filename: ":memory:" });
    if (db.kind !== "bun-sqlite") throw new Error("Expected bun-sqlite, got " + db.kind);
    await db.table("notes").insert({ id: "n1", body: "Hello from Bun" });
    const row = await db.table("notes").get("n1");
    if (row?.body !== "Hello from Bun") throw new Error("Unexpected row");
    await db.close();
    console.log("BUN_OK");
  `;
  const res = spawnSync("bun", ["-e", script], { encoding: "utf8" });
  assert.equal(res.status, 0, `Bun test failed: ${res.stderr}\n${res.stdout}`);
  assert.match(res.stdout, /BUN_OK/);
});

test("welt/data supports a custom phone-sqlite SqliteDriver seam directly", async () => {
  const backing = await createNodeSqliteDriver(":memory:");
  const phoneDriver = {
    kind: "phone-sqlite",
    exec: (sql) => backing.exec(sql),
    query: (sql, params) => backing.query(sql, params),
    run: (sql, params) => backing.run(sql, params),
    transaction: (fn) => backing.transaction(fn),
    close: () => backing.close(),
  };
  const db = await openDatabase({ schema: AppSchema, driver: phoneDriver });
  assert.equal(db.kind, "phone-sqlite");
  await db.table("tasks").insert({ id: "p1", title: "Native phone row" });
  assert.equal((await db.table("tasks").get("p1"))?.title, "Native phone row");
  await db.close();
});

test("welt/data sync: two clients, cut connection, offline edits, field-level LWW merge, and tombstone delete convergence", async () => {
  const serverDb = await openDatabase({ schema: AppSchema, filename: ":memory:" });
  const syncHandler = createSyncHandler(serverDb);

  let connectionCut = false;
  const httpServer = createServer((req, res) => {
    const port = httpServer.address().port;
    const webReq = nodeRequestToWeb(req, `http://127.0.0.1:${port}`);
    syncHandler(webReq)
      .then((webRes) => writeWebResponseToNode(webRes, res))
      .catch(() => {
        res.statusCode = 500;
        res.end("Sync error");
      });
  });

  await new Promise((r) => httpServer.listen(0, "127.0.0.1", r));
  const endpoint = `http://127.0.0.1:${httpServer.address().port}/api/sync`;

  const cuttableFetch = async (input, init) => {
    if (connectionCut) {
      throw new TypeError("Network disconnected");
    }
    return fetch(input, init);
  };

  let timeA = 1_700_000_000_000;
  let timeB = 1_700_000_000_000;

  const dbA = await openDatabase({
    schema: AppSchema,
    filename: ":memory:",
    sync: { clientId: "client-a", now: () => timeA },
  });
  const dbB = await openDatabase({
    schema: AppSchema,
    filename: ":memory:",
    sync: { clientId: "client-b", now: () => timeB },
  });

  const syncA = createSyncClient(dbA, { endpoint, fetch: cuttableFetch });
  const syncB = createSyncClient(dbB, { endpoint, fetch: cuttableFetch });

  try {
    // 1. Seed initial shared task from Client A and sync to Client B.
    await dbA.table("tasks").insert({
      id: "t1",
      title: "Initial title",
      notes: "Original notes",
      done: false,
      priority: 1,
    });
    assert.equal((await syncA.sync()).ok, true);
    assert.equal((await syncB.sync()).ok, true);
    assert.equal((await dbB.table("tasks").get("t1"))?.title, "Initial title");

    // 2. CUT THE CONNECTION! Both clients keep working offline.
    connectionCut = true;

    timeA = 1_700_000_001_000;
    await dbA.table("tasks").update("t1", { title: "Title from A", priority: 3 });
    await dbA.table("tasks").insert({ id: "t-a", title: "Created offline on A" });
    const offlineA = await syncA.sync();
    assert.equal(offlineA.ok, false);
    assert.equal(offlineA.offline, true);
    assert.ok((await syncA.pendingCount()) > 0, "Offline outbox must be preserved on A");

    timeB = 1_700_000_002_000; // Later timestamp on conflicting `title`!
    await dbB.table("tasks").update("t1", { title: "Title from B", done: true, notes: "Notes from B" });
    await dbB.table("tasks").insert({ id: "t-b", title: "Created offline on B" });
    const offlineB = await syncB.sync();
    assert.equal(offlineB.ok, false);
    assert.equal(offlineB.offline, true);
    assert.ok((await syncB.pendingCount()) > 0, "Offline outbox must be preserved on B");

    // 3. RESTORE CONNECTION and sync both clients!
    connectionCut = false;

    const r1 = await syncA.sync();
    assert.equal(r1.ok, true);
    const r2 = await syncB.sync();
    assert.equal(r2.ok, true);
    const r3 = await syncA.sync();
    assert.equal(r3.ok, true);

    assert.equal(await syncA.pendingCount(), 0);
    assert.equal(await syncB.pendingCount(), 0);

    // Verify field-level LWW merge on t1 across Client A, Client B, and Server:
    // - title: "Title from B" (t=2000 > t=1000)
    // - priority: 3 (edited only by A -> kept!)
    // - done: true (edited only by B -> kept!)
    // - notes: "Notes from B" (edited only by B -> kept!)
    for (const [label, db] of [
      ["server", serverDb],
      ["clientA", dbA],
      ["clientB", dbB],
    ]) {
      const t1 = await db.table("tasks").get("t1");
      assert.equal(t1?.title, "Title from B", `${label}: conflicting title LWW`);
      assert.equal(t1?.priority, 3, `${label}: non-conflicting priority merged`);
      assert.equal(t1?.done, true, `${label}: non-conflicting done merged`);
      assert.equal(t1?.notes, "Notes from B", `${label}: non-conflicting notes merged`);
      assert.equal((await db.table("tasks").get("t-a"))?.title, "Created offline on A");
      assert.equal((await db.table("tasks").get("t-b"))?.title, "Created offline on B");
    }

    // 4. Offline delete on A converges to B and Server after reconnect!
    connectionCut = true;
    timeA = 1_700_000_005_000;
    assert.equal(await dbA.table("tasks").delete("t-a"), true);
    assert.equal((await syncA.sync()).offline, true);

    connectionCut = false;
    assert.equal((await syncA.sync()).ok, true);
    assert.equal((await syncB.sync()).ok, true);
    assert.equal(await serverDb.table("tasks").get("t-a"), null);
    assert.equal(await dbB.table("tasks").get("t-a"), null);
  } finally {
    await dbA.close();
    await dbB.close();
    await serverDb.close();
    httpServer.closeAllConnections?.();
    await new Promise((r) => httpServer.close(r));
  }
});

test("welt/data browser IndexedDB backend runs with 0 B WASM, persists across reloads, and syncs with server in real Chrome", { skip: chromeSkipReason("node --test test/agents/welt-data.test.mjs") }, async () => {
  const workDir = mkdtempSync(join(tmpdir(), "welt-data-browser-"));
  const serverDb = await openDatabase({ schema: AppSchema, filename: ":memory:" });
  const syncHandler = createSyncHandler(serverDb);

  // Bundle the browser data entry using bun or vite/rolldown so we also verify 0 WASM & small JS size!
  const entryPath = join(workDir, "browser-entry.mjs");
  const bundlePath = join(workDir, "browser-bundle.js");
  writeFileSync(
    entryPath,
    `
import {
  column,
  createIndexedDbBackend,
  createSyncClient,
  defineSchema,
  defineTable,
  openDatabase,
} from ${JSON.stringify(join(REPO_ROOT, "packages/welt/dist/data/index.js"))};

const Tasks = defineTable("tasks", {
  id: column.text().primaryKey(),
  title: column.text().notNull(),
  notes: column.text().default(""),
  done: column.boolean().default(false),
  priority: column.integer().default(1),
  meta: column.json().nullable(),
});
const Schema = defineSchema({ tasks: Tasks });

window.__runBrowserDataTest = async (phase) => {
  const db = await openDatabase({
    schema: Schema,
    backend: createIndexedDbBackend("welt-chrome-test"),
    migrations: [{ version: 1, name: "init", up: async (ctx) => ctx.createTable(Tasks) }],
    sync: { clientId: "browser-1" },
  });
  const sync = createSyncClient(db, { endpoint: "/api/sync" });

  if (phase === "write") {
    let liveSeen = 0;
    const unsub = db.table("tasks").query().subscribe((rows) => { liveSeen = rows.length; });
    await db.table("tasks").insert({ id: "b1", title: "Saved in IndexedDB", priority: 4 });
    await new Promise((r) => setTimeout(r, 20));
    unsub();
    const res = await sync.sync();
    await db.close();
    return { kind: db.kind, liveSeen, syncOk: res.ok, pushed: res.pushed };
  }

  // Phase 2 after full page reload: verify IndexedDB persisted row & migration ran only once!
  const migrations = await db.appliedMigrations();
  const persisted = await db.table("tasks").get("b1");
  await sync.sync();
  const fromServer = await db.table("tasks").get("s1");
  await db.close();
  return {
    migrationCount: migrations.length,
    persistedTitle: persisted?.title ?? null,
    fromServerTitle: fromServer?.title ?? null,
  };
};
`,
    "utf8",
  );

  // Exclude react (useLiveQuery is not called in the plain harness) and node/bun built-ins via bun build.
  const build = spawnSync(
    "bun",
    [
      "build",
      entryPath,
      "--outfile",
      bundlePath,
      "--target",
      "browser",
      "--format",
      "esm",
      "--minify",
      "--external",
      "react",
      "--external",
      "node:sqlite",
      "--external",
      "bun:sqlite",
    ],
    { encoding: "utf8" },
  );
  assert.equal(build.status, 0, `Browser bundle failed: ${build.stderr}`);
  const bundleJs = (await import("node:fs")).readFileSync(bundlePath, "utf8");
  assert.ok(Buffer.byteLength(bundleJs, "utf8") < 40_000, "Browser data bundle must be tiny with 0 B WASM");

  const httpServer = createServer((req, res) => {
    const u = new URL(req.url ?? "/", "http://127.0.0.1");
    if (u.pathname === "/api/sync") {
      const port = httpServer.address().port;
      const webReq = nodeRequestToWeb(req, `http://127.0.0.1:${port}`);
      syncHandler(webReq).then((r) => writeWebResponseToNode(r, res));
      return;
    }
    if (u.pathname === "/bundle.js") {
      res.writeHead(200, { "content-type": "application/javascript; charset=utf-8" });
      res.end(bundleJs);
      return;
    }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(`<!doctype html><html><body>
      <script type="importmap">{"imports":{"react":"data:text/javascript,export function useState(){} export function useEffect(){}"}}</script>
      <script type="module" src="/bundle.js"></script>
    </body></html>`);
  });

  await new Promise((r) => httpServer.listen(0, "127.0.0.1", r));
  const baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
  const browser = await launchCdpBrowser();

  try {
    const page = await browser.openPage();
    try {
      await page.goto(baseUrl);
      const r1 = await page.evaluate(`window.__runBrowserDataTest("write")`);
      assert.equal(r1.kind, "browser-indexeddb");
      assert.equal(r1.liveSeen, 1);
      assert.equal(r1.syncOk, true);
      assert.equal((await serverDb.table("tasks").get("b1"))?.title, "Saved in IndexedDB");

      // Push a server-side change from another client, reload browser page, verify IndexedDB persistence + pull!
      await serverDb.applyRemoteChanges(
        [
          { table: "tasks", id: "s1", field: "id", value: "s1", hlc: "1700000009000-0001-server", clientId: "server" },
          { table: "tasks", id: "s1", field: "title", value: "Pushed from server", hlc: "1700000009000-0002-server", clientId: "server" },
          { table: "tasks", id: "s1", field: "done", value: false, hlc: "1700000009000-0003-server", clientId: "server" },
          { table: "tasks", id: "s1", field: "priority", value: 2, hlc: "1700000009000-0004-server", clientId: "server" },
        ],
        { recordServerLog: true },
      );

      await page.goto(baseUrl);
      const r2 = await page.evaluate(`window.__runBrowserDataTest("reload")`);
      assert.equal(r2.migrationCount, 1, "Migrations must only run once across page reloads");
      assert.equal(r2.persistedTitle, "Saved in IndexedDB");
      assert.equal(r2.fromServerTitle, "Pushed from server");
    } finally {
      await page.close();
    }
  } finally {
    await browser.close();
    await serverDb.close();
    httpServer.closeAllConnections?.();
    await new Promise((r) => httpServer.close(r));
    rmSync(workDir, { recursive: true, force: true });
  }
});
