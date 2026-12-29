import {
  deviceOk,
  deviceRefused,
  invokeDevice,
  subscribeDevice,
  type DeviceResult,
  type DeviceUnsubscribe,
} from "./core.js";

export interface BatteryState {
  readonly level: number; // 0..1
  readonly state: "unknown" | "unplugged" | "charging" | "full";
  readonly lowPowerMode: boolean;
}

export type BatteryInput =
  | { readonly action: "getState" }
  | { readonly action: "watch"; readonly listener: (state: BatteryState) => void };

export function battery(input: { readonly action: "getState" }): Promise<DeviceResult<BatteryState>>;
export function battery(input: {
  readonly action: "watch";
  readonly listener: (state: BatteryState) => void;
}): DeviceResult<DeviceUnsubscribe>;
export function battery(
  input: BatteryInput,
): Promise<DeviceResult<BatteryState>> | DeviceResult<DeviceUnsubscribe> {
  if (input.action === "watch") {
    return subscribeDevice("battery", "change", (p) => {
      input.listener({
        level: Number(p["level"] ?? 1),
        state: (p["state"] as BatteryState["state"]) ?? "unknown",
        lowPowerMode: Boolean(p["lowPowerMode"]),
      });
    });
  }
  return invokeDevice<BatteryState>("battery", "getState", {}, async () => {
    const nav = typeof navigator !== "undefined" ? (navigator as unknown as { getBattery?: () => Promise<{ level: number; charging: boolean }> }) : undefined;
    if (nav?.getBattery) {
      const bm = await nav.getBattery();
      return deviceOk({
        level: bm.level,
        state: bm.charging ? (bm.level >= 1 ? "full" : "charging") : "unplugged",
        lowPowerMode: false,
      });
    }
    return deviceRefused("unavailable", "Battery API is unavailable.");
  });
}
