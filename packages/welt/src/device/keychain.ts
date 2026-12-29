import { deviceRefused, invokeDevice, type DeviceResult } from "./core.js";

export type KeychainInput =
  | { readonly action: "get"; readonly key: string; readonly service?: string }
  | { readonly action: "set"; readonly key: string; readonly value: string; readonly service?: string }
  | { readonly action: "remove"; readonly key: string; readonly service?: string };

export function keychain(input: {
  readonly action: "get";
  readonly key: string;
  readonly service?: string;
}): Promise<DeviceResult<string | null>>;
export function keychain(input: {
  readonly action: "set";
  readonly key: string;
  readonly value: string;
  readonly service?: string;
}): Promise<DeviceResult<void>>;
export function keychain(input: {
  readonly action: "remove";
  readonly key: string;
  readonly service?: string;
}): Promise<DeviceResult<void>>;
export function keychain(input: KeychainInput): Promise<DeviceResult<unknown>> {
  return invokeDevice("keychain", input.action, input as unknown as Record<string, unknown>, () =>
    deviceRefused("unavailable", "Keychain secure storage is only available on native phone hosts."),
  );
}
