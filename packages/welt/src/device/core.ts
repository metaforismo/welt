export type DeviceRefusalStatus = "denied" | "restricted" | "unavailable" | "cancelled" | "error";

export interface DeviceOk<T> {
  readonly ok: true;
  readonly value: T;
}

export interface DeviceRefusal {
  readonly ok: false;
  readonly status: DeviceRefusalStatus;
  readonly reason: string;
  readonly code?: string;
}

export type DeviceResult<T> = DeviceOk<T> | DeviceRefusal;

export type DeviceUnsubscribe = () => void;

export interface DeviceDriver {
  call<T>(service: string, method: string, args?: Record<string, unknown>): Promise<DeviceResult<T>>;
  subscribe(service: string, event: string, listener: (payload: Record<string, unknown>) => void): DeviceResult<DeviceUnsubscribe>;
}

export function deviceOk<T>(value: T): DeviceOk<T> {
  return { ok: true, value };
}

export function deviceRefused(
  status: DeviceRefusalStatus,
  reason: string,
  code?: string,
): DeviceRefusal {
  return code !== undefined ? { ok: false, status, reason, code } : { ok: false, status, reason };
}

let activeDriver: DeviceDriver | null = null;

export function setDeviceDriver(driver: DeviceDriver | null): void {
  activeDriver = driver;
}

export function getDeviceDriver(): DeviceDriver | null {
  return activeDriver;
}

type NativeCallFn = (
  service: string,
  method: string,
  argsJSON: string,
  resolve: (result: Record<string, unknown>) => void,
) => void;

type NativeSubFn = (
  service: string,
  event: string,
  callback: (payloadJSON: string) => void,
) => number;

type NativeUnsubFn = (subId: number) => void;

function normalizeNativeResult<T>(raw: Record<string, unknown> | null | undefined): DeviceResult<T> {
  if (!raw || typeof raw !== "object") {
    return deviceRefused("error", "Empty response from native device bridge.");
  }
  if (raw["ok"] === true) {
    return deviceOk(raw["value"] as T);
  }
  const status = raw["status"];
  const validStatus: DeviceRefusalStatus =
    status === "denied" ||
    status === "restricted" ||
    status === "unavailable" ||
    status === "cancelled" ||
    status === "error"
      ? status
      : "error";
  const reason = typeof raw["reason"] === "string" ? raw["reason"] : "Device operation refused.";
  const code = typeof raw["code"] === "string" ? raw["code"] : undefined;
  return deviceRefused(validStatus, reason, code);
}

/**
 * Invokes a device service on the active test fake, native iOS host bridge, or web fallback.
 * Never throws: refusals and runtime failures are always returned as typed `DeviceResult` values.
 */
export async function invokeDevice<T>(
  service: string,
  method: string,
  args: Record<string, unknown> = {},
  webFallback?: () => Promise<DeviceResult<T>> | DeviceResult<T>,
): Promise<DeviceResult<T>> {
  if (activeDriver) {
    try {
      return await activeDriver.call<T>(service, method, args);
    } catch (err) {
      return deviceRefused("error", err instanceof Error ? err.message : String(err));
    }
  }

  const g = globalThis as Record<string, unknown>;
  const nativeCall = g["__weltDeviceCall"] as NativeCallFn | undefined;
  if (typeof nativeCall === "function") {
    return new Promise<DeviceResult<T>>((resolve) => {
      try {
        nativeCall(service, method, JSON.stringify(args), (raw) => {
          resolve(normalizeNativeResult<T>(raw));
        });
      } catch (err) {
        resolve(deviceRefused("error", err instanceof Error ? err.message : String(err)));
      }
    });
  }

  if (webFallback) {
    try {
      return await webFallback();
    } catch (err) {
      return deviceRefused("error", err instanceof Error ? err.message : String(err));
    }
  }

  return deviceRefused("unavailable", `Device service "${service}" is unavailable on this platform.`);
}

export function subscribeDevice(
  service: string,
  event: string,
  listener: (payload: Record<string, unknown>) => void,
  webSubscribe?: () => DeviceResult<DeviceUnsubscribe>,
): DeviceResult<DeviceUnsubscribe> {
  if (activeDriver) {
    try {
      return activeDriver.subscribe(service, event, listener);
    } catch (err) {
      return deviceRefused("error", err instanceof Error ? err.message : String(err));
    }
  }

  const g = globalThis as Record<string, unknown>;
  const nativeSub = g["__weltDeviceSubscribe"] as NativeSubFn | undefined;
  const nativeUnsub = g["__weltDeviceUnsubscribe"] as NativeUnsubFn | undefined;
  if (typeof nativeSub === "function") {
    const id = nativeSub(service, event, (payloadJSON) => {
      try {
        const parsed = JSON.parse(payloadJSON) as Record<string, unknown>;
        listener(parsed && typeof parsed === "object" ? parsed : {});
      } catch {
        listener({});
      }
    });
    return deviceOk(() => {
      nativeUnsub?.(id);
    });
  }

  if (webSubscribe) {
    try {
      return webSubscribe();
    } catch (err) {
      return deviceRefused("error", err instanceof Error ? err.message : String(err));
    }
  }

  return deviceRefused("unavailable", `Device subscription "${service}.${event}" is unavailable on this platform.`);
}
