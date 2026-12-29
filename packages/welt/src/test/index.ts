import { createPhoneTest, type PhoneTestOptions } from "./phone-driver.js";
import type { TestTarget, UnifiedTestContext } from "./types.js";
import { createWebTest, type WebTestOptions } from "./web-driver.js";

// Re-export existing lightweight fetch-handler test helper for backwards compatibility.
export {
  createAppTest,
  createClock,
  createNetworkController,
  createPermissionsController,
  type ControlledClock,
  type ControlledNetwork,
  type ControlledPermissions,
  type CreateAppTestOptions,
  type NetworkIntercept,
  type RecordedRequest,
  type TestScreen,
  type WeltTestSession,
} from "../test-utils.js";

// Export unified CDP + simulator testing API.
export {
  findBrowserExecutable,
  launchCdpBrowser,
  getSharedBrowser,
  closeSharedBrowser,
  type CdpBrowser,
  type CdpPage,
  type CdpPageOptions,
  type CdpConsoleEntry,
  type CdpPageError,
  type CdpNetworkEntry,
  type CdpFetchInterceptRule,
  type CdpEvent,
} from "./cdp.js";

export {
  WeltTestFailure,
  findClosestName,
  extractCallerLocation,
  type CallerLocation,
  type WeltTestFailureDetails,
} from "./errors.js";

export {
  createWebTest,
  captureWebSnapshot,
  closeSharedBuiltServers,
  type WebTestOptions,
} from "./web-driver.js";

export {
  createPhoneTest,
  resolveLayoutWasmPath,
  type PhoneTestOptions,
} from "./phone-driver.js";

export {
  weltTest,
  weltTest as test,
  configurePhoneTest,
  configureWebTest,
  resetRegisteredTests,
  discoverTestFiles,
  runWeltTests,
  formatJunitXml,
  type RegisteredWeltTest,
  type WeltTestCaseResult,
  type WeltTestRunResult,
  type RunWeltTestsOptions,
  type TestFnOptions,
} from "./runner.js";

export type {
  TestTarget,
  PermissionState,
  ScreenElementSummary,
  TestScreenSnapshot,
  WaitOptions,
  OpenOptions,
  TypeOptions,
  ScrollOptions,
  PictureOptions,
  UnifiedScreen,
  UnifiedClock,
  UnifiedNetworkIntercept,
  UnifiedRecordedRequest,
  UnifiedNetwork,
  UnifiedPermissions,
  UnifiedTestContext,
} from "./types.js";

export interface CreateWeltTestOptions {
  readonly target: TestTarget;
  readonly web?: WebTestOptions;
  readonly phone?: PhoneTestOptions;
}

/**
 * Creates a unified `UnifiedTestContext` for either `"web"` (CDP browser) or `"phone"` (simulator),
 * so one test function runs verbatim on both platforms.
 */
export async function createWeltTest(options: CreateWeltTestOptions): Promise<UnifiedTestContext> {
  if (options.target === "web") {
    if (!options.web) {
      throw new Error("[WELT_ERR_TEST_CONFIG] createWeltTest({ target: 'web' }) requires `web` options.");
    }
    return createWebTest(options.web);
  }
  if (!options.phone) {
    throw new Error("[WELT_ERR_TEST_CONFIG] createWeltTest({ target: 'phone' }) requires `phone` options.");
  }
  return createPhoneTest(options.phone);
}
