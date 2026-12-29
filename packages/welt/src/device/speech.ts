import { deviceOk, deviceRefused, invokeDevice, type DeviceResult } from "./core.js";

export type SpeechInput =
  | { readonly action: "requestPermission" }
  | { readonly action: "speak"; readonly text: string; readonly locale?: string; readonly rate?: number }
  | { readonly action: "stop" }
  | { readonly action: "recognize"; readonly locale?: string; readonly timeoutMs?: number };

export function speech(input: { readonly action: "requestPermission" }): Promise<DeviceResult<"granted">>;
export function speech(input: {
  readonly action: "speak";
  readonly text: string;
  readonly locale?: string;
  readonly rate?: number;
}): Promise<DeviceResult<void>>;
export function speech(input: { readonly action: "stop" }): Promise<DeviceResult<void>>;
export function speech(input: {
  readonly action: "recognize";
  readonly locale?: string;
  readonly timeoutMs?: number;
}): Promise<DeviceResult<{ readonly transcript: string }>>;
export function speech(input: SpeechInput): Promise<DeviceResult<unknown>> {
  if (input.action === "speak") {
    return invokeDevice<void>("speech", "speak", input as unknown as Record<string, unknown>, () => {
      if (typeof speechSynthesis === "undefined" || typeof SpeechSynthesisUtterance === "undefined") {
        return deviceRefused("unavailable", "Web Speech Synthesis API is unavailable.");
      }
      const u = new SpeechSynthesisUtterance(input.text);
      if (input.locale) u.lang = input.locale;
      if (input.rate) u.rate = input.rate;
      speechSynthesis.speak(u);
      return deviceOk(undefined);
    });
  }
  if (input.action === "stop") {
    return invokeDevice<void>("speech", "stop", {}, () => {
      if (typeof speechSynthesis !== "undefined") speechSynthesis.cancel();
      return deviceOk(undefined);
    });
  }
  return invokeDevice("speech", input.action, input as unknown as Record<string, unknown>, () =>
    deviceRefused("unavailable", "Speech recognition requires native SFSpeechRecognizer."),
  );
}
