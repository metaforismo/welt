import { deviceOk, deviceRefused, invokeDevice, type DeviceResult } from "./core.js";

export interface ScreenInfo {
  readonly width: number;
  readonly height: number;
  readonly scale: number;
  readonly brightness: number;
  readonly orientation: "portrait" | "landscape";
}

export type ScreenInput =
  | { readonly action: "getInfo" }
  | { readonly action: "setBrightness"; readonly level: number }
  | { readonly action: "setKeepAwake"; readonly enabled: boolean };

export function screen(input: { readonly action: "getInfo" }): Promise<DeviceResult<ScreenInfo>>;
export function screen(input: { readonly action: "setBrightness"; readonly level: number }): Promise<DeviceResult<void>>;
export function screen(input: { readonly action: "setKeepAwake"; readonly enabled: boolean }): Promise<DeviceResult<void>>;
export function screen(input: ScreenInput): Promise<DeviceResult<ScreenInfo | void>> {
  if (input.action === "getInfo") {
    return invokeDevice<ScreenInfo>("screen", "getInfo", {}, () => {
      if (typeof window !== "undefined") {
        const w = window.innerWidth;
        const h = window.innerHeight;
        return deviceOk({
          width: w,
          height: h,
          scale: window.devicePixelRatio || 1,
          brightness: 1,
          orientation: w > h ? "landscape" : "portrait",
        });
      }
      return deviceRefused("unavailable", "Screen info is unavailable.");
    });
  }
  return invokeDevice<void>("screen", input.action, input as unknown as Record<string, unknown>, () =>
    deviceRefused("unavailable", `Screen action "${input.action}" requires native host.`),
  );
}
