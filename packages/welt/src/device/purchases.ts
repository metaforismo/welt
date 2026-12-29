import { deviceRefused, invokeDevice, type DeviceResult } from "./core.js";

export interface StoreProduct {
  readonly id: string;
  readonly displayName: string;
  readonly description: string;
  readonly displayPrice: string;
  readonly price: number;
  readonly type: "consumable" | "nonConsumable" | "autoRenewable" | "nonRenewable";
}

export interface PurchaseTransaction {
  readonly id: string;
  readonly productId: string;
  readonly purchaseDateMs: number;
  readonly verified: boolean;
}

export type PurchasesInput =
  | { readonly action: "products"; readonly ids: readonly string[] }
  | { readonly action: "purchase"; readonly id: string }
  | { readonly action: "restore" }
  | { readonly action: "entitlements" };

export function purchases(input: {
  readonly action: "products";
  readonly ids: readonly string[];
}): Promise<DeviceResult<readonly StoreProduct[]>>;
export function purchases(input: {
  readonly action: "purchase";
  readonly id: string;
}): Promise<DeviceResult<PurchaseTransaction>>;
export function purchases(input: { readonly action: "restore" }): Promise<DeviceResult<readonly PurchaseTransaction[]>>;
export function purchases(input: { readonly action: "entitlements" }): Promise<DeviceResult<readonly PurchaseTransaction[]>>;
export function purchases(input: PurchasesInput): Promise<DeviceResult<unknown>> {
  return invokeDevice("purchases", input.action, input as unknown as Record<string, unknown>, () =>
    deviceRefused("unavailable", "StoreKit 2 in-app purchases are only available on iOS."),
  );
}
