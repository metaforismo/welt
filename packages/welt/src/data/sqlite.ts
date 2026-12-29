import {
  isWhereOperatorObject,
  type DataStoreBackend,
  type QuerySpec,
  type SqliteDriver,
  type SqlParam,
  type SyncFieldChange,
  type SyncFieldMeta,
  type WhereClause,
} from "./driver.js";
import {
  assertSafeIdentifier,
  sqlTypeForColumn,
  tableToCreateSql,
  type AnyColumnDef,
  type AppliedMigration,
  type Migration,
  type TableDef,
  type WeltSchema,
} from "./schema.js";

interface NodeSqliteStatement {
  all(...params: SqlParam[]): Record<string, unknown>[];
  run(...params: SqlParam[]): { changes: number | bigint };
}

interface NodeSqliteDb {
  exec(sql: string): void;
  prepare(sql: string): NodeSqliteStatement;
  close(): void;
}

interface BunSqliteStatement {
  all(...params: SqlParam[]): Record<string, unknown>[];
  run(...params: SqlParam[]): { changes: number };
}

interface BunSqliteDb {
  exec(sql: string): void;
  query(sql: string): BunSqliteStatement;
  close(): void;
}

function runtimeImport(specifier: string): Promise<unknown> {
  return import(/* @vite-ignore */ specifier);
}

/**
 * Zero-dependency SQLite driver powered by Node's built-in `node:sqlite` (`DatabaseSync`).
 */
export async function createNodeSqliteDriver(filename = ":memory:"): Promise<SqliteDriver> {
  const mod = (await runtimeImport(["node", "sqlite"].join(":"))) as {
    DatabaseSync: new (path: string) => NodeSqliteDb;
  };
  const db = new mod.DatabaseSync(filename);
  if (filename !== ":memory:") {
    db.exec("PRAGMA journal_mode = WAL;");
  }
  db.exec("PRAGMA foreign_keys = ON;");

  let txDepth = 0;

  return {
    kind: "node-sqlite",
    exec(sql: string) {
      db.exec(sql);
    },
    query<T = Record<string, unknown>>(sql: string, params: readonly SqlParam[] = []): T[] {
      const stmt = db.prepare(sql);
      return stmt.all(...params) as T[];
    },
    run(sql: string, params: readonly SqlParam[] = []) {
      const stmt = db.prepare(sql);
      const res = stmt.run(...params);
      return { changes: Number(res.changes ?? 0) };
    },
    async transaction<T>(fn: () => Promise<T> | T): Promise<T> {
      const isOuter = txDepth === 0;
      const savepoint = `welt_sp_${txDepth}`;
      txDepth++;
      db.exec(isOuter ? "BEGIN IMMEDIATE" : `SAVEPOINT ${savepoint}`);
      try {
        const result = await fn();
        db.exec(isOuter ? "COMMIT" : `RELEASE SAVEPOINT ${savepoint}`);
        return result;
      } catch (err) {
        db.exec(isOuter ? "ROLLBACK" : `ROLLBACK TO SAVEPOINT ${savepoint}`);
        throw err;
      } finally {
        txDepth--;
      }
    },
    close() {
      db.close();
    },
  };
}

/**
 * Zero-dependency SQLite driver powered by Bun's built-in `bun:sqlite`.
 */
export async function createBunSqliteDriver(filename = ":memory:"): Promise<SqliteDriver> {
  const mod = (await runtimeImport(["bun", "sqlite"].join(":"))) as {
    Database: new (path: string) => BunSqliteDb;
  };
  const db = new mod.Database(filename);
  if (filename !== ":memory:") {
    db.exec("PRAGMA journal_mode = WAL;");
  }
  db.exec("PRAGMA foreign_keys = ON;");

  let txDepth = 0;

  return {
    kind: "bun-sqlite",
    exec(sql: string) {
      db.exec(sql);
    },
    query<T = Record<string, unknown>>(sql: string, params: readonly SqlParam[] = []): T[] {
      return db.query(sql).all(...params) as T[];
    },
    run(sql: string, params: readonly SqlParam[] = []) {
      const res = db.query(sql).run(...params);
      return { changes: Number(res?.changes ?? 0) };
    },
    async transaction<T>(fn: () => Promise<T> | T): Promise<T> {
      const isOuter = txDepth === 0;
      const savepoint = `welt_sp_${txDepth}`;
      txDepth++;
      db.exec(isOuter ? "BEGIN IMMEDIATE" : `SAVEPOINT ${savepoint}`);
      try {
        const result = await fn();
        db.exec(isOuter ? "COMMIT" : `RELEASE SAVEPOINT ${savepoint}`);
        return result;
      } catch (err) {
        db.exec(isOuter ? "ROLLBACK" : `ROLLBACK TO SAVEPOINT ${savepoint}`);
        throw err;
      } finally {
        txDepth--;
      }
    },
    close() {
      db.close();
    },
  };
}

