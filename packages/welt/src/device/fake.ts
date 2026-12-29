import {
  deviceOk,
  deviceRefused,
  setDeviceDriver,
  type DeviceDriver,
  type DeviceRefusalStatus,
  type DeviceResult,
  type DeviceUnsubscribe,
} from "./core.js";

export interface RecordedDeviceCall {
  readonly service: string;
  readonly method: string;
  readonly args: Record<string, unknown>;
}

export interface DeviceFake {
  readonly driver: DeviceDriver;
  readonly calls: readonly RecordedDeviceCall[];
  install(): void;
  restore(): void;
  setPermission(service: string, status: "granted" | DeviceRefusalStatus): void;
  setResponse<T>(service: string, method: string, result: DeviceResult<T>): void;
  emit(service: string, event: string, payload: Record<string, unknown>): void;
  reset(): void;
}

/**
 * Steerable in-memory device fake for automated tests across all 23 `welt/device` services.
 */
export function createDeviceFake(): DeviceFake {
  const permissions = new Map<string, "granted" | DeviceRefusalStatus>();
  const customResponses = new Map<string, DeviceResult<unknown>>();
  const listeners = new Map<string, Set<(payload: Record<string, unknown>) => void>>();
  const calls: RecordedDeviceCall[] = [];

  let clipboardText = "";
  const fileStore = new Map<string, string>();
  const keychainStore = new Map<string, string>();
  const scheduledTasks = new Set<string>();
  const localNotifications = new Map<string, Record<string, unknown>>();
  const calendarEvents: Array<Record<string, unknown>> = [];
  const entitlements: Array<Record<string, unknown>> = [];

  const driver: DeviceDriver = {
    async call<T>(service: string, method: string, args: Record<string, unknown> = {}): Promise<DeviceResult<T>> {
      calls.push({ service, method, args });

      const perm = permissions.get(service);
      if (perm && perm !== "granted") {
        return deviceRefused(perm, `Permission "${perm}" for service "${service}".`, "PERMISSION_REFUSED");
      }

      const custom = customResponses.get(`${service}:${method}`);
      if (custom) {
        return custom as DeviceResult<T>;
      }

      switch (`${service}:${method}`) {
        case "haptics:trigger":
          return deviceOk(undefined as T);
        case "clipboard:write":
          clipboardText = String(args["text"] ?? "");
          return deviceOk(undefined as T);
        case "clipboard:read":
          return deviceOk(clipboardText as T);
        case "share:present":
          return deviceOk({ completed: true, activityType: "dev.welt.fake.share" } as T);
        case "linking:openUrl":
        case "linking:canOpenUrl":
          return deviceOk(true as T);
        case "linking:getInitialUrl":
          return deviceOk(null as T);
        case "notifications:requestPermission":
        case "location:requestPermission":
        case "camera:requestPermission":
        case "photos:requestPermission":
        case "contacts:requestPermission":
        case "calendar:requestPermission":
        case "motion:requestPermission":
        case "speech:requestPermission":
          return deviceOk("granted" as T);
        case "notifications:scheduleLocal": {
          const id = String(args["id"] ?? `n-${localNotifications.size + 1}`);
          localNotifications.set(id, args);
          return deviceOk({ id } as T);
        }
        case "notifications:cancelLocal":
          localNotifications.delete(String(args["id"] ?? ""));
          return deviceOk(undefined as T);
        case "notifications:registerPush":
          return deviceOk({ token: "fake-apns-token-0001" } as T);
        case "location:current":
          return deviceOk({ latitude: 37.3346, longitude: -122.009, accuracy: 5, timestamp: Date.now() } as T);
        case "camera:capturePhoto":
          return deviceOk({ uri: "file:///tmp/fake-photo.jpg", width: 1200, height: 1600, mimeType: "image/jpeg" } as T);
        case "camera:recordVideo":
          return deviceOk({ uri: "file:///tmp/fake-video.mov", width: 1080, height: 1920, mimeType: "video/quicktime" } as T);
        case "photos:pick":
          return deviceOk([{ uri: "file:///tmp/picked-1.jpg", width: 800, height: 600, mimeType: "image/jpeg" }] as T);
        case "photos:save":
          return deviceOk(undefined as T);
        case "files:pick":
          return deviceOk([{ name: "report.pdf", uri: "file:///tmp/report.pdf", size: 1024, mimeType: "application/pdf" }] as T);
        case "files:write":
          fileStore.set(String(args["path"] ?? ""), String(args["data"] ?? ""));
          return deviceOk(undefined as T);
        case "files:read": {
          const p = String(args["path"] ?? "");
          if (!fileStore.has(p)) return deviceRefused("error", `File not found: ${p}`, "ENOENT");
          return deviceOk(fileStore.get(p)! as T);
        }
        case "files:delete":
          fileStore.delete(String(args["path"] ?? ""));
          return deviceOk(undefined as T);
        case "keychain:set":
          keychainStore.set(`${String(args["service"] ?? "default")}:${String(args["key"] ?? "")}`, String(args["value"] ?? ""));
          return deviceOk(undefined as T);
        case "keychain:get": {
          const k = `${String(args["service"] ?? "default")}:${String(args["key"] ?? "")}`;
          return deviceOk((keychainStore.get(k) ?? null) as T);
        }
        case "keychain:remove":
          keychainStore.delete(`${String(args["service"] ?? "default")}:${String(args["key"] ?? "")}`);
          return deviceOk(undefined as T);
        case "biometrics:isAvailable":
          return deviceOk({ available: true, kind: "faceID" } as T);
        case "biometrics:authenticate":
          return deviceOk(true as T);
        case "network:getState":
          return deviceOk({ connected: true, type: "wifi", constrained: false, expensive: false } as T);
        case "contacts:list":
        case "contacts:search":
          return deviceOk([{ id: "c1", name: "Ada Lovelace", emails: ["ada@welt.dev"], phones: ["+15550100"] }] as T);
        case "calendar:listEvents":
          return deviceOk(calendarEvents as T);
        case "calendar:createEvent": {
          const ev = {
            id: `ev-${calendarEvents.length + 1}`,
            title: String(args["title"] ?? "Event"),
            startMs: Number(args["startMs"] ?? Date.now()),
            endMs: Number(args["endMs"] ?? Date.now() + 3600_000),
            notes: typeof args["notes"] === "string" ? args["notes"] : undefined,
          };
          calendarEvents.push(ev);
          return deviceOk(ev as T);
        }
        case "motion:read":
          return deviceOk({
            acceleration: { x: 0, y: 0, z: -1 },
            rotationRate: { alpha: 0, beta: 0, gamma: 0 },
            timestamp: Date.now(),
          } as T);
        case "appState:current":
          return deviceOk("active" as T);
        case "keyboard:getState":
          return deviceOk({ visible: false, height: 0 } as T);
        case "keyboard:dismiss":
          return deviceOk(undefined as T);
        case "screen:getInfo":
          return deviceOk({ width: 393, height: 852, scale: 3, brightness: 0.75, orientation: "portrait" } as T);
        case "screen:setBrightness":
        case "screen:setKeepAwake":
          return deviceOk(undefined as T);
        case "battery:getState":
          return deviceOk({ level: 0.86, state: "unplugged", lowPowerMode: false } as T);
        case "speech:speak":
        case "speech:stop":
          return deviceOk(undefined as T);
        case "speech:recognize":
          return deviceOk({ transcript: "hello welt" } as T);
        case "review:request":
          return deviceOk(undefined as T);
        case "purchases:products": {
          const ids = Array.isArray(args["ids"]) ? (args["ids"] as string[]) : [];
          return deviceOk(
            ids.map((id) => ({
              id,
              displayName: id,
              description: `Subscription ${id}`,
              displayPrice: "$4.99",
              price: 4.99,
              type: "autoRenewable",
            })) as T,
          );
        }
        case "purchases:purchase": {
          const tx = {
            id: `tx-${entitlements.length + 1}`,
            productId: String(args["id"] ?? ""),
            purchaseDateMs: Date.now(),
            verified: true,
          };
          entitlements.push(tx);
          return deviceOk(tx as T);
        }
        case "purchases:restore":
        case "purchases:entitlements":
          return deviceOk([...entitlements] as T);
        case "backgroundTasks:register":
        case "backgroundTasks:schedule":
          scheduledTasks.add(String(args["id"] ?? ""));
          return deviceOk(undefined as T);
        case "backgroundTasks:cancel":
          scheduledTasks.delete(String(args["id"] ?? ""));
          return deviceOk(undefined as T);
        default:
          return deviceRefused("unavailable", `Unknown device call ${service}.${method}`);
      }
    },

    subscribe(service: string, event: string, listener: (payload: Record<string, unknown>) => void): DeviceResult<DeviceUnsubscribe> {
      const key = `${service}:${event}`;
      let set = listeners.get(key);
      if (!set) {
        set = new Set();
        listeners.set(key, set);
      }
      set.add(listener);
      return deviceOk(() => {
        set?.delete(listener);
      });
    },
  };

  return {
    driver,
    calls,
    install() {
      setDeviceDriver(driver);
    },
    restore() {
      setDeviceDriver(null);
    },
    setPermission(service, status) {
      permissions.set(service, status);
    },
    setResponse(service, method, result) {
      customResponses.set(`${service}:${method}`, result);
    },
    emit(service, event, payload) {
      const set = listeners.get(`${service}:${event}`);
      if (!set) return;
      for (const fn of set) fn(payload);
    },
    reset() {
      permissions.clear();
      customResponses.clear();
      listeners.clear();
      calls.length = 0;
      clipboardText = "";
      fileStore.clear();
      keychainStore.clear();
      scheduledTasks.clear();
      localNotifications.clear();
      calendarEvents.length = 0;
      entitlements.length = 0;
    },
  };
}
