import { createElement } from "react";
import Reconciler from "react-reconciler";
import {
  List,
  View,
  mountNativeApp,
  registerReconciler,
  type ListItemData,
  type ReconcilerFactory,
} from "../../packages/welt/src/native/index.js";

registerReconciler(Reconciler as unknown as ReconcilerFactory);

const ITEMS: readonly ListItemData[] = Array.from({ length: 5000 }, (_, i) => ({
  id: `row-${i + 1}`,
  title: `Row #${i + 1} — Recycled UIKit Cell`,
  subtitle: `Batch ${(i % 50) + 1} · Item ${i + 1} of 5000`,
  badge: `#${i + 1}`,
  testID: `bench-row-${i + 1}`,
}));

function Scroll5kApp() {
  return createElement(
    View,
    { testID: "bench-root", style: { flex: 1, flexDirection: "column", backgroundColor: "systemBackground" } },
    createElement(List, {
      testID: "bench-list-5k",
      items: ITEMS,
      rowHeight: 60,
      style: { flex: 1 },
    }),
  );
}

mountNativeApp(createElement(Scroll5kApp));