/**
 * Opens the native built-in SQLite driver for the active runtime (phone host, Bun `bun:sqlite`, or Node `node:sqlite`).
 */
export function createPhoneSqliteDriver(filename = "welt.sqlite"): SqliteDriver {
  const g = globalThis as Record<string, unknown>;
  const factory = g["__weltCreatePhoneSqliteDriver"];
  if (typeof factory !== "function") {
    throw new Error("Phone SQLite bridge is unavailable outside the native iOS host.");
  }
  return (factory as (name: string) => SqliteDriver)(filename);
}

export async function createSqliteDriver(filename = ":memory:"): Promise<SqliteDriver> {
  if (typeof (globalThis as Record<string, unknown>)["__weltCreatePhoneSqliteDriver"] === "function") {
    return createPhoneSqliteDriver(filename);
  }
  if ("Bun" in globalThis) {
    return createBunSqliteDriver(filename);
  }
  return createNodeSqliteDriver(filename);
}

function encodeColumnValue(def: AnyColumnDef, value: unknown): SqlParam {
  if (value === null || value === undefined) return null;
  switch (def.kind) {
    case "boolean":
      return value ? 1 : 0;
    case "json":
      return JSON.stringify(value);
    case "integer":
    case "timestamp":
      return Math.trunc(Number(value));
    case "real":
      return Number(value);
    case "text":
      return String(value);
  }
}

function decodeColumnValue(def: AnyColumnDef, raw: unknown): unknown {
  if (raw === null || raw === undefined) return null;
  switch (def.kind) {
    case "boolean":
      return raw === 1 || raw === true;
    case "json":
      return typeof raw === "string" ? JSON.parse(raw) : raw;
    case "integer":
    case "timestamp":
    case "real":
      return Number(raw);
    case "text":
      return String(raw);
  }
}

function decodeRow(table: TableDef, raw: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  for (const [colName, def] of Object.entries(table.columns)) {
    out[colName] = decodeColumnValue(def, raw[colName]);
  }
  return { ...out };
}

function buildWhereSql(
  table: TableDef,
  where?: WhereClause<Record<string, unknown>>,
): { readonly sql: string; readonly params: SqlParam[] } {
  if (!where) return { sql: "", params: [] };
  const clauses: string[] = [];
  const params: SqlParam[] = [];

  for (const [colName, cond] of Object.entries(where)) {
    if (cond === undefined) continue;
    const def = table.columns[colName];
    if (!def) {
      throw new Error(
        `[WELT_ERR_DATA_QUERY] Unknown column "${colName}" on table "${table.name}".`,
      );
    }
    const qCol = `"${colName}"`;
    if (isWhereOperatorObject(cond)) {
      if ("$eq" in cond) {
        if (cond.$eq === null) clauses.push(`${qCol} IS NULL`);
        else {
          clauses.push(`${qCol} = ?`);
          params.push(encodeColumnValue(def, cond.$eq));
        }
      }
      if ("$ne" in cond) {
        if (cond.$ne === null) clauses.push(`${qCol} IS NOT NULL`);
        else {
          clauses.push(`${qCol} != ?`);
          params.push(encodeColumnValue(def, cond.$ne));
        }
      }
      if ("$gt" in cond && cond.$gt !== undefined) {
        clauses.push(`${qCol} > ?`);
        params.push(encodeColumnValue(def, cond.$gt));
      }
      if ("$gte" in cond && cond.$gte !== undefined) {
        clauses.push(`${qCol} >= ?`);
        params.push(encodeColumnValue(def, cond.$gte));
      }
      if ("$lt" in cond && cond.$lt !== undefined) {
        clauses.push(`${qCol} < ?`);
        params.push(encodeColumnValue(def, cond.$lt));
      }
      if ("$lte" in cond && cond.$lte !== undefined) {
        clauses.push(`${qCol} <= ?`);
        params.push(encodeColumnValue(def, cond.$lte));
      }
      if ("$in" in cond && Array.isArray(cond.$in)) {
        if (cond.$in.length === 0) {
          clauses.push("1 = 0");
        } else {
          const placeholders = cond.$in.map(() => "?").join(", ");
          clauses.push(`${qCol} IN (${placeholders})`);
          for (const v of cond.$in) params.push(encodeColumnValue(def, v));
        }
      }
      if ("$contains" in cond && typeof cond.$contains === "string") {
        clauses.push(`LOWER(${qCol}) LIKE LOWER(?)`);
        params.push(`%${cond.$contains}%`);
      }
    } else if (cond === null) {
      clauses.push(`${qCol} IS NULL`);
    } else {
      clauses.push(`${qCol} = ?`);
      params.push(encodeColumnValue(def, cond));
    }
  }

  return {
    sql: clauses.length > 0 ? ` WHERE ${clauses.join(" AND ")}` : "",
    params,
  };
}

