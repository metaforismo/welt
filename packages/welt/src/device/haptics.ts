import { deviceOk, deviceRefused, invokeDevice, type DeviceResult } from "./core.js";

export type HapticsInput =
  | { readonly kind: "impact"; readonly style?: "light" | "medium" | "heavy" | "soft" | "rigid" }
  | { readonly kind: "notification"; readonly type: "success" | "warning" | "error" }
  | { readonly kind: "selection" };

export function haptics(input: HapticsInput = { kind: "selection" }): Promise<DeviceResult<void>> {
  return invokeDevice<void>("haptics", "trigger", input as unknown as Record<string, unknown>, () => {
    const nav = typeof navigator !== "undefined" ? navigator : undefined;
    if (nav && typeof nav.vibrate === "function") {
      const ms = input.kind === "selection" ? 10 : input.kind === "notification" ? 30 : 18;
      nav.vibrate(ms);
      return deviceOk(undefined);
    }
    return deviceRefused("unavailable", "Vibration feedback is unavailable in this environment.");
  });
}
