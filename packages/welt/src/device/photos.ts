import { deviceRefused, invokeDevice, type DeviceResult } from "./core.js";

export interface PhotoAsset {
  readonly uri: string;
  readonly width: number;
  readonly height: number;
  readonly mimeType: string;
}

export type PhotosInput =
  | { readonly action: "requestPermission" }
  | { readonly action: "pick"; readonly limit?: number; readonly mediaType?: "image" | "video" | "any" }
  | { readonly action: "save"; readonly uri: string };

export function photos(input: { readonly action: "requestPermission" }): Promise<DeviceResult<"granted">>;
export function photos(input: {
  readonly action: "pick";
  readonly limit?: number;
  readonly mediaType?: "image" | "video" | "any";
}): Promise<DeviceResult<readonly PhotoAsset[]>>;
export function photos(input: { readonly action: "save"; readonly uri: string }): Promise<DeviceResult<void>>;
export function photos(input: PhotosInput): Promise<DeviceResult<unknown>> {
  return invokeDevice("photos", input.action, input as unknown as Record<string, unknown>, () =>
    deviceRefused("unavailable", "Photo library requires native PHPicker or browser user gesture."),
  );
}
