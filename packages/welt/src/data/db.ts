import { useEffect, useState } from "react";
import { createIndexedDbBackend } from "./browser.js";
import type {
  DataStoreBackend,
  QuerySpec,
  SqliteDriver,
  SyncFieldChange,
  WhereClause,
} from "./driver.js";
import {
  computeMigrationChecksum,
  validateMigrationList,
  type AnyColumnDef,
  type AppliedMigration,
  type InferInsert,
  type InferRow,
  type Migration,
  type SchemaTables,
  type TableDef,
  type WeltSchema,
} from "./schema.js";
import { createSqliteBackend, createSqliteDriver } from "./sqlite.js";

export const TOMBSTONE_FIELD = "__deleted__";

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

/**
 * Hybrid Logical Clock (HLC) producing lexicographically ordered timestamps:
 * `<13-digit-ms>-<4-digit-counter>-<clientId>`.
 */
export class HybridLogicalClock {
  private lastMs = 0;
  private counter = 0;
  readonly clientId: string;
  private readonly nowFn: () => number;

  constructor(clientId: string, nowFn: () => number = () => Date.now()) {
    this.clientId = clientId.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 32) || "client";
    this.nowFn = nowFn;
  }

  tick(): string {
    const physical = Math.max(0, Math.trunc(this.nowFn()));
    if (physical > this.lastMs) {
      this.lastMs = physical;
      this.counter = 0;
    } else {
      this.counter += 1;
    }
    return `${String(this.lastMs).padStart(13, "0")}-${String(this.counter).padStart(4, "0")}-${this.clientId}`;
  }

  receive(remoteHlc: string): void {
    const parsed = parseHlc(remoteHlc);
    if (!parsed) return;
    const physical = Math.max(0, Math.trunc(this.nowFn()));
    if (physical > this.lastMs && physical > parsed.ms) {
      this.lastMs = physical;
      this.counter = 0;
    } else if (parsed.ms > this.lastMs) {
      this.lastMs = parsed.ms;
      this.counter = parsed.counter + 1;
    } else if (parsed.ms === this.lastMs) {
      this.counter = Math.max(this.counter, parsed.counter) + 1;
    } else {
      this.counter += 1;
    }
  }
}

export function parseHlc(hlc: string): {
  readonly ms: number;
  readonly counter: number;
  readonly clientId: string;
} | null {
  const m = /^(\d{13})-(\d{4})-(.+)$/.exec(hlc);
  if (!m) return null;
  return { ms: Number(m[1]), counter: Number(m[2]), clientId: m[3]! };
}

/**
 * Total order comparator for HLC strings (higher timestamp wins; counter, then clientId breaks ties).
 */
export function compareHlc(a: string, b: string): number {
  if (a === b) return 0;
  return a > b ? 1 : -1;
}

export interface LiveQueryHandle<TRow> {
  all(): Promise<TRow[]>;
  first(): Promise<TRow | null>;
  count(): Promise<number>;
  subscribe(listener: (rows: TRow[]) => void): () => void;
}

export interface TableAccessor<TTable extends TableDef> {
  readonly def: TTable;
  get(id: string | number): Promise<InferRow<TTable> | null>;
  insert(input: InferInsert<TTable>): Promise<InferRow<TTable>>;
  upsert(input: InferInsert<TTable>): Promise<InferRow<TTable>>;
  update(
    id: string | number,
    patch: Partial<InferRow<TTable>>,
  ): Promise<InferRow<TTable> | null>;
  delete(id: string | number): Promise<boolean>;
  query(spec?: QuerySpec<InferRow<TTable>>): LiveQueryHandle<InferRow<TTable>>;
}

export interface OpenDatabaseOptions<TTables extends SchemaTables> {
  readonly schema: WeltSchema<TTables>;
  readonly migrations?: readonly Migration[];
  /** File path for SQLite in Node/Bun (defaults to `":memory:"`). */
  readonly filename?: string;
  /** Database name for Browser IndexedDB (defaults to `"welt-data"`). */
  readonly name?: string;
  /** Explicit SQLite driver (Node, Bun, or iOS phone host implementation). */
  readonly driver?: SqliteDriver;
  /** Explicit storage backend (e.g. `createIndexedDbBackend("app")` or custom). */
  readonly backend?: DataStoreBackend;
  /** Enable field-level LWW change tracking & offline outbox for sync. */
  readonly sync?: boolean | { readonly clientId?: string; readonly now?: () => number };
}

