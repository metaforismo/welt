export type ColumnKind = "text" | "integer" | "real" | "boolean" | "json" | "timestamp";

const SAFE_IDENT_RE = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export function assertSafeIdentifier(name: string, label = "identifier"): string {
  if (!SAFE_IDENT_RE.test(name) || FORBIDDEN_KEYS.has(name)) {
    throw new Error(
      `[WELT_ERR_DATA_SCHEMA] Invalid SQL ${label} "${name}". Use letters, digits, and underscores starting with a letter or underscore.`,
    );
  }
  return name;
}

export interface ColumnDef<
  TValue = unknown,
  TNullable extends boolean = false,
  THasDefault extends boolean = false,
  TPrimary extends boolean = false,
> {
  readonly kind: ColumnKind;
  readonly isPrimaryKey: TPrimary;
  readonly isNullable: TNullable;
  readonly isUnique: boolean;
  readonly hasDefault: THasDefault;
  readonly defaultValue?: TValue | (() => TValue);
  readonly foreignKey?: { readonly table: string; readonly column: string };
  readonly _type?: TValue;
}

export interface ColumnBuilder<
  TValue,
  TNullable extends boolean = false,
  THasDefault extends boolean = false,
  TPrimary extends boolean = false,
> extends ColumnDef<TValue, TNullable, THasDefault, TPrimary> {
  primaryKey(): ColumnBuilder<TValue, false, THasDefault, true>;
  notNull(): ColumnBuilder<TValue, false, THasDefault, TPrimary>;
  nullable(): ColumnBuilder<TValue | null, true, THasDefault, TPrimary>;
  unique(): ColumnBuilder<TValue, TNullable, THasDefault, TPrimary>;
  default(
    value: TValue | (() => TValue),
  ): ColumnBuilder<TValue, TNullable, true, TPrimary>;
  references(
    table: string,
    column: string,
  ): ColumnBuilder<TValue, TNullable, THasDefault, TPrimary>;
}

function makeColumn<TValue>(kind: ColumnKind): ColumnBuilder<TValue, false, false, false> {
  const build = <V, N extends boolean, D extends boolean, P extends boolean>(
    state: ColumnDef<V, N, D, P>,
  ): ColumnBuilder<V, N, D, P> => ({
    ...state,
    primaryKey() {
      return build<V, false, D, true>({
        ...state,
        isPrimaryKey: true,
        isNullable: false,
      });
    },
    notNull() {
      return build<V, false, D, P>({
        ...state,
        isNullable: false,
      });
    },
    nullable() {
      return build<V | null, true, D, P>({
        ...state,
        isNullable: true,
      });
    },
    unique() {
      return build<V, N, D, P>({
        ...state,
        isUnique: true,
      });
    },
    default(value) {
      return build<V, N, true, P>({
        ...state,
        hasDefault: true,
        defaultValue: value,
      });
    },
    references(table: string, col: string) {
      assertSafeIdentifier(table, "table");
      assertSafeIdentifier(col, "column");
      return build<V, N, D, P>({
        ...state,
        foreignKey: { table, column: col },
      });
    },
  });

  return build<TValue, false, false, false>({
    kind,
    isPrimaryKey: false,
    isNullable: false,
    isUnique: false,
    hasDefault: false,
  });
}

export const column = {
  text: () => makeColumn<string>("text"),
  integer: () => makeColumn<number>("integer"),
  real: () => makeColumn<number>("real"),
  boolean: () => makeColumn<boolean>("boolean"),
  timestamp: () => makeColumn<number>("timestamp"),
  json: <T = unknown>() => makeColumn<T>("json"),
};

export type AnyColumnDef = ColumnDef<unknown, boolean, boolean, boolean>;

export interface TableIndex {
  readonly name: string;
  readonly columns: readonly string[];
  readonly unique?: boolean;
}

export interface TableDef<
  TName extends string = string,
  TCols extends Record<string, AnyColumnDef> = Record<string, AnyColumnDef>,
> {
  readonly name: TName;
  readonly columns: TCols;
  readonly primaryKeyColumn: string;
  readonly indexes: readonly TableIndex[];
}

export type InferColumnType<C> =
  C extends ColumnDef<infer T, infer N, boolean, boolean>
    ? N extends true
      ? T | null
      : T
    : unknown;

type OptionalInsertKeys<TCols extends Record<string, AnyColumnDef>> = {
  [K in keyof TCols]: TCols[K] extends ColumnDef<unknown, true, boolean, boolean>
    ? K
    : TCols[K] extends ColumnDef<unknown, boolean, true, boolean>
      ? K
      : never;
}[keyof TCols];

type RequiredInsertKeys<TCols extends Record<string, AnyColumnDef>> = Exclude<
  keyof TCols,
  OptionalInsertKeys<TCols>
>;

export type InferRow<TTable> =
  TTable extends TableDef<string, infer TCols>
    ? { readonly [K in keyof TCols]: InferColumnType<TCols[K]> }
    : Record<string, unknown>;

export type InferInsert<TTable> =
  TTable extends TableDef<string, infer TCols>
    ? { [K in RequiredInsertKeys<TCols>]: InferColumnType<TCols[K]> } & {
        [K in OptionalInsertKeys<TCols>]?: InferColumnType<TCols[K]>;
      }
    : Record<string, unknown>;

