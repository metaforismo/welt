import type { AnyColumnDef, AppliedMigration, Migration, TableDef, WeltSchema } from "./schema.js";

export type SqlParam = string | number | bigint | Uint8Array | null;

/**
 * Minimal SQLite host interface shared across Node (`node:sqlite`), Bun (`bun:sqlite`),
 * and the phone native host (`hosts/ios` SQLite3 C library).
 */
export interface SqliteDriver {
  readonly kind: "node-sqlite" | "bun-sqlite" | "phone-sqlite" | "custom-sqlite";
  exec(sql: string): Promise<void> | void;
  query<T = Record<string, unknown>>(
    sql: string,
    params?: readonly SqlParam[],
  ): Promise<T[]> | T[];
  run(
    sql: string,
    params?: readonly SqlParam[],
  ): Promise<{ readonly changes: number }> | { readonly changes: number };
  transaction<T>(fn: () => Promise<T> | T): Promise<T>;
  close(): Promise<void> | void;
}

export type WhereOp<T = unknown> =
  | T
  | {
      readonly $eq?: T;
      readonly $ne?: T;
      readonly $gt?: number | string;
      readonly $gte?: number | string;
      readonly $lt?: number | string;
      readonly $lte?: number | string;
      readonly $in?: readonly T[];
      readonly $contains?: string;
    };

export type WhereClause<TRow> = {
  readonly [K in keyof TRow]?: WhereOp<TRow[K]>;
};

export interface OrderByClause<TRow> {
  readonly column: keyof TRow & string;
  readonly direction?: "asc" | "desc";
}

export interface QuerySpec<TRow> {
  readonly where?: WhereClause<TRow>;
  readonly orderBy?: OrderByClause<TRow> | readonly OrderByClause<TRow>[];
  readonly limit?: number;
  readonly offset?: number;
}

export interface SyncFieldChange {
  readonly table: string;
  readonly id: string;
  readonly field: string;
  readonly value: unknown;
  readonly hlc: string;
  readonly clientId: string;
  readonly seq?: number;
}

export interface SyncFieldMeta {
  readonly table: string;
  readonly id: string;
  readonly field: string;
  readonly hlc: string;
  readonly clientId: string;
}

/**
 * Storage engine contract implemented by both `SqliteBackend` (Node/Bun/Phone)
 * and `IndexedDbBackend` (browser, zero WASM).
 */
export interface DataStoreBackend {
  readonly kind: string;
  init(schema: WeltSchema): Promise<void>;
  getAppliedMigrations(): Promise<AppliedMigration[]>;
  applyMigration(migration: Migration, checksum: string, schema: WeltSchema): Promise<void>;
  getRow(table: TableDef, id: string | number): Promise<Record<string, unknown> | null>;
  queryRows(
    table: TableDef,
    spec?: QuerySpec<Record<string, unknown>>,
  ): Promise<Record<string, unknown>[]>;
  countRows(table: TableDef, where?: WhereClause<Record<string, unknown>>): Promise<number>;
  upsertRow(table: TableDef, row: Record<string, unknown>): Promise<void>;
  deleteRow(table: TableDef, id: string | number): Promise<boolean>;
  // Sync metadata & offline outbox storage
  getFieldMeta(table: string, id: string, field: string): Promise<SyncFieldMeta | null>;
  setFieldMeta(meta: SyncFieldMeta): Promise<void>;
  appendOutbox(changes: readonly SyncFieldChange[]): Promise<void>;
  readOutbox(): Promise<SyncFieldChange[]>;
  clearOutboxThrough(hlcs: ReadonlySet<string>): Promise<void>;
  getSyncState(key: string): Promise<string | null>;
  setSyncState(key: string, value: string): Promise<void>;
  appendServerLog(change: SyncFieldChange): Promise<number>;
  readServerLogSince(cursor: number, limit?: number): Promise<SyncFieldChange[]>;
  ensureTableExists(table: TableDef): Promise<void>;
  addColumnToTable(tableName: string, columnName: string, def: AnyColumnDef): Promise<void>;
  execRawSql?(sql: string): Promise<void>;
  close(): Promise<void>;
}

export function isWhereOperatorObject(
  val: unknown,
): val is {
  readonly $eq?: unknown;
  readonly $ne?: unknown;
  readonly $gt?: number | string;
  readonly $gte?: number | string;
  readonly $lt?: number | string;
  readonly $lte?: number | string;
  readonly $in?: readonly unknown[];
  readonly $contains?: string;
} {
  if (!val || typeof val !== "object" || Array.isArray(val) || val instanceof Uint8Array) {
    return false;
  }
  const keys = Object.keys(val);
  return keys.length > 0 && keys.every((k) => k.startsWith("$"));
}

export function matchesWhereRow(
  row: Record<string, unknown>,
  where?: WhereClause<Record<string, unknown>>,
): boolean {
  if (!where) return true;
  for (const [col, cond] of Object.entries(where)) {
    if (cond === undefined) continue;
    const actual = row[col];
    if (isWhereOperatorObject(cond)) {
      if ("$eq" in cond && actual !== cond.$eq) return false;
      if ("$ne" in cond && actual === cond.$ne) return false;
      if ("$gt" in cond && !(typeof actual === typeof cond.$gt && (actual as number) > (cond.$gt as number))) {
        return false;
      }
      if ("$gte" in cond && !(typeof actual === typeof cond.$gte && (actual as number) >= (cond.$gte as number))) {
        return false;
      }
      if ("$lt" in cond && !(typeof actual === typeof cond.$lt && (actual as number) < (cond.$lt as number))) {
        return false;
      }
      if ("$lte" in cond && !(typeof actual === typeof cond.$lte && (actual as number) <= (cond.$lte as number))) {
        return false;
      }
      if ("$in" in cond && Array.isArray(cond.$in) && !cond.$in.includes(actual)) return false;
      if (
        "$contains" in cond &&
        typeof cond.$contains === "string" &&
        !(typeof actual === "string" && actual.toLowerCase().includes(cond.$contains.toLowerCase()))
      ) {
        return false;
      }
    } else {
      if (actual !== cond) return false;
    }
  }
  return true;
}

export function sortAndSliceRows(
  rows: Record<string, unknown>[],
  spec?: QuerySpec<Record<string, unknown>>,
): Record<string, unknown>[] {
  let out = rows;
  if (spec?.orderBy) {
    const clauses = Array.isArray(spec.orderBy) ? spec.orderBy : [spec.orderBy];
    out = [...rows].sort((a, b) => {
      for (const c of clauses) {
        const av = a[c.column];
        const bv = b[c.column];
        if (av === bv) continue;
        const dir = c.direction === "desc" ? -1 : 1;
        if (av === null || av === undefined) return -1 * dir;
        if (bv === null || bv === undefined) return 1 * dir;
        if (typeof av === "number" && typeof bv === "number") return (av - bv) * dir;
        return String(av).localeCompare(String(bv)) * dir;
      }
      return 0;
    });
  }
  const offset = spec?.offset ?? 0;
  const limit = spec?.limit;
  if (offset > 0 || limit !== undefined) {
    return out.slice(offset, limit !== undefined ? offset + limit : undefined);
  }
  return out;
}
