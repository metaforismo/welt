import { deviceRefused, invokeDevice, type DeviceResult } from "./core.js";

export interface BiometricsAvailability {
  readonly available: boolean;
  readonly kind: "faceID" | "touchID" | "opticID" | "none";
}

export type BiometricsInput =
  | { readonly action: "isAvailable" }
  | { readonly action: "authenticate"; readonly reason: string; readonly allowPasscodeFallback?: boolean };

export function biometrics(input: { readonly action: "isAvailable" }): Promise<DeviceResult<BiometricsAvailability>>;
export function biometrics(input: {
  readonly action: "authenticate";
  readonly reason: string;
  readonly allowPasscodeFallback?: boolean;
}): Promise<DeviceResult<boolean>>;
export function biometrics(input: BiometricsInput): Promise<DeviceResult<unknown>> {
  return invokeDevice("biometrics", input.action, input as unknown as Record<string, unknown>, () =>
    deviceRefused("unavailable", "Face ID / Touch ID authentication is only available on native phone hosts."),
  );
}
