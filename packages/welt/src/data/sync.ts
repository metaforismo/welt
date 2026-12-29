import type { WeltDatabase } from "./db.js";
import type { SyncFieldChange } from "./driver.js";
import type { SchemaTables } from "./schema.js";

export interface SyncPushPullRequest {
  readonly clientId: string;
  readonly cursor: number;
  readonly changes: readonly SyncFieldChange[];
}

export interface SyncPushPullResponse {
  readonly ok: boolean;
  readonly cursor: number;
  readonly accepted: number;
  readonly skipped: number;
  readonly changes: readonly SyncFieldChange[];
}

export interface SyncHandlerOptions {
  /** Optional authorization hook returning null/undefined if allowed, or an HTTP Response (e.g. 401/403). */
  readonly authorize?: (request: Request) => Promise<Response | null | undefined> | Response | null | undefined;
  readonly maxChangesPerPush?: number;
  readonly maxPullBatch?: number;
}

/**
 * Creates a standard Fetch `(request: Request) => Promise<Response>` sync endpoint
 * you can export directly from `app/api/sync+api.ts`.
 * Merges incoming field changes using per-field Last-Write-Wins (HLC) and returns
 * all server changes since the client's cursor.
 */
export function createSyncHandler<TTables extends SchemaTables>(
  serverDb: WeltDatabase<TTables>,
  options: SyncHandlerOptions = {},
): (request: Request) => Promise<Response> {
  const maxChanges = options.maxChangesPerPush ?? 1000;
  const maxPull = options.maxPullBatch ?? 1000;

  return async (request: Request): Promise<Response> => {
    if (request.method !== "POST") {
      return new Response(JSON.stringify({ ok: false, error: "Method not allowed." }), {
        status: 405,
        headers: { "content-type": "application/json; charset=utf-8" },
      });
    }

    if (options.authorize) {
      const denied = await options.authorize(request);
      if (denied) return denied;
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return new Response(JSON.stringify({ ok: false, error: "Invalid JSON sync payload." }), {
        status: 400,
        headers: { "content-type": "application/json; charset=utf-8" },
      });
    }

    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return new Response(JSON.stringify({ ok: false, error: "Sync payload must be an object." }), {
        status: 400,
        headers: { "content-type": "application/json; charset=utf-8" },
      });
    }

    const rec = body as Partial<SyncPushPullRequest>;
    const clientId = typeof rec.clientId === "string" ? rec.clientId.trim() : "";
    const cursor = typeof rec.cursor === "number" && Number.isFinite(rec.cursor) && rec.cursor >= 0
      ? Math.trunc(rec.cursor)
      : 0;
    const changes = Array.isArray(rec.changes) ? rec.changes : [];

    if (!clientId) {
      return new Response(JSON.stringify({ ok: false, error: "Missing clientId." }), {
        status: 400,
        headers: { "content-type": "application/json; charset=utf-8" },
      });
    }
    if (changes.length > maxChanges) {
      return new Response(
        JSON.stringify({ ok: false, error: `Too many changes in one sync batch (max ${maxChanges}).` }),
        { status: 413, headers: { "content-type": "application/json; charset=utf-8" } },
      );
    }

    const applied = await serverDb.applyRemoteChanges(changes, { recordServerLog: true });
    const pulled = await serverDb.backend.readServerLogSince(cursor, maxPull);
    const nextCursor = pulled.length > 0 ? (pulled[pulled.length - 1]!.seq ?? cursor) : cursor;

    const payload: SyncPushPullResponse = {
      ok: true,
      cursor: nextCursor,
      accepted: applied.applied.length,
      skipped: applied.skipped,
      changes: pulled,
    };

    return new Response(JSON.stringify(payload), {
      status: 200,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
      },
    });
  };
}

export interface SyncClientOptions {
  /** URL of your server's sync endpoint (e.g. `"/api/sync"` or `"https://app.example/api/sync"`). */
  readonly endpoint: string;
  /** Optional custom fetch implementation (useful for tests or injecting auth headers). */
  readonly fetch?: typeof fetch;
  readonly headers?: Readonly<Record<string, string>>;
}

export interface SyncRunResult {
  readonly ok: boolean;
  readonly pushed: number;
  readonly pulled: number;
  readonly applied: number;
  readonly cursor: number;
  readonly offline?: boolean;
  readonly error?: string;
}

export interface SyncClient {
  sync(): Promise<SyncRunResult>;
  pendingCount(): Promise<number>;
  cursor(): Promise<number>;
}

/**
 * Creates a client sync runner for a `WeltDatabase` (`sync: true`).
 * Keeps offline changes in the persistent outbox when the connection is cut,
 * replays them on reconnect, and merges remote changes field-by-field with LWW.
 */
export function createSyncClient<TTables extends SchemaTables>(
  db: WeltDatabase<TTables>,
  options: SyncClientOptions,
): SyncClient {
  if (!db.syncEnabled) {
    throw new Error(
      "[WELT_ERR_DATA_SYNC] Database was opened without `sync: true`. Pass `sync: true` (or `{ clientId }`) to openDatabase().",
    );
  }

  const fetchImpl = options.fetch ?? globalThis.fetch;
  const cursorKey = `sync:cursor:${options.endpoint}`;

  const getCursor = async (): Promise<number> => {
    const raw = await db.backend.getSyncState(cursorKey);
    const n = raw ? Number(raw) : 0;
    return Number.isFinite(n) && n >= 0 ? Math.trunc(n) : 0;
  };

  return {
    async pendingCount(): Promise<number> {
      return (await db.pendingOutbox()).length;
    },

    cursor: getCursor,

    async sync(): Promise<SyncRunResult> {
      const outbox = await db.pendingOutbox();
      const cur = await getCursor();

      const reqBody: SyncPushPullRequest = {
        clientId: db.clientId,
        cursor: cur,
        changes: outbox,
      };

      let res: Response;
      try {
        res = await fetchImpl(options.endpoint, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            ...(options.headers ?? {}),
          },
          body: JSON.stringify(reqBody),
        });
      } catch (err) {
        // Offline or network cut: outbox remains completely intact for later replay!
        return {
          ok: false,
          pushed: 0,
          pulled: 0,
          applied: 0,
          cursor: cur,
          offline: true,
          error: err instanceof Error ? err.message : String(err),
        };
      }

      if (!res.ok) {
        return {
          ok: false,
          pushed: 0,
          pulled: 0,
          applied: 0,
          cursor: cur,
          offline: res.status >= 500,
          error: `Sync server returned HTTP ${res.status}.`,
        };
      }

      const data = (await res.json()) as SyncPushPullResponse;
      if (!data.ok) {
        return {
          ok: false,
          pushed: 0,
          pulled: 0,
          applied: 0,
          cursor: cur,
          error: "Sync server rejected payload.",
        };
      }

      // Acknowledge the exact HLCs we pushed (any new writes created while sync was in-flight stay in outbox!).
      if (outbox.length > 0) {
        await db.acknowledgeOutbox(new Set(outbox.map((c) => c.hlc)));
      }

      // Apply remote field changes from other clients using LWW.
      const remoteOnly = data.changes.filter((c) => c.clientId !== db.clientId);
      const merge = await db.applyRemoteChanges(remoteOnly);

      const nextCursor = Math.max(cur, data.cursor);
      await db.backend.setSyncState(cursorKey, String(nextCursor));

      return {
        ok: true,
        pushed: outbox.length,
        pulled: remoteOnly.length,
        applied: merge.applied.length,
        cursor: nextCursor,
      };
    },
  };
}
