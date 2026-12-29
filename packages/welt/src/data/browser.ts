import {
  matchesWhereRow,
  sortAndSliceRows,
  type DataStoreBackend,
  type QuerySpec,
  type SyncFieldChange,
  type SyncFieldMeta,
  type WhereClause,
} from "./driver.js";
import type { AnyColumnDef, AppliedMigration, Migration, TableDef, WeltSchema } from "./schema.js";

const INTERNAL_STORES = [
  "_welt_migrations",
  "_welt_sync_meta",
  "_welt_sync_outbox",
  "_welt_sync_state",
  "_welt_sync_server_log",
] as const;

function idbRequest<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB request failed."));
  });
}

function idbTxDone(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("IndexedDB transaction failed."));
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted."));
  });
}

function openIdb(
  dbName: string,
  version: number | undefined,
  onUpgrade: (db: IDBDatabase) => void,
): Promise<IDBDatabase> {
  const factory = globalThis.indexedDB;
  if (!factory) {
    return Promise.reject(
      new Error("[WELT_ERR_DATA_BROWSER] IndexedDB is not available in this environment."),
    );
  }
  return new Promise<IDBDatabase>((resolve, reject) => {
    const req = version !== undefined ? factory.open(dbName, version) : factory.open(dbName);
    req.onupgradeneeded = () => {
      onUpgrade(req.result);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error(`Failed to open IndexedDB "${dbName}".`));
  });
}

/**
 * Browser storage engine backed by native IndexedDB (0 B WASM download).
 * Implements the full `DataStoreBackend` contract: typed tables, ordered migrations,
 * queries, offline outbox, and field-level LWW sync metadata.
 */
