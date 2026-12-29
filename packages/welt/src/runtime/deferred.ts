export const DEFERRED_SYMBOL = Symbol.for("welt.deferred");

export interface DeferredData<T extends Record<string, unknown> = Record<string, unknown>> {
  readonly [DEFERRED_SYMBOL]: true;
  readonly data: T;
}

export function defer<T extends Record<string, unknown>>(data: T): DeferredData<T> {
  return { [DEFERRED_SYMBOL]: true, data };
}

export function isDeferredData(value: unknown): value is DeferredData {
  return (
    typeof value === "object" &&
    value !== null &&
    DEFERRED_SYMBOL in value &&
    (value as Record<symbol, unknown>)[DEFERRED_SYMBOL] === true
  );
}

export interface SerializedDeferredMarker {
  readonly __weltDeferred: string;
}

export function isDeferredMarker(value: unknown): value is SerializedDeferredMarker {
  return (
    typeof value === "object" &&
    value !== null &&
    "__weltDeferred" in value &&
    typeof (value as Record<string, unknown>).__weltDeferred === "string"
  );
}

export interface ClientDeferredRegistry {
  get(id: string): Promise<unknown>;
  resolve(id: string, value: unknown): void;
  reject(id: string, message: string): void;
}

interface ReactThenable extends Promise<unknown> {
  status?: "pending" | "fulfilled" | "rejected";
  value?: unknown;
  reason?: unknown;
}

interface DeferredSlot {
  readonly promise: ReactThenable;
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  settled: boolean;
}

export function createClientDeferredRegistry(): ClientDeferredRegistry {
  const slots = new Map<string, DeferredSlot>();

  const ensure = (id: string): DeferredSlot => {
    let slot = slots.get(id);
    if (!slot) {
      let res!: (v: unknown) => void;
      let rej!: (e: Error) => void;
      const promise = new Promise<unknown>((r, j) => {
        res = r;
        rej = j;
      }) as ReactThenable;
      promise.status = "pending";
      // Prevent unhandled rejection noise before a component reads the promise.
      promise.catch(() => undefined);
      slot = { promise, resolve: res, reject: rej, settled: false };
      slots.set(id, slot);
    }
    return slot;
  };

  return {
    get(id) {
      return ensure(id).promise;
    },
    resolve(id, value) {
      const slot = ensure(id);
      if (!slot.settled) {
        slot.settled = true;
        // Mark fulfilled synchronously so React 19 `use()` reads it without suspending during hydration.
        slot.promise.status = "fulfilled";
        slot.promise.value = value;
        slot.resolve(value);
      }
    },
    reject(id, message) {
      const slot = ensure(id);
      if (!slot.settled) {
        slot.settled = true;
        const err = new Error(message);
        slot.promise.status = "rejected";
        slot.promise.reason = err;
        slot.reject(err);
      }
    },
  };
}

export function hydrateDeferredValues(
  data: unknown,
  registry: ClientDeferredRegistry,
): unknown {
  if (isDeferredMarker(data)) {
    return registry.get(data.__weltDeferred);
  }
  if (Array.isArray(data)) {
    return data.map((item) => hydrateDeferredValues(item, registry));
  }
  if (data !== null && typeof data === "object") {
    const src = data as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(src)) {
      out[key] = hydrateDeferredValues(src[key], registry);
    }
    return out;
  }
  return data;
}
