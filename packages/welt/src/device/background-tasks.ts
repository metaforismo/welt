import { deviceRefused, invokeDevice, type DeviceResult } from "./core.js";

export type BackgroundTasksInput =
  | { readonly action: "register"; readonly id: string }
  | {
      readonly action: "schedule";
      readonly id: string;
      readonly earliestBeginSeconds?: number;
      readonly requiresNetwork?: boolean;
      readonly requiresExternalPower?: boolean;
    }
  | { readonly action: "cancel"; readonly id: string };

export function backgroundTasks(input: BackgroundTasksInput): Promise<DeviceResult<void>> {
  return invokeDevice<void>(
    "backgroundTasks",
    input.action,
    input as unknown as Record<string, unknown>,
    () => deviceRefused("unavailable", "BGTaskScheduler background tasks are only available on iOS."),
  );
}
