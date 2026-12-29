import { deviceRefused, invokeDevice, type DeviceResult } from "./core.js";

export interface PickedFile {
  readonly name: string;
  readonly uri: string;
  readonly size: number;
  readonly mimeType: string;
}

export type FilesInput =
  | { readonly action: "pick"; readonly types?: readonly string[]; readonly multiple?: boolean }
  | { readonly action: "read"; readonly path: string }
  | { readonly action: "write"; readonly path: string; readonly data: string }
  | { readonly action: "delete"; readonly path: string };

export function files(input: {
  readonly action: "pick";
  readonly types?: readonly string[];
  readonly multiple?: boolean;
}): Promise<DeviceResult<readonly PickedFile[]>>;
export function files(input: { readonly action: "read"; readonly path: string }): Promise<DeviceResult<string>>;
export function files(input: {
  readonly action: "write";
  readonly path: string;
  readonly data: string;
}): Promise<DeviceResult<void>>;
export function files(input: { readonly action: "delete"; readonly path: string }): Promise<DeviceResult<void>>;
export function files(input: FilesInput): Promise<DeviceResult<unknown>> {
  return invokeDevice("files", input.action, input as unknown as Record<string, unknown>, () =>
    deviceRefused("unavailable", "Sandboxed file operations require native host or File System Access API."),
  );
}