export function createIndexedDbBackend(dbName = "welt-data"): DataStoreBackend {
  let db: IDBDatabase | null = null;
  let serverLogSeq = 0;

  const ensureStores = async (tables: readonly TableDef[]): Promise<IDBDatabase> => {
    const ensureOn = (target: IDBDatabase): void => {
      if (!target.objectStoreNames.contains("_welt_migrations")) {
        target.createObjectStore("_welt_migrations", { keyPath: "version" });
      }
      if (!target.objectStoreNames.contains("_welt_sync_meta")) {
        target.createObjectStore("_welt_sync_meta", { keyPath: "k" });
      }
      if (!target.objectStoreNames.contains("_welt_sync_outbox")) {
        target.createObjectStore("_welt_sync_outbox", { keyPath: "hlc" });
      }
      if (!target.objectStoreNames.contains("_welt_sync_state")) {
        target.createObjectStore("_welt_sync_state", { keyPath: "key" });
      }
      if (!target.objectStoreNames.contains("_welt_sync_server_log")) {
        target.createObjectStore("_welt_sync_server_log", { keyPath: "seq", autoIncrement: true });
      }
      for (const tbl of tables) {
        if (!target.objectStoreNames.contains(tbl.name)) {
          target.createObjectStore(tbl.name, { keyPath: tbl.primaryKeyColumn });
        }
      }
    };

    if (!db) {
      db = await openIdb(dbName, undefined, ensureOn);
    }

    const missing = [
      ...INTERNAL_STORES.filter((s) => !db!.objectStoreNames.contains(s)),
      ...tables.map((t) => t.name).filter((n) => !db!.objectStoreNames.contains(n)),
    ];

    if (missing.length > 0) {
      const nextVersion = db.version + 1;
      db.close();
      db = await openIdb(dbName, nextVersion, ensureOn);
    }
    return db;
  };

  const requireDb = (): IDBDatabase => {
    if (!db) {
      throw new Error("[WELT_ERR_DATA_BROWSER] IndexedDB backend has not been initialized.");
    }
    return db;
  };

  return {
    kind: "browser-indexeddb",

    async init(schema: WeltSchema) {
      await ensureStores(Object.values(schema.tables));
    },

    async getAppliedMigrations(): Promise<AppliedMigration[]> {
      const conn = requireDb();
      const tx = conn.transaction("_welt_migrations", "readonly");
      const all = (await idbRequest(tx.objectStore("_welt_migrations").getAll())) as AppliedMigration[];
      return all.sort((a, b) => a.version - b.version);
    },

    async applyMigration(migration: Migration, checksum: string, _schema: WeltSchema) {
      if (typeof migration.up === "function") {
        await migration.up({
          createTable: async (tbl) => {
            await ensureStores([tbl]);
          },
          addColumn: async () => {
            // IndexedDB object stores are schemaless per property; columns appear automatically on write.
          },
          execSql: async () => {
            // Declarative SQL strings are ignored in IndexedDB; schema stores are managed via createTable.
          },
        });
      }
      const conn = requireDb();
      const tx = conn.transaction("_welt_migrations", "readwrite");
      tx.objectStore("_welt_migrations").put({
        version: migration.version,
        name: migration.name,
        checksum,
        appliedAt: Date.now(),
      } satisfies AppliedMigration);
      await idbTxDone(tx);
    },

    async getRow(table: TableDef, id: string | number) {
      const conn = requireDb();
      const tx = conn.transaction(table.name, "readonly");
      const res = (await idbRequest(tx.objectStore(table.name).get(id))) as
        | Record<string, unknown>
        | undefined;
      return res ?? null;
    },

    async queryRows(table: TableDef, spec?: QuerySpec<Record<string, unknown>>) {
      const conn = requireDb();
      const tx = conn.transaction(table.name, "readonly");
      const all = (await idbRequest(tx.objectStore(table.name).getAll())) as Record<string, unknown>[];
      const filtered = spec?.where ? all.filter((r) => matchesWhereRow(r, spec.where)) : all;
      return sortAndSliceRows(filtered, spec);
    },

    async countRows(table: TableDef, where?: WhereClause<Record<string, unknown>>) {
      const conn = requireDb();
      const tx = conn.transaction(table.name, "readonly");
      if (!where) {
        return Number(await idbRequest(tx.objectStore(table.name).count()));
      }
      const all = (await idbRequest(tx.objectStore(table.name).getAll())) as Record<string, unknown>[];
      return all.filter((r) => matchesWhereRow(r, where)).length;
    },

    async upsertRow(table: TableDef, row: Record<string, unknown>) {
      const conn = requireDb();
      const tx = conn.transaction(table.name, "readwrite");
      tx.objectStore(table.name).put({ ...row });
      await idbTxDone(tx);
    },

    async deleteRow(table: TableDef, id: string | number) {
      const conn = requireDb();
      const existing = await this.getRow(table, id);
      if (!existing) return false;
      const tx = conn.transaction(table.name, "readwrite");
      tx.objectStore(table.name).delete(id);
      await idbTxDone(tx);
      return true;
    },

    async getFieldMeta(table: string, id: string, field: string): Promise<SyncFieldMeta | null> {
      const conn = requireDb();
      const tx = conn.transaction("_welt_sync_meta", "readonly");
      const k = `${table}\0${id}\0${field}`;
      const res = (await idbRequest(tx.objectStore("_welt_sync_meta").get(k))) as
        | (SyncFieldMeta & { k: string })
        | undefined;
      return res
        ? { table: res.table, id: res.id, field: res.field, hlc: res.hlc, clientId: res.clientId }
        : null;
    },

    async setFieldMeta(meta: SyncFieldMeta) {
      const conn = requireDb();
      const tx = conn.transaction("_welt_sync_meta", "readwrite");
      tx.objectStore("_welt_sync_meta").put({
        k: `${meta.table}\0${meta.id}\0${meta.field}`,
        ...meta,
      });
      await idbTxDone(tx);
    },

    async appendOutbox(changes: readonly SyncFieldChange[]) {
      if (changes.length === 0) return;
      const conn = requireDb();
      const tx = conn.transaction("_welt_sync_outbox", "readwrite");
      const store = tx.objectStore("_welt_sync_outbox");
      for (const ch of changes) {
        store.put({ ...ch });
      }
      await idbTxDone(tx);
    },

    async readOutbox(): Promise<SyncFieldChange[]> {
      const conn = requireDb();
      const tx = conn.transaction("_welt_sync_outbox", "readonly");
      const all = (await idbRequest(tx.objectStore("_welt_sync_outbox").getAll())) as SyncFieldChange[];
      return all.sort((a, b) => a.hlc.localeCompare(b.hlc));
    },

    async clearOutboxThrough(hlcs: ReadonlySet<string>) {
      if (hlcs.size === 0) return;
      const conn = requireDb();
      const tx = conn.transaction("_welt_sync_outbox", "readwrite");
      const store = tx.objectStore("_welt_sync_outbox");
      for (const hlc of hlcs) store.delete(hlc);
      await idbTxDone(tx);
    },

    async getSyncState(key: string): Promise<string | null> {
      const conn = requireDb();
      const tx = conn.transaction("_welt_sync_state", "readonly");
      const res = (await idbRequest(tx.objectStore("_welt_sync_state").get(key))) as
        | { key: string; value: string }
        | undefined;
      return res?.value ?? null;
    },

    async setSyncState(key: string, value: string) {
      const conn = requireDb();
      const tx = conn.transaction("_welt_sync_state", "readwrite");
      tx.objectStore("_welt_sync_state").put({ key, value });
      await idbTxDone(tx);
    },

    async appendServerLog(change: SyncFieldChange): Promise<number> {
      const conn = requireDb();
      const tx = conn.transaction("_welt_sync_server_log", "readwrite");
      serverLogSeq += 1;
      const key = await idbRequest(tx.objectStore("_welt_sync_server_log").add({ ...change }));
      await idbTxDone(tx);
      return Number(key);
    },

    async readServerLogSince(cursor: number, limit = 500): Promise<SyncFieldChange[]> {
      const conn = requireDb();
      const tx = conn.transaction("_welt_sync_server_log", "readonly");
      const all = (await idbRequest(
        tx.objectStore("_welt_sync_server_log").getAll(),
      )) as SyncFieldChange[];
      return all
        .filter((c) => typeof c.seq === "number" && c.seq > cursor)
        .sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0))
        .slice(0, limit);
    },

    async ensureTableExists(table: TableDef) {
      await ensureStores([table]);
    },

    async addColumnToTable(_tableName: string, _columnName: string, _def: AnyColumnDef) {
      // No-op for schemaless IndexedDB object stores.
    },

    async close() {
      if (db) {
        db.close();
        db = null;
      }
    },
  };
}
