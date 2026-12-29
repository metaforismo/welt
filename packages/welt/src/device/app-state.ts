import {
  deviceOk,
  deviceRefused,
  invokeDevice,
  subscribeDevice,
  type DeviceResult,
  type DeviceUnsubscribe,
} from "./core.js";

export type AppLifecycleState = "active" | "inactive" | "background";

export type AppStateInput =
  | { readonly action: "current" }
  | { readonly action: "watch"; readonly listener: (state: AppLifecycleState) => void };

export function appState(input: { readonly action: "current" }): Promise<DeviceResult<AppLifecycleState>>;
export function appState(input: {
  readonly action: "watch";
  readonly listener: (state: AppLifecycleState) => void;
}): DeviceResult<DeviceUnsubscribe>;
export function appState(
  input: AppStateInput,
): Promise<DeviceResult<AppLifecycleState>> | DeviceResult<DeviceUnsubscribe> {
  if (input.action === "watch") {
    return subscribeDevice(
      "appState",
      "change",
      (p) => {
        const s = p["state"];
        if (s === "active" || s === "inactive" || s === "background") input.listener(s);
      },
      () => {
        if (typeof document === "undefined") {
          return deviceRefused("unavailable", "Document visibility API is unavailable.");
        }
        const handler = (): void => {
          input.listener(document.visibilityState === "visible" ? "active" : "background");
        };
        document.addEventListener("visibilitychange", handler);
        return deviceOk(() => document.removeEventListener("visibilitychange", handler));
      },
    );
  }
  return invokeDevice<AppLifecycleState>("appState", "current", {}, () => {
    if (typeof document !== "undefined") {
      return deviceOk(document.visibilityState === "visible" ? "active" : "background");
    }
    return deviceOk("active");
  });
}
