import { createElement } from "react";
import Reconciler from "react-reconciler";
import {
  installFastRefreshRuntime,
  mountNativeApp,
  registerReconciler,
  type ReconcilerFactory,
} from "../../../packages/welt/src/native/index.js";
import { WeltPhoneApp } from "./App.js";

registerReconciler(Reconciler as unknown as ReconcilerFactory);
installFastRefreshRuntime();

const g = globalThis as Record<string, unknown>;
const initialSignedIn = Boolean(g["__weltInitialSignedIn"]);
const app = mountNativeApp(createElement(WeltPhoneApp, { initialSignedIn }));
g["__weltMountedApp"] = app;
