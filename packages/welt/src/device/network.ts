import {
  deviceOk,
  deviceRefused,
  invokeDevice,
  subscribeDevice,
  type DeviceResult,
  type DeviceUnsubscribe,
} from "./core.js";

export interface NetworkState {
  readonly connected: boolean;
  readonly type: "wifi" | "cellular" | "wired" | "unknown" | "none";
  readonly constrained: boolean;
  readonly expensive: boolean;
}

export type NetworkInput =
  | { readonly action: "getState" }
  | { readonly action: "watch"; readonly listener: (state: NetworkState) => void };

export function network(input: { readonly action: "getState" }): Promise<DeviceResult<NetworkState>>;
export function network(input: {
  readonly action: "watch";
  readonly listener: (state: NetworkState) => void;
}): DeviceResult<DeviceUnsubscribe>;
export function network(input: NetworkInput): Promise<DeviceResult<NetworkState>> | DeviceResult<DeviceUnsubscribe> {
  if (input.action === "watch") {
    return subscribeDevice(
      "network",
      "change",
      (p) => {
        input.listener({
          connected: Boolean(p["connected"]),
          type: (p["type"] as NetworkState["type"]) ?? "unknown",
          constrained: Boolean(p["constrained"]),
          expensive: Boolean(p["expensive"]),
        });
      },
      () => {
        if (typeof window === "undefined") {
          return deviceRefused("unavailable", "Network watch is unavailable.");
        }
        const emit = (): void => {
          const online = typeof navigator !== "undefined" ? navigator.onLine : true;
          input.listener({
            connected: online,
            type: online ? "unknown" : "none",
            constrained: false,
            expensive: false,
          });
        };
        window.addEventListener("online", emit);
        window.addEventListener("offline", emit);
        return deviceOk(() => {
          window.removeEventListener("online", emit);
          window.removeEventListener("offline", emit);
        });
      },
    );
  }

  return invokeDevice<NetworkState>("network", "getState", {}, () => {
    const online = typeof navigator !== "undefined" ? navigator.onLine : true;
    return deviceOk({
      connected: online,
      type: online ? "unknown" : "none",
      constrained: false,
      expensive: false,
    });
  });
}
