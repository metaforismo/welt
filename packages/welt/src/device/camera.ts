import { deviceOk, deviceRefused, invokeDevice, type DeviceResult } from "./core.js";

export interface CapturedMedia {
  readonly uri: string;
  readonly width: number;
  readonly height: number;
  readonly mimeType: string;
}

export type CameraInput =
  | { readonly action: "requestPermission" }
  | { readonly action: "capturePhoto"; readonly facing?: "front" | "back"; readonly quality?: number }
  | { readonly action: "recordVideo"; readonly maxDurationSeconds?: number };

export function camera(input: { readonly action: "requestPermission" }): Promise<DeviceResult<"granted">>;
export function camera(input: {
  readonly action: "capturePhoto";
  readonly facing?: "front" | "back";
  readonly quality?: number;
}): Promise<DeviceResult<CapturedMedia>>;
export function camera(input: {
  readonly action: "recordVideo";
  readonly maxDurationSeconds?: number;
}): Promise<DeviceResult<CapturedMedia>>;
export function camera(input: CameraInput): Promise<DeviceResult<unknown>> {
  if (input.action === "requestPermission") {
    return invokeDevice<"granted">("camera", "requestPermission", {}, async () => {
      const md = typeof navigator !== "undefined" ? navigator.mediaDevices : undefined;
      if (!md?.getUserMedia) return deviceRefused("unavailable", "Camera API is unavailable.");
      try {
        const stream = await md.getUserMedia({ video: true });
        for (const t of stream.getTracks()) t.stop();
        return deviceOk("granted");
      } catch (err) {
        return deviceRefused("denied", err instanceof Error ? err.message : "Camera permission denied.");
      }
    });
  }
  return invokeDevice<CapturedMedia>(
    "camera",
    input.action,
    input as unknown as Record<string, unknown>,
    () => deviceRefused("unavailable", "Direct camera capture requires a native camera session."),
  );
}
