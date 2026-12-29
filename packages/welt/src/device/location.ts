import {
  deviceOk,
  deviceRefused,
  invokeDevice,
  subscribeDevice,
  type DeviceResult,
  type DeviceUnsubscribe,
} from "./core.js";

export interface LocationCoords {
  readonly latitude: number;
  readonly longitude: number;
  readonly accuracy: number;
  readonly altitude?: number;
  readonly timestamp?: number;
}

export type LocationInput =
  | { readonly action: "requestPermission"; readonly scope?: "whenInUse" | "always" }
  | { readonly action: "current"; readonly highAccuracy?: boolean }
  | { readonly action: "watch"; readonly listener: (coords: LocationCoords) => void };

export function location(input: {
  readonly action: "requestPermission";
  readonly scope?: "whenInUse" | "always";
}): Promise<DeviceResult<"granted">>;
export function location(input: {
  readonly action: "current";
  readonly highAccuracy?: boolean;
}): Promise<DeviceResult<LocationCoords>>;
export function location(input: {
  readonly action: "watch";
  readonly listener: (coords: LocationCoords) => void;
}): DeviceResult<DeviceUnsubscribe>;
export function location(
  input: LocationInput,
): Promise<DeviceResult<unknown>> | DeviceResult<DeviceUnsubscribe> {
  if (input.action === "watch") {
    return subscribeDevice(
      "location",
      "update",
      (p) => {
        input.listener({
          latitude: Number(p["latitude"] ?? 0),
          longitude: Number(p["longitude"] ?? 0),
          accuracy: Number(p["accuracy"] ?? 0),
          altitude: typeof p["altitude"] === "number" ? p["altitude"] : undefined,
          timestamp: typeof p["timestamp"] === "number" ? p["timestamp"] : undefined,
        });
      },
      () => {
        const geo = typeof navigator !== "undefined" ? navigator.geolocation : undefined;
        if (!geo) return deviceRefused("unavailable", "Geolocation API is unavailable.");
        const id = geo.watchPosition((pos) => {
          input.listener({
            latitude: pos.coords.latitude,
            longitude: pos.coords.longitude,
            accuracy: pos.coords.accuracy,
            altitude: pos.coords.altitude ?? undefined,
            timestamp: pos.timestamp,
          });
        });
        return deviceOk(() => geo.clearWatch(id));
      },
    );
  }

  if (input.action === "requestPermission") {
    return invokeDevice<"granted">("location", "requestPermission", { scope: input.scope ?? "whenInUse" }, () =>
      typeof navigator !== "undefined" && navigator.geolocation
        ? deviceOk("granted")
        : deviceRefused("unavailable", "Geolocation API is unavailable."),
    );
  }

  return invokeDevice<LocationCoords>(
    "location",
    "current",
    { highAccuracy: Boolean(input.highAccuracy) },
    () =>
      new Promise<DeviceResult<LocationCoords>>((resolve) => {
        const geo = typeof navigator !== "undefined" ? navigator.geolocation : undefined;
        if (!geo) {
          resolve(deviceRefused("unavailable", "Geolocation API is unavailable."));
          return;
        }
        geo.getCurrentPosition(
          (pos) =>
            resolve(
              deviceOk({
                latitude: pos.coords.latitude,
                longitude: pos.coords.longitude,
                accuracy: pos.coords.accuracy,
                altitude: pos.coords.altitude ?? undefined,
                timestamp: pos.timestamp,
              }),
            ),
          (err) => resolve(deviceRefused(err.code === 1 ? "denied" : "unavailable", err.message)),
          { enableHighAccuracy: Boolean(input.highAccuracy) },
        );
      }),
  );
}
