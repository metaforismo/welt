import {
  deviceOk,
  deviceRefused,
  invokeDevice,
  subscribeDevice,
  type DeviceResult,
  type DeviceUnsubscribe,
} from "./core.js";

export interface MotionSample {
  readonly acceleration: { readonly x: number; readonly y: number; readonly z: number };
  readonly rotationRate: { readonly alpha: number; readonly beta: number; readonly gamma: number };
  readonly timestamp: number;
}

export type MotionInput =
  | { readonly action: "requestPermission" }
  | { readonly action: "read" }
  | { readonly action: "watch"; readonly intervalMs?: number; readonly listener: (sample: MotionSample) => void };

export function motion(input: { readonly action: "requestPermission" }): Promise<DeviceResult<"granted">>;
export function motion(input: { readonly action: "read" }): Promise<DeviceResult<MotionSample>>;
export function motion(input: {
  readonly action: "watch";
  readonly intervalMs?: number;
  readonly listener: (sample: MotionSample) => void;
}): DeviceResult<DeviceUnsubscribe>;
export function motion(input: MotionInput): Promise<DeviceResult<unknown>> | DeviceResult<DeviceUnsubscribe> {
  if (input.action === "watch") {
    return subscribeDevice(
      "motion",
      "sample",
      (p) => {
        input.listener({
          acceleration: (p["acceleration"] as MotionSample["acceleration"]) ?? { x: 0, y: 0, z: 0 },
          rotationRate: (p["rotationRate"] as MotionSample["rotationRate"]) ?? { alpha: 0, beta: 0, gamma: 0 },
          timestamp: Number(p["timestamp"] ?? Date.now()),
        });
      },
      () => {
        if (typeof window === "undefined" || typeof DeviceMotionEvent === "undefined") {
          return deviceRefused("unavailable", "DeviceMotionEvent is unavailable.");
        }
        const handler = (ev: DeviceMotionEvent): void => {
          input.listener({
            acceleration: {
              x: ev.accelerationIncludingGravity?.x ?? 0,
              y: ev.accelerationIncludingGravity?.y ?? 0,
              z: ev.accelerationIncludingGravity?.z ?? 0,
            },
            rotationRate: {
              alpha: ev.rotationRate?.alpha ?? 0,
              beta: ev.rotationRate?.beta ?? 0,
              gamma: ev.rotationRate?.gamma ?? 0,
            },
            timestamp: Date.now(),
          });
        };
        window.addEventListener("devicemotion", handler);
        return deviceOk(() => window.removeEventListener("devicemotion", handler));
      },
    );
  }
  return invokeDevice("motion", input.action, {}, () =>
    deviceRefused("unavailable", "Direct motion sensor read requires native CoreMotion."),
  );
}
