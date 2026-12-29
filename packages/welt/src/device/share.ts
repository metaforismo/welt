import { deviceOk, deviceRefused, invokeDevice, type DeviceResult } from "./core.js";

export interface ShareInput {
  readonly title?: string;
  readonly text?: string;
  readonly url?: string;
}

export interface ShareOutcome {
  readonly completed: boolean;
  readonly activityType?: string;
}

export function share(input: ShareInput): Promise<DeviceResult<ShareOutcome>> {
  return invokeDevice<ShareOutcome>("share", "present", input as unknown as Record<string, unknown>, async () => {
    const nav = typeof navigator !== "undefined" ? navigator : undefined;
    if (!nav || typeof nav.share !== "function") {
      return deviceRefused("unavailable", "Web Share API is unavailable.");
    }
    try {
      await nav.share({ title: input.title, text: input.text, url: input.url });
      return deviceOk({ completed: true });
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") {
        return deviceRefused("cancelled", "User cancelled share sheet.");
      }
      return deviceRefused("error", err instanceof Error ? err.message : "Share failed.");
    }
  });
}