export interface RemoteApplyResult {
  readonly applied: readonly SyncFieldChange[];
  readonly skipped: number;
}

export interface WeltDatabase<TTables extends SchemaTables = SchemaTables> {
  readonly kind: string;
  readonly schema: WeltSchema<TTables>;
  readonly backend: DataStoreBackend;
  readonly clientId: string;
  readonly syncEnabled: boolean;
  migrate(migrations?: readonly Migration[]): Promise<AppliedMigration[]>;
  appliedMigrations(): Promise<AppliedMigration[]>;
  table<K extends keyof TTables & string>(name: K): TableAccessor<TTables[K]>;
  subscribeTable(tableName: keyof TTables & string, listener: () => void): () => void;
  applyRemoteChanges(
    changes: readonly SyncFieldChange[],
    options?: { readonly recordServerLog?: boolean },
  ): Promise<RemoteApplyResult>;
  pendingOutbox(): Promise<SyncFieldChange[]>;
  acknowledgeOutbox(hlcs: ReadonlySet<string>): Promise<void>;
  close(): Promise<void>;
}

function validateAndCoerceValue(
  tableName: string,
  colName: string,
  def: AnyColumnDef,
  raw: unknown,
): unknown {
  if (raw === undefined) {
    if (def.hasDefault) {
      return typeof def.defaultValue === "function"
        ? (def.defaultValue as () => unknown)()
        : def.defaultValue;
    }
    if (def.isNullable) return null;
    throw new Error(
      `[WELT_ERR_DATA_VALIDATION] Missing required column "${colName}" on table "${tableName}".`,
    );
  }
  if (raw === null) {
    if (def.isNullable) return null;
    throw new Error(
      `[WELT_ERR_DATA_VALIDATION] Column "${colName}" on table "${tableName}" cannot be null.`,
    );
  }
  switch (def.kind) {
    case "text":
      if (typeof raw !== "string") {
        throw new Error(
          `[WELT_ERR_DATA_VALIDATION] Column "${tableName}.${colName}" expects string.`,
        );
      }
      return raw;
    case "integer":
    case "timestamp":
      if (typeof raw !== "number" || !Number.isFinite(raw)) {
        throw new Error(
          `[WELT_ERR_DATA_VALIDATION] Column "${tableName}.${colName}" expects finite integer.`,
        );
      }
      return Math.trunc(raw);
    case "real":
      if (typeof raw !== "number" || !Number.isFinite(raw)) {
        throw new Error(
          `[WELT_ERR_DATA_VALIDATION] Column "${tableName}.${colName}" expects finite number.`,
        );
      }
      return raw;
    case "boolean":
      if (typeof raw !== "boolean") {
        throw new Error(
          `[WELT_ERR_DATA_VALIDATION] Column "${tableName}.${colName}" expects boolean.`,
        );
      }
      return raw;
    case "json":
      return raw;
  }
}

function normalizeFullRow(
  table: TableDef,
  input: Record<string, unknown>,
): Record<string, unknown> {
  for (const key of Object.keys(input)) {
    if (FORBIDDEN_KEYS.has(key)) {
      throw new Error(`[WELT_ERR_DATA_VALIDATION] Forbidden key "${key}" in row input.`);
    }
  }
  const out: Record<string, unknown> = {};
  for (const [colName, def] of Object.entries(table.columns)) {
    out[colName] = validateAndCoerceValue(table.name, colName, def, input[colName]);
  }
  return out;
}