export function defineTable<
  TName extends string,
  TCols extends Record<string, AnyColumnDef>,
>(
  name: TName,
  columns: TCols,
  options: { readonly indexes?: readonly TableIndex[] } = {},
): TableDef<TName, TCols> {
  assertSafeIdentifier(name, "table name");
  const colNames = Object.keys(columns);
  if (colNames.length === 0) {
    throw new Error(`[WELT_ERR_DATA_SCHEMA] Table "${name}" must define at least one column.`);
  }

  let pk: string | null = null;
  for (const colName of colNames) {
    assertSafeIdentifier(colName, "column name");
    const def = columns[colName]!;
    if (def.isPrimaryKey) {
      if (pk !== null) {
        throw new Error(
          `[WELT_ERR_DATA_SCHEMA] Table "${name}" defines multiple primary keys ("${pk}" and "${colName}").`,
        );
      }
      pk = colName;
    }
  }
  if (!pk) {
    throw new Error(
      `[WELT_ERR_DATA_SCHEMA] Table "${name}" must mark one column with .primaryKey().`,
    );
  }

  const indexes = options.indexes ?? [];
  for (const idx of indexes) {
    assertSafeIdentifier(idx.name, "index name");
    for (const c of idx.columns) {
      if (!(c in columns)) {
        throw new Error(
          `[WELT_ERR_DATA_SCHEMA] Index "${idx.name}" references unknown column "${c}" on table "${name}".`,
        );
      }
    }
  }

  return {
    name,
    columns,
    primaryKeyColumn: pk,
    indexes,
  };
}

export type SchemaTables = Record<string, TableDef<string, Record<string, AnyColumnDef>>>;

export interface WeltSchema<TTables extends SchemaTables = SchemaTables> {
  readonly tables: TTables;
}

export function defineSchema<TTables extends SchemaTables>(tables: TTables): WeltSchema<TTables> {
  for (const [key, tbl] of Object.entries(tables)) {
    if (key !== tbl.name) {
      throw new Error(
        `[WELT_ERR_DATA_SCHEMA] Schema key "${key}" must match table name "${tbl.name}".`,
      );
    }
  }
  return { tables };
}

export function sqlTypeForColumn(kind: ColumnKind): string {
  switch (kind) {
    case "text":
    case "json":
      return "TEXT";
    case "integer":
    case "boolean":
    case "timestamp":
      return "INTEGER";
    case "real":
      return "REAL";
  }
}

export function tableToCreateSql(table: TableDef): readonly string[] {
  const colClauses: string[] = [];
  for (const [colName, def] of Object.entries(table.columns)) {
    const parts = [`"${colName}"`, sqlTypeForColumn(def.kind)];
    if (def.isPrimaryKey) parts.push("PRIMARY KEY");
    if (!def.isNullable && !def.isPrimaryKey) parts.push("NOT NULL");
    if (def.isUnique && !def.isPrimaryKey) parts.push("UNIQUE");
    if (def.foreignKey) {
      parts.push(`REFERENCES "${def.foreignKey.table}"("${def.foreignKey.column}")`);
    }
    colClauses.push(parts.join(" "));
  }
  const statements = [
    `CREATE TABLE IF NOT EXISTS "${table.name}" (${colClauses.join(", ")})`,
  ];
  for (const idx of table.indexes) {
    const unique = idx.unique ? "UNIQUE " : "";
    const cols = idx.columns.map((c) => `"${c}"`).join(", ");
    statements.push(
      `CREATE ${unique}INDEX IF NOT EXISTS "${idx.name}" ON "${table.name}" (${cols})`,
    );
  }
  return statements;
}

export interface MigrationContext {
  createTable(table: TableDef): Promise<void>;
  addColumn(tableName: string, columnName: string, def: AnyColumnDef): Promise<void>;
  execSql(sql: string): Promise<void>;
}

export interface Migration {
  readonly version: number;
  readonly name: string;
  readonly up: string | readonly string[] | ((ctx: MigrationContext) => Promise<void> | void);
}

export interface AppliedMigration {
  readonly version: number;
  readonly name: string;
  readonly checksum: string;
  readonly appliedAt: number;
}

export function computeMigrationChecksum(m: Migration): string {
  const body =
    typeof m.up === "string"
      ? m.up
      : Array.isArray(m.up)
        ? m.up.join(";\n")
        : m.up.toString();
  const payload = `${m.version}:${m.name}:${body}`;
  // Deterministic 64-bit FNV-1a hex hash (works in Node, Bun, Browser, and JSC without node:crypto!).
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < payload.length; i++) {
    const c = payload.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, "0")}${(h2 >>> 0).toString(16).padStart(8, "0")}`;
}

export function validateMigrationList(migrations: readonly Migration[]): Migration[] {
  const seen = new Set<number>();
  for (const m of migrations) {
    if (!Number.isInteger(m.version) || m.version <= 0) {
      throw new Error(
        `[WELT_ERR_DATA_MIGRATION] Migration "${m.name}" must have a positive integer version, got ${m.version}.`,
      );
    }
    if (seen.has(m.version)) {
      throw new Error(
        `[WELT_ERR_DATA_MIGRATION] Duplicate migration version ${m.version}.`,
      );
    }
    seen.add(m.version);
  }
  return [...migrations].sort((a, b) => a.version - b.version);
}
