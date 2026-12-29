import {
  deviceOk,
  deviceRefused,
  invokeDevice,
  subscribeDevice,
  type DeviceResult,
  type DeviceUnsubscribe,
} from "./core.js";

export interface LocalNotificationRequest {
  readonly id: string;
  readonly title: string;
  readonly body: string;
  readonly delaySeconds?: number;
  readonly data?: Readonly<Record<string, string>>;
}

export interface ReceivedNotification {
  readonly id: string;
  readonly title: string;
  readonly body: string;
  readonly data?: Readonly<Record<string, unknown>>;
}

export type NotificationsInput =
  | { readonly action: "requestPermission" }
  | ({ readonly action: "scheduleLocal" } & LocalNotificationRequest)
  | { readonly action: "cancelLocal"; readonly id: string }
  | { readonly action: "registerPush" }
  | { readonly action: "onReceive"; readonly listener: (note: ReceivedNotification) => void };

export function notifications(input: { readonly action: "requestPermission" }): Promise<DeviceResult<"granted">>;
export function notifications(
  input: { readonly action: "scheduleLocal" } & LocalNotificationRequest,
): Promise<DeviceResult<{ readonly id: string }>>;
export function notifications(input: { readonly action: "cancelLocal"; readonly id: string }): Promise<DeviceResult<void>>;
export function notifications(input: { readonly action: "registerPush" }): Promise<DeviceResult<{ readonly token: string }>>;
export function notifications(input: {
  readonly action: "onReceive";
  readonly listener: (note: ReceivedNotification) => void;
}): DeviceResult<DeviceUnsubscribe>;
export function notifications(
  input: NotificationsInput,
): Promise<DeviceResult<unknown>> | DeviceResult<DeviceUnsubscribe> {
  if (input.action === "onReceive") {
    return subscribeDevice("notifications", "receive", (payload) => {
      input.listener({
        id: String(payload["id"] ?? ""),
        title: String(payload["title"] ?? ""),
        body: String(payload["body"] ?? ""),
        data: (payload["data"] as Record<string, unknown> | undefined) ?? undefined,
      });
    });
  }

  if (input.action === "requestPermission") {
    return invokeDevice<"granted">("notifications", "requestPermission", {}, async () => {
      if (typeof Notification === "undefined") {
        return deviceRefused("unavailable", "Notification API is unavailable.");
      }
      const res = await Notification.requestPermission();
      return res === "granted" ? deviceOk("granted") : deviceRefused("denied", `Notification permission ${res}.`);
    });
  }

  if (input.action === "scheduleLocal") {
    return invokeDevice<{ readonly id: string }>(
      "notifications",
      "scheduleLocal",
      {
        id: input.id,
        title: input.title,
        body: input.body,
        delaySeconds: input.delaySeconds ?? 1,
        data: input.data ?? {},
      },
      () => {
        if (typeof Notification === "undefined") {
          return deviceRefused("unavailable", "Notification API is unavailable.");
        }
        if (Notification.permission !== "granted") {
          return deviceRefused("denied", "Notification permission not granted.");
        }
        const delayMs = Math.max(0, (input.delaySeconds ?? 0) * 1000);
        setTimeout(() => {
          new Notification(input.title, { body: input.body });
        }, delayMs);
        return deviceOk({ id: input.id });
      },
    );
  }

  if (input.action === "cancelLocal") {
    return invokeDevice<void>("notifications", "cancelLocal", { id: input.id }, () => deviceOk(undefined));
  }

  return invokeDevice<{ readonly token: string }>("notifications", "registerPush", {}, () =>
    deviceRefused("unavailable", "APNs push registration requires iOS native host."),
  );
}