/**
 * Implements `DataStoreBackend` over any `SqliteDriver` (Node, Bun, or iOS phone host).
 */
export function createSqliteBackend(driver: SqliteDriver): DataStoreBackend {
  const ensureInternalTables = async (): Promise<void> => {
    await driver.exec(`
      CREATE TABLE IF NOT EXISTS "_welt_migrations" (
        "version" INTEGER PRIMARY KEY,
        "name" TEXT NOT NULL,
        "checksum" TEXT NOT NULL,
        "applied_at" INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS "_welt_sync_meta" (
        "table_name" TEXT NOT NULL,
        "row_id" TEXT NOT NULL,
        "field" TEXT NOT NULL,
        "hlc" TEXT NOT NULL,
        "client_id" TEXT NOT NULL,
        PRIMARY KEY ("table_name", "row_id", "field")
      );
      CREATE TABLE IF NOT EXISTS "_welt_sync_outbox" (
        "hlc" TEXT PRIMARY KEY,
        "table_name" TEXT NOT NULL,
        "row_id" TEXT NOT NULL,
        "field" TEXT NOT NULL,
        "value_json" TEXT NOT NULL,
        "client_id" TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS "_welt_sync_state" (
        "key" TEXT PRIMARY KEY,
        "value" TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS "_welt_sync_server_log" (
        "seq" INTEGER PRIMARY KEY AUTOINCREMENT,
        "table_name" TEXT NOT NULL,
        "row_id" TEXT NOT NULL,
        "field" TEXT NOT NULL,
        "value_json" TEXT NOT NULL,
        "hlc" TEXT NOT NULL,
        "client_id" TEXT NOT NULL
      );
    `);
  };

  return {
    kind: driver.kind,

    async init(schema: WeltSchema) {
      await ensureInternalTables();
      for (const table of Object.values(schema.tables)) {
        for (const stmt of tableToCreateSql(table)) {
          await driver.exec(stmt);
        }
      }
    },

    async getAppliedMigrations(): Promise<AppliedMigration[]> {
      await ensureInternalTables();
      const rows = await driver.query<{
        version: number;
        name: string;
        checksum: string;
        applied_at: number;
      }>(`SELECT "version", "name", "checksum", "applied_at" FROM "_welt_migrations" ORDER BY "version" ASC`);
      return rows.map((r) => ({
        version: Number(r.version),
        name: String(r.name),
        checksum: String(r.checksum),
        appliedAt: Number(r.applied_at),
      }));
    },

    async applyMigration(migration: Migration, checksum: string, _schema: WeltSchema) {
      await ensureInternalTables();
      await driver.transaction(async () => {
        if (typeof migration.up === "string") {
          await driver.exec(migration.up);
        } else if (typeof migration.up === "function") {
          await migration.up({
            createTable: async (tbl) => {
              for (const stmt of tableToCreateSql(tbl)) await driver.exec(stmt);
            },
            addColumn: async (tableName, columnName, def) => {
              assertSafeIdentifier(tableName, "table");
              assertSafeIdentifier(columnName, "column");
              const cols = await driver.query<{ name: string }>(`PRAGMA table_info("${tableName}")`);
              if (!cols.some((c) => c.name === columnName)) {
                await driver.exec(
                  `ALTER TABLE "${tableName}" ADD COLUMN "${columnName}" ${sqlTypeForColumn(def.kind)}`,
                );
              }
            },
            execSql: async (sql) => {
              await driver.exec(sql);
            },
          });
        } else {
          for (const sql of migration.up) await driver.exec(sql);
        }
        await driver.run(
          `INSERT INTO "_welt_migrations" ("version", "name", "checksum", "applied_at") VALUES (?, ?, ?, ?)`,
          [migration.version, migration.name, checksum, Date.now()],
        );
      });
    },

    async getRow(table: TableDef, id: string | number) {
      const pk = table.primaryKeyColumn;
      const pkDef = table.columns[pk]!;
      const rows = await driver.query<Record<string, unknown>>(
        `SELECT * FROM "${table.name}" WHERE "${pk}" = ? LIMIT 1`,
        [encodeColumnValue(pkDef, id)],
      );
      return rows[0] ? decodeRow(table, rows[0]) : null;
    },

    async queryRows(table: TableDef, spec?: QuerySpec<Record<string, unknown>>) {
      const { sql: whereSql, params } = buildWhereSql(table, spec?.where);
      let orderSql = "";
      if (spec?.orderBy) {
        const list = Array.isArray(spec.orderBy) ? spec.orderBy : [spec.orderBy];
        const parts = list.map((o) => {
          if (!(o.column in table.columns)) {
            throw new Error(
              `[WELT_ERR_DATA_QUERY] Unknown orderBy column "${o.column}" on table "${table.name}".`,
            );
          }
          const dir = o.direction === "desc" ? "DESC" : "ASC";
          return `"${o.column}" ${dir}`;
        });
        if (parts.length > 0) orderSql = ` ORDER BY ${parts.join(", ")}`;
      }
      let limitSql = "";
      if (spec?.limit !== undefined) {
        limitSql += ` LIMIT ?`;
        params.push(Math.max(0, Math.trunc(spec.limit)));
      }
      if (spec?.offset !== undefined) {
        if (spec.limit === undefined) limitSql += ` LIMIT -1`;
        limitSql += ` OFFSET ?`;
        params.push(Math.max(0, Math.trunc(spec.offset)));
      }
      const rows = await driver.query<Record<string, unknown>>(
        `SELECT * FROM "${table.name}"${whereSql}${orderSql}${limitSql}`,
        params,
      );
      return rows.map((r) => decodeRow(table, r));
    },

    async countRows(table: TableDef, where?: WhereClause<Record<string, unknown>>) {
      const { sql: whereSql, params } = buildWhereSql(table, where);
      const rows = await driver.query<{ c: number }>(
        `SELECT COUNT(*) AS c FROM "${table.name}"${whereSql}`,
        params,
      );
      return Number(rows[0]?.c ?? 0);
    },

    async upsertRow(table: TableDef, row: Record<string, unknown>) {
      const colNames = Object.keys(table.columns);
      const colsSql = colNames.map((c) => `"${c}"`).join(", ");
      const placeholders = colNames.map(() => "?").join(", ");
      const params = colNames.map((c) => encodeColumnValue(table.columns[c]!, row[c]));
      const pk = table.primaryKeyColumn;
      const updates = colNames
        .filter((c) => c !== pk)
        .map((c) => `"${c}" = excluded."${c}"`)
        .join(", ");
      const conflictSql = updates
        ? `ON CONFLICT("${pk}") DO UPDATE SET ${updates}`
        : `ON CONFLICT("${pk}") DO NOTHING`;
      await driver.run(
        `INSERT INTO "${table.name}" (${colsSql}) VALUES (${placeholders}) ${conflictSql}`,
        params,
      );
    },

    async deleteRow(table: TableDef, id: string | number) {
      const pk = table.primaryKeyColumn;
      const pkDef = table.columns[pk]!;
      const res = await driver.run(`DELETE FROM "${table.name}" WHERE "${pk}" = ?`, [
        encodeColumnValue(pkDef, id),
      ]);
      return res.changes > 0;
    },

    async getFieldMeta(tableName: string, id: string, field: string): Promise<SyncFieldMeta | null> {
      const rows = await driver.query<{ hlc: string; client_id: string }>(
        `SELECT "hlc", "client_id" FROM "_welt_sync_meta" WHERE "table_name" = ? AND "row_id" = ? AND "field" = ? LIMIT 1`,
        [tableName, id, field],
      );
      const r = rows[0];
      return r ? { table: tableName, id, field, hlc: r.hlc, clientId: r.client_id } : null;
    },

    async setFieldMeta(meta: SyncFieldMeta) {
      await driver.run(
        `INSERT INTO "_welt_sync_meta" ("table_name", "row_id", "field", "hlc", "client_id")
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT("table_name", "row_id", "field") DO UPDATE SET "hlc" = excluded."hlc", "client_id" = excluded."client_id"`,
        [meta.table, meta.id, meta.field, meta.hlc, meta.clientId],
      );
    },

    async appendOutbox(changes: readonly SyncFieldChange[]) {
      if (changes.length === 0) return;
      await driver.transaction(async () => {
        for (const ch of changes) {
          await driver.run(
            `INSERT OR REPLACE INTO "_welt_sync_outbox" ("hlc", "table_name", "row_id", "field", "value_json", "client_id")
             VALUES (?, ?, ?, ?, ?, ?)`,
            [ch.hlc, ch.table, ch.id, ch.field, JSON.stringify(ch.value ?? null), ch.clientId],
          );
        }
      });
    },

    async readOutbox(): Promise<SyncFieldChange[]> {
      const rows = await driver.query<{
        hlc: string;
        table_name: string;
        row_id: string;
        field: string;
        value_json: string;
        client_id: string;
      }>(`SELECT * FROM "_welt_sync_outbox" ORDER BY "hlc" ASC`);
      return rows.map((r) => ({
        table: r.table_name,
        id: r.row_id,
        field: r.field,
        value: JSON.parse(r.value_json),
        hlc: r.hlc,
        clientId: r.client_id,
      }));
    },

    async clearOutboxThrough(hlcs: ReadonlySet<string>) {
      if (hlcs.size === 0) return;
      await driver.transaction(async () => {
        for (const hlc of hlcs) {
          await driver.run(`DELETE FROM "_welt_sync_outbox" WHERE "hlc" = ?`, [hlc]);
        }
      });
    },

    async getSyncState(key: string): Promise<string | null> {
      const rows = await driver.query<{ value: string }>(
        `SELECT "value" FROM "_welt_sync_state" WHERE "key" = ? LIMIT 1`,
        [key],
      );
      return rows[0]?.value ?? null;
    },

    async setSyncState(key: string, value: string) {
      await driver.run(
        `INSERT INTO "_welt_sync_state" ("key", "value") VALUES (?, ?)
         ON CONFLICT("key") DO UPDATE SET "value" = excluded."value"`,
        [key, value],
      );
    },

    async appendServerLog(change: SyncFieldChange): Promise<number> {
      await driver.run(
        `INSERT INTO "_welt_sync_server_log" ("table_name", "row_id", "field", "value_json", "hlc", "client_id")
         VALUES (?, ?, ?, ?, ?, ?)`,
        [
          change.table,
          change.id,
          change.field,
          JSON.stringify(change.value ?? null),
          change.hlc,
          change.clientId,
        ],
      );
      const rows = await driver.query<{ seq: number }>(
        `SELECT last_insert_rowid() AS seq`,
      );
      return Number(rows[0]?.seq ?? 0);
    },

    async readServerLogSince(cursor: number, limit = 500): Promise<SyncFieldChange[]> {
      const rows = await driver.query<{
        seq: number;
        table_name: string;
        row_id: string;
        field: string;
        value_json: string;
        hlc: string;
        client_id: string;
      }>(
        `SELECT * FROM "_welt_sync_server_log" WHERE "seq" > ? ORDER BY "seq" ASC LIMIT ?`,
        [Math.max(0, Math.trunc(cursor)), Math.max(1, Math.min(5000, Math.trunc(limit)))],
      );
      return rows.map((r) => ({
        seq: Number(r.seq),
        table: r.table_name,
        id: r.row_id,
        field: r.field,
        value: JSON.parse(r.value_json),
        hlc: r.hlc,
        clientId: r.client_id,
      }));
    },

    async ensureTableExists(table: TableDef) {
      for (const stmt of tableToCreateSql(table)) await driver.exec(stmt);
    },

    async addColumnToTable(tableName: string, columnName: string, def: AnyColumnDef) {
      assertSafeIdentifier(tableName, "table");
      assertSafeIdentifier(columnName, "column");
      const cols = await driver.query<{ name: string }>(`PRAGMA table_info("${tableName}")`);
      if (!cols.some((c) => c.name === columnName)) {
        await driver.exec(
          `ALTER TABLE "${tableName}" ADD COLUMN "${columnName}" ${sqlTypeForColumn(def.kind)}`,
        );
      }
    },

    async execRawSql(sql: string) {
      await driver.exec(sql);
    },

    async close() {
      await driver.close();
    },
  };
}
