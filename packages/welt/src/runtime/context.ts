import { createContext, useCallback, useContext, useEffect, useMemo } from "react";
import type {
  LocationState,
  NavigationState,
  ScreenVisibility,
} from "../router/core/navigation.js";
import type { RouteNode, StandardSchemaV1 } from "../router/core/types.js";
import { parseSafeSearchParams } from "../router/core/safety.js";
import { validateWithSchemaSync } from "../router/core/schema.js";

export interface NavigateOptions {
  readonly replace?: boolean;
  readonly viewTransition?: boolean;
  readonly sheet?: boolean;
}

export interface PendingSubmission {
  readonly action: string;
  readonly method: string;
  readonly formData: FormData;
}

export interface NavigationSnapshot {
  readonly state: "idle" | "loading" | "submitting";
  readonly location?: LocationState;
  readonly formAction?: string;
  readonly formMethod?: string;
  readonly formData?: FormData;
}

export interface RouterController {
  readonly location: LocationState;
  readonly state: NavigationState;
  readonly route: RouteNode | null;
  readonly params: Readonly<Record<string, string | undefined>>;
  readonly matches: readonly MatchedEntry[];
  readonly isNavigating: boolean;
  readonly isSubmitting: boolean;
  readonly pendingSubmission: PendingSubmission | null;
  readonly navigation: NavigationSnapshot;
  readonly buildId: string;
  navigate(to: string, options?: NavigateOptions): Promise<void>;
  push(to: string, options?: Omit<NavigateOptions, "replace">): Promise<void>;
  replace(to: string, options?: Omit<NavigateOptions, "replace">): Promise<void>;
  back(): void;
  dismiss(): void;
  switchTab(tabId: string): void;
  prefetch(to: string): void;
  submitAction(
    actionUrl: string,
    formData: FormData,
    method: string,
  ): Promise<void>;
  revalidate(): Promise<void>;
}

export interface MatchedEntry {
  readonly id: string;
  readonly pattern: string;
  readonly params: Readonly<Record<string, string | undefined>>;
  readonly data: unknown;
}

function sharedContext<T>(key: string, defaultValue: T): React.Context<T> {
  const sym = Symbol.for(`welt.context.${key}`);
  const g = globalThis as unknown as Record<symbol, React.Context<T> | undefined>;
  if (!g[sym]) {
    g[sym] = createContext<T>(defaultValue);
  }
  return g[sym]!;
}

export const RouterContext = sharedContext<RouterController | null>("router", null);
export const LoaderDataContext = sharedContext<unknown>("loaderData", undefined);
export const ActionDataContext = sharedContext<unknown>("actionData", undefined);
export const OutletContext = sharedContext<React.ReactNode>("outlet", null);
export const ScreenVisibilityContext = sharedContext<ScreenVisibility>("visibility", "focused");
export const NonceContext = sharedContext<string | undefined>("nonce", undefined);
export const ActiveTabContext = sharedContext<{
  readonly activeTab: string;
  readonly setActiveTab: (id: string) => void;
} | null>("activeTab", null);

export function useRouter(): RouterController {
  const ctx = useContext(RouterContext);
  if (!ctx) {
    throw new Error("useRouter() must be called inside a Welt application.");
  }
  return ctx;
}

export function useNavigate(): RouterController["navigate"] {
  return useRouter().navigate;
}

export function useLocation(): LocationState {
  return useRouter().location;
}

export function usePathname(): string {
  return useRouter().location.pathname;
}

export function useParams<Output = Readonly<Record<string, string | undefined>>>(
  schema?: StandardSchemaV1<unknown, Output>,
): Output {
  const params = useRouter().params;
  return useMemo(() => {
    if (!schema) return params as Output;
    const res = validateWithSchemaSync(schema, params);
    if (!res.ok) {
      throw new Error(res.issues.map((i) => i.message).join("; "));
    }
    return res.value;
  }, [params, schema]);
}

export function useSearchParams<
  Output = Readonly<Record<string, string | readonly string[]>>,
>(schema?: StandardSchemaV1<unknown, Output>): Output {
  const search = useRouter().location.search;
  return useMemo(() => {
    const parsed = parseSafeSearchParams(search);
    if (!schema) return parsed as Output;
    const res = validateWithSchemaSync(schema, parsed);
    if (!res.ok) {
      throw new Error(res.issues.map((i) => i.message).join("; "));
    }
    return res.value;
  }, [search, schema]);
}

export function useLoaderData<T = unknown>(): T {
  return useContext(LoaderDataContext) as T;
}

export function useActionData<T = unknown>(): T | undefined {
  return useContext(ActionDataContext) as T | undefined;
}

export function useMatches(): readonly MatchedEntry[] {
  return useRouter().matches;
}

export function useNavigationState(): NavigationState {
  return useRouter().state;
}

export function useNavigation(): NavigationSnapshot {
  return useRouter().navigation;
}

export function useNonce(): string | undefined {
  return useContext(NonceContext);
}

export function useSubmit(): (
  action: string,
  payload: FormData | Readonly<Record<string, string>>,
  options?: { readonly method?: "POST" | "PUT" | "PATCH" | "DELETE" },
) => Promise<void> {
  const router = useRouter();
  return useCallback(
    async (action, payload, options) => {
      let fd: FormData;
      if (payload instanceof FormData) {
        fd = payload;
      } else {
        fd = new FormData();
        for (const [k, v] of Object.entries(payload)) {
          fd.append(k, v);
        }
      }
      const method = (options?.method ?? "POST").toUpperCase();
      if (method !== "POST") fd.set("_method", method);
      await router.submitAction(action, fd, method);
    },
    [router],
  );
}

export function useScreenVisibility(): ScreenVisibility {
  return useContext(ScreenVisibilityContext);
}

export function useIsFocused(): boolean {
  return useContext(ScreenVisibilityContext) === "focused";
}

export function useFocusEffect(effect: () => void | (() => void)): void {
  const focused = useIsFocused();
  useEffect(() => {
    if (!focused) return;
    return effect();
  }, [focused, effect]);
}
