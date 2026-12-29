import { useSyncExternalStore } from "react";

const online = /* @__PURE__ */ Object.freeze({ offline: false });
const offline = /* @__PURE__ */ Object.freeze({ offline: true });

function watchConnection(change: () => void) {
  window.addEventListener("online", change);
  window.addEventListener("offline", change);
  return () => {
    window.removeEventListener("online", change);
    window.removeEventListener("offline", change);
  };
}

/** Reports browser connectivity or the last failed phone refresh. */
export function useOffline(): { offline: boolean; savedAt?: number } {
  return useSyncExternalStore<{ offline: boolean }>(
    watchConnection,
    () => (navigator.onLine ? online : offline),
    () => online,
  );
}

export {
  Slot,
  Outlet,
  Link,
  Form,
  Await,
  Stack,
  Tabs,
  Split,
  Head,
  Image,
  fontFaceCss,
  RouteErrorBoundary,
  SheetDialog,
  type LinkProps,
  type FormProps,
  type AwaitProps,
  type StackProps,
  type TabItem,
  type TabsProps,
  type SplitProps,
  type HeadProps,
  type ImageProps,
  type FontFaceOptions,
} from "./runtime/components.js";

export {
  useRouter,
  useNavigate,
  useLocation,
  usePathname,
  useParams,
  useSearchParams,
  useLoaderData,
  useActionData,
  useMatches,
  useNavigationState,
  useNavigation,
  useSubmit,
  useNonce,
  useScreenVisibility,
  useIsFocused,
  useFocusEffect,
  type NavigateOptions,
  type PendingSubmission,
  type NavigationSnapshot,
  type RouterController,
  type MatchedEntry,
} from "./runtime/context.js";

export { defer, isDeferredData, type DeferredData } from "./runtime/deferred.js";
export { type MetaDescriptor, type MetaExport, type MetaFunctionArgs } from "./runtime/meta.js";
export { href, type RouteTypeRegistry, type RegisteredPath, type ParamsFor } from "./router/core/href.js";
export {
  WELT_ERROR_CATALOG,
  WELT_ERROR_BY_CODE,
  getErrorInfo,
  type WeltErrorInfo,
} from "./errors.js";
export {
  type StandardSchemaV1,
  type StandardSchemaIssue,
  type StandardSchemaResult,
  type RenderMode,
  type RouteNode,
  type RouteTree,
  type RouteMatch,
} from "./router/core/types.js";
