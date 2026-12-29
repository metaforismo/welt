# Local storage and sync (`welt/data`)

`welt/data` provides typed tables, single-run ordered migrations with checksum verification, reactive live queries, and a field-level last-write-wins (LWW) sync protocol over standard HTTP.

## Runtime backends

| Runtime | Backend | Extra dependencies or WASM |
| --- | --- | --- |
| Node.js 22+ | Built-in `node:sqlite` | None (`0 B` extra) |
| Bun | Built-in `bun:sqlite` | None (`0 B` extra) |
| Browser | Native IndexedDB | None (`0 B` WASM) |
| Phone host (iOS) | Custom `SqliteDriver` interface | Filled by `hosts/ios` over system `libsqlite3.tbd` |

## Schema, migrations, live queries, and two-client sync

Define tables with `defineTable()` and `column.*`, register numbered migrations in order, and open a database with `openDatabase()`. Migrations are tracked in `_welt_migrations` with a checksum so they run once in ascending version order (`WELT_ERR_DATA_MIGRATION_ORDER` and `WELT_ERR_DATA_MIGRATION_DRIFT` reject out-of-order or mutated migrations).

When `sync: true` is enabled, each field write records a Hybrid Logical Clock (HLC) timestamp and queues an entry in the local outbox. Offline edits survive disconnects and reconcile field-by-field with `createSyncHandler()` and `createSyncClient()`.

```ts welt-example:data-storage-sync
import {
  column,
  createSyncClient,
  createSyncHandler,
  defineSchema,
  defineTable,
  openDatabase,
} from "welt/data";

const tasks = defineTable("tasks", {
  id: column.text().primaryKey(),
  title: column.text(),
  done: column.boolean().default(false),
});

const schema = defineSchema({ tasks });

const migrations = [
  {
    version: 1,
    name: "create_tasks",
    up: (m: { createTable(t: typeof tasks): Promise<void> | void }) => m.createTable(tasks),
  },
];

const serverDb = await openDatabase({ schema, migrations, filename: ":memory:", sync: true });
const clientA = await openDatabase({
  schema,
  migrations,
  filename: ":memory:",
  sync: { clientId: "phone-a" },
});
const clientB = await openDatabase({
  schema,
  migrations,
  filename: ":memory:",
  sync: { clientId: "web-b" },
});

try {
  const syncHandler = createSyncHandler(serverDb);
  const localFetch: typeof fetch = (input, init) =>
    syncHandler(input instanceof Request ? input : new Request(String(input), init));

  const syncA = createSyncClient(clientA, { endpoint: "https://app.example/api/sync", fetch: localFetch });
  const syncB = createSyncClient(clientB, { endpoint: "https://app.example/api/sync", fetch: localFetch });

  let liveCount = 0;
  const unsub = clientA
    .table("tasks")
    .query({ orderBy: [{ column: "id", direction: "asc" }] })
    .subscribe((rows) => {
      liveCount = rows.length;
    });

  await clientA.table("tasks").insert({ id: "t1", title: "Buy boots", done: false });
  await new Promise((r) => setTimeout(r, 15));
  await syncA.sync();
  await syncB.sync();

  // Offline concurrent edits to different fields on the same row:
  await clientA.table("tasks").update("t1", { title: "Buy leather boots" });
  await clientB.table("tasks").update("t1", { done: true });

  await syncA.sync();
  await syncB.sync();
  await syncA.sync();

  const mergedA = await clientA.table("tasks").get("t1");
  const mergedB = await clientB.table("tasks").get("t1");
  unsub();

  if (liveCount !== 1 || !mergedA || !mergedB) {
    throw new Error("Expected live query and merged task row");
  }
  if (mergedA.title !== "Buy leather boots" || mergedA.done !== true) {
    throw new Error(`Expected field-level LWW merge, got ${JSON.stringify(mergedA)}`);
  }
  if (mergedB.title !== mergedA.title || mergedB.done !== mergedA.done) {
    throw new Error("Expected clients to converge identically");
  }
} finally {
  await clientA.close();
  await clientB.close();
  await serverDb.close();
}
```

## React live query hook

In React components, call `useLiveQuery(db, "tasks", { where: { done: false } })` to subscribe to changes from local writes or incoming sync merges.

## Phone host driver seam

On iPhone, pass a `driver` implementing the 5-method `SqliteDriver` interface (`exec`, `query`, `run`, `transaction`, `close`) documented in [docs/seams.md](./seams.md) so `openDatabase()` runs over iOS's built-in `libsqlite3.tbd`.
