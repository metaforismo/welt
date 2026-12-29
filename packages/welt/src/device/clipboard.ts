import { deviceOk, deviceRefused, invokeDevice, type DeviceResult } from "./core.js";

export type ClipboardInput =
  | { readonly action: "read" }
  | { readonly action: "write"; readonly text: string };

export function clipboard(input: { readonly action: "read" }): Promise<DeviceResult<string>>;
export function clipboard(input: { readonly action: "write"; readonly text: string }): Promise<DeviceResult<void>>;
export function clipboard(input: ClipboardInput): Promise<DeviceResult<string | void>> {
  if (input.action === "write") {
    return invokeDevice<void>("clipboard", "write", { text: input.text }, async () => {
      const nav = typeof navigator !== "undefined" ? navigator : undefined;
      if (!nav?.clipboard?.writeText) {
        return deviceRefused("unavailable", "Clipboard API is unavailable.");
      }
      try {
        await nav.clipboard.writeText(input.text);
        return deviceOk(undefined);
      } catch (err) {
        return deviceRefused("denied", err instanceof Error ? err.message : "Clipboard write denied.");
      }
    });
  }
  return invokeDevice<string>("clipboard", "read", {}, async () => {
    const nav = typeof navigator !== "undefined" ? navigator : undefined;
    if (!nav?.clipboard?.readText) {
      return deviceRefused("unavailable", "Clipboard API is unavailable.");
    }
    try {
      return deviceOk(await nav.clipboard.readText());
    } catch (err) {
      return deviceRefused("denied", err instanceof Error ? err.message : "Clipboard read denied.");
    }
  });
}
