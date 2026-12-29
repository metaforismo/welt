import { deviceRefused, invokeDevice, type DeviceResult } from "./core.js";

export interface ContactRecord {
  readonly id: string;
  readonly name: string;
  readonly emails: readonly string[];
  readonly phones: readonly string[];
}

export type ContactsInput =
  | { readonly action: "requestPermission" }
  | { readonly action: "list"; readonly limit?: number }
  | { readonly action: "search"; readonly query: string };

export function contacts(input: { readonly action: "requestPermission" }): Promise<DeviceResult<"granted">>;
export function contacts(input: { readonly action: "list"; readonly limit?: number }): Promise<DeviceResult<readonly ContactRecord[]>>;
export function contacts(input: { readonly action: "search"; readonly query: string }): Promise<DeviceResult<readonly ContactRecord[]>>;
export function contacts(input: ContactsInput): Promise<DeviceResult<unknown>> {
  return invokeDevice("contacts", input.action, input as unknown as Record<string, unknown>, () =>
    deviceRefused("unavailable", "Contacts access requires native CNContactStore."),
  );
}