function defaultClientId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID().replace(/-/g, "").slice(0, 12);
  }
  return `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

async function resolveDefaultBackend<TTables extends SchemaTables>(
  options: OpenDatabaseOptions<TTables>,
): Promise<DataStoreBackend> {
  if (options.backend) return options.backend;
  if (options.driver) return createSqliteBackend(options.driver);
  const isBrowser =
    typeof window !== "undefined" &&
    typeof globalThis.indexedDB !== "undefined" &&
    typeof process === "undefined";
  if (isBrowser) {
    return createIndexedDbBackend(options.name ?? "welt-data");
  }
  const driver = await createSqliteDriver(options.filename ?? ":memory:");
  return createSqliteBackend(driver);
}

/**
 * Opens a typed Welt database (SQLite in Node/Bun/Phone, IndexedDB in Browser),
 * runs migrations once and in order, and exposes typed CRUD, live queries, and LWW sync.
 */
export async function openDatabase<TTables extends SchemaTables>(
  options: OpenDatabaseOptions<TTables>,
): Promise<WeltDatabase<TTables>> {
  const backend = await resolveDefaultBackend(options);
  await backend.init(options.schema);

  const syncEnabled = Boolean(options.sync);
  const syncCfg = typeof options.sync === "object" ? options.sync : {};
  const clientId = syncCfg.clientId ?? defaultClientId();
  const hlc = new HybridLogicalClock(clientId, syncCfg.now);

  const tableListeners = new Map<string, Set<() => void>>();

  const notifyTable = (tableName: string): void => {
    const set = tableListeners.get(tableName);
    if (!set) return;
    for (const fn of [...set]) fn();
  };

  const runMigrations = async (
    list: readonly Migration[] = options.migrations ?? [],
  ): Promise<AppliedMigration[]> => {
    const sorted = validateMigrationList(list);
    const applied = await backend.getAppliedMigrations();
    const appliedByVersion = new Map<number, AppliedMigration>();
    let highestApplied = 0;

    for (const a of applied) {
      appliedByVersion.set(a.version, a);
      if (a.version > highestApplied) highestApplied = a.version;
    }

    const newlyApplied: AppliedMigration[] = [];
    for (const m of sorted) {
      const checksum = computeMigrationChecksum(m);
      const prev = appliedByVersion.get(m.version);
      if (prev) {
        if (prev.checksum !== checksum) {
          throw new Error(
            `[WELT_ERR_DATA_MIGRATION_DRIFT] Migration v${m.version} ("${m.name}") changed after being applied.`,
          );
        }
        continue;
      }
      if (m.version < highestApplied) {
        throw new Error(
          `[WELT_ERR_DATA_MIGRATION_ORDER] Migration v${m.version} ("${m.name}") is lower than already-applied v${highestApplied}.`,
        );
      }
      await backend.applyMigration(m, checksum, options.schema);
      highestApplied = m.version;
      newlyApplied.push({
        version: m.version,
        name: m.name,
        checksum,
        appliedAt: Date.now(),
      });
    }
    return newlyApplied;
  };

  if (options.migrations && options.migrations.length > 0) {
    await runMigrations(options.migrations);
  }

  const recordLocalFieldChanges = async (
    tableName: string,
    rowId: string,
    fields: Readonly<Record<string, unknown>>,
  ): Promise<void> => {
    if (!syncEnabled) return;
    const changes: SyncFieldChange[] = [];
    for (const [field, value] of Object.entries(fields)) {
      const stamp = hlc.tick();
      await backend.setFieldMeta({ table: tableName, id: rowId, field, hlc: stamp, clientId });
      changes.push({
        table: tableName,
        id: rowId,
        field,
        value,
        hlc: stamp,
        clientId,
      });
    }
    await backend.appendOutbox(changes);
  };

  const applyRemoteChanges = async (
    changes: readonly SyncFieldChange[],
    applyOpts: { readonly recordServerLog?: boolean } = {},
  ): Promise<RemoteApplyResult> => {
    const applied: SyncFieldChange[] = [];
    let skipped = 0;
    const touchedTables = new Set<string>();

    // Group incoming field changes by table+rowId while checking per-field HLC!
    const byRow = new Map<string, { table: TableDef; id: string; winners: SyncFieldChange[] }>();

    for (const ch of changes) {
      const table = options.schema.tables[ch.table];
      if (!table) {
        skipped++;
        continue;
      }
      if (ch.field !== TOMBSTONE_FIELD && !(ch.field in table.columns)) {
        skipped++;
        continue;
      }
      if (!parseHlc(ch.hlc)) {
        skipped++;
        continue;
      }

      hlc.receive(ch.hlc);

      const existing = await backend.getFieldMeta(ch.table, ch.id, ch.field);
      if (existing && compareHlc(ch.hlc, existing.hlc) <= 0) {
        skipped++;
        continue;
      }

      await backend.setFieldMeta({
        table: ch.table,
        id: ch.id,
        field: ch.field,
        hlc: ch.hlc,
        clientId: ch.clientId,
      });

      let seq: number | undefined = ch.seq;
      if (applyOpts.recordServerLog) {
        seq = await backend.appendServerLog(ch);
      }

      const winning: SyncFieldChange = seq !== undefined ? { ...ch, seq } : ch;
      applied.push(winning);
      touchedTables.add(ch.table);

      const rowKey = `${ch.table}\0${ch.id}`;
      let group = byRow.get(rowKey);
      if (!group) {
        group = { table, id: ch.id, winners: [] };
        byRow.set(rowKey, group);
      }
      group.winners.push(winning);
    }

    // Reconcile each touched row using its winning field values & tombstone HLC.
    for (const { table, id, winners } of byRow.values()) {
      const pk = table.primaryKeyColumn;
      const pkDef = table.columns[pk]!;
      const typedId =
        pkDef.kind === "integer" || pkDef.kind === "timestamp" || pkDef.kind === "real"
          ? Number(id)
          : id;

      const deleteMeta = await backend.getFieldMeta(table.name, id, TOMBSTONE_FIELD);
      const existingRow = await backend.getRow(table, typedId);

      // Check whether tombstone is newer than every live field update on this row.
      let maxLiveHlc = "";
      for (const col of Object.keys(table.columns)) {
        const m = await backend.getFieldMeta(table.name, id, col);
        if (m && compareHlc(m.hlc, maxLiveHlc) > 0) maxLiveHlc = m.hlc;
      }
      const deletedWins = Boolean(deleteMeta && (!maxLiveHlc || compareHlc(deleteMeta.hlc, maxLiveHlc) > 0));

      const deletedChange = winners.find((w) => w.field === TOMBSTONE_FIELD);
      if (deletedWins && (deletedChange?.value === true || !existingRow)) {
        await backend.deleteRow(table, typedId);
        continue;
      }

      const draft: Record<string, unknown> = existingRow ? { ...existingRow } : { [pk]: typedId };
      for (const w of winners) {
        if (w.field === TOMBSTONE_FIELD) continue;
        draft[w.field] = w.value;
      }

      // Fill defaults / nullable fallbacks for any missing columns on partial sync arrival.
      for (const [colName, colDef] of Object.entries(table.columns)) {
        if (draft[colName] === undefined) {
          if (colDef.hasDefault) {
            draft[colName] =
              typeof colDef.defaultValue === "function"
                ? (colDef.defaultValue as () => unknown)()
                : colDef.defaultValue;
          } else if (colDef.isNullable) {
            draft[colName] = null;
          } else if (colDef.kind === "text") {
            draft[colName] = "";
          } else if (colDef.kind === "boolean") {
            draft[colName] = false;
          } else if (colDef.kind === "json") {
            draft[colName] = null;
          } else {
            draft[colName] = 0;
          }
        }
      }
      await backend.upsertRow(table, draft);
    }

    for (const tbl of touchedTables) notifyTable(tbl);
    return { applied, skipped };
  };

  const subscribeTable = (tableName: string, listener: () => void): (() => void) => {
    let set = tableListeners.get(tableName);
    if (!set) {
      set = new Set();
      tableListeners.set(tableName, set);
    }
    set.add(listener);
    return () => {
      set?.delete(listener);
    };
  };

  const createTableAccessor = <TTable extends TableDef>(table: TTable): TableAccessor<TTable> => {
    const pk = table.primaryKeyColumn;

    return {
      def: table,

      async get(id: string | number) {
        const row = await backend.getRow(table, id);
        return (row as InferRow<TTable> | null) ?? null;
      },

      async insert(input: InferInsert<TTable>) {
        const row = normalizeFullRow(table, input as Record<string, unknown>);
        const idVal = row[pk] as string | number;
        const existing = await backend.getRow(table, idVal);
        if (existing) {
          throw new Error(
            `[WELT_ERR_DATA_CONFLICT] Row with ${pk}="${String(idVal)}" already exists in "${table.name}".`,
          );
        }
        await backend.upsertRow(table, row);
        await recordLocalFieldChanges(table.name, String(idVal), row);
        notifyTable(table.name);
        return row as InferRow<TTable>;
      },

      async upsert(input: InferInsert<TTable>) {
        const row = normalizeFullRow(table, input as Record<string, unknown>);
        const idVal = row[pk] as string | number;
        await backend.upsertRow(table, row);
        await recordLocalFieldChanges(table.name, String(idVal), row);
        notifyTable(table.name);
        return row as InferRow<TTable>;
      },

      async update(id: string | number, patch: Partial<InferRow<TTable>>) {
        const existing = await backend.getRow(table, id);
        if (!existing) return null;
        const patchRec = patch as Record<string, unknown>;
        const changedFields: Record<string, unknown> = {};
        const nextRow: Record<string, unknown> = { ...existing };

        for (const [key, val] of Object.entries(patchRec)) {
          if (FORBIDDEN_KEYS.has(key) || val === undefined) continue;
          if (key === pk) continue;
          const colDef = table.columns[key];
          if (!colDef) {
            throw new Error(
              `[WELT_ERR_DATA_VALIDATION] Unknown column "${key}" on table "${table.name}".`,
            );
          }
          const coerced = validateAndCoerceValue(table.name, key, colDef, val);
          nextRow[key] = coerced;
          changedFields[key] = coerced;
        }

        await backend.upsertRow(table, nextRow);
        if (Object.keys(changedFields).length > 0) {
          await recordLocalFieldChanges(table.name, String(id), changedFields);
        }
        notifyTable(table.name);
        return nextRow as InferRow<TTable>;
      },

      async delete(id: string | number) {
        const removed = await backend.deleteRow(table, id);
        if (removed) {
          await recordLocalFieldChanges(table.name, String(id), { [TOMBSTONE_FIELD]: true });
          notifyTable(table.name);
        }
        return removed;
      },

      query(spec?: QuerySpec<InferRow<TTable>>): LiveQueryHandle<InferRow<TTable>> {
        const runAll = async (): Promise<InferRow<TTable>[]> => {
          const rows = await backend.queryRows(
            table,
            spec as QuerySpec<Record<string, unknown>> | undefined,
          );
          return rows as InferRow<TTable>[];
        };

        return {
          all: runAll,
          async first() {
            const rows = await backend.queryRows(table, {
              ...(spec as QuerySpec<Record<string, unknown>> | undefined),
              limit: 1,
            });
            return (rows[0] as InferRow<TTable> | undefined) ?? null;
          },
          async count() {
            return backend.countRows(
              table,
              spec?.where as WhereClause<Record<string, unknown>> | undefined,
            );
          },
          subscribe(listener: (rows: InferRow<TTable>[]) => void): () => void {
            let active = true;
            let seq = 0;
            const emit = (): void => {
              const mySeq = ++seq;
              void runAll().then((rows) => {
                if (active && mySeq === seq) {
                  listener(rows);
                }
              });
            };
            emit();
            const unsub = subscribeTable(table.name, emit);
            return () => {
              active = false;
              unsub();
            };
          },
        };
      },
    };
  };

  return {
    kind: backend.kind,
    schema: options.schema,
    backend,
    clientId,
    syncEnabled,
    migrate: runMigrations,
    appliedMigrations: () => backend.getAppliedMigrations(),
    table<K extends keyof TTables & string>(name: K): TableAccessor<TTables[K]> {
      const def = options.schema.tables[name];
      if (!def) {
        throw new Error(`[WELT_ERR_DATA_SCHEMA] Unknown table "${name}".`);
      }
      return createTableAccessor(def);
    },
    subscribeTable: (name, listener) => subscribeTable(name, listener),
    applyRemoteChanges,
    pendingOutbox: () => backend.readOutbox(),
    acknowledgeOutbox: (hlcs) => backend.clearOutboxThrough(hlcs),
    async close() {
      tableListeners.clear();
      await backend.close();
    },
  };
}

/**
 * React hook subscribing to a live Welt query (re-renders automatically on local writes or sync).
 */
export function useLiveQuery<
  TTables extends SchemaTables,
  K extends keyof TTables & string,
>(
  db: WeltDatabase<TTables> | null,
  tableName: K,
  spec?: QuerySpec<InferRow<TTables[K]>>,
): { readonly data: readonly InferRow<TTables[K]>[]; readonly loading: boolean } {
  const [data, setData] = useState<readonly InferRow<TTables[K]>[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const specKey = JSON.stringify(spec ?? null);

  useEffect(() => {
    if (!db) return;
    setLoading(true);
    const parsedSpec = specKey === "null" ? undefined : (JSON.parse(specKey) as QuerySpec<InferRow<TTables[K]>>);
    const unsub = db
      .table(tableName)
      .query(parsedSpec)
      .subscribe((rows) => {
        setData(rows);
        setLoading(false);
      });
    return unsub;
  }, [db, tableName, specKey]);

  return { data, loading };
}
